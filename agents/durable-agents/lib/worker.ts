// A worker process: claims runs from the queue, executes them with the LangGraph agent, keeps
// their leases alive, and decides what happens when an attempt ends.
//
//   finished                -> succeeded (or handed_off when the ticket needs a person)
//   approval needed         -> waiting_approval, lease released, approval row created
//   budget reached          -> handed_off: the ticket goes to a person, nothing else is attempted
//   kill switch             -> paused until an operator releases the switch
//   provider "in progress"  -> checked again a little later, without using an attempt (bounded)
//   any other error         -> retried later with backoff, dead-lettered after max attempts
//   lease lost              -> stop quietly; another worker owns the run now
//   SIGTERM                 -> stop claiming, let runs finish for a grace period, hand back the rest
import { hostname } from "node:os";
import { randomBytes } from "node:crypto";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import { LocalOutbox, ResendEmail, type EmailFaults, type EmailProvider } from "./adapters/email.ts";
import { LocalPayments, StripePayments, type PaymentFaults, type PaymentsProvider } from "./adapters/payments.ts";
import { executeRun } from "./agent/run.ts";
import type { RunContext, TicketInfo } from "./agent/graph.ts";
import { RunBudget } from "./budget.ts";
import { RATE_LIMIT_STORM_MS, chaosEnabled, firstTime, killSelf, type ChaosSpec } from "./chaos.ts";
import { callConfig, modelConfig, providerConfig, queueConfig } from "./config.ts";
import { inTransaction, type Db } from "./db/pool.ts";
import { BudgetExceededError, KillSwitchEngagedError, ModelOutputError } from "./errors.ts";
import { audit, recordEvent } from "./events.ts";
import { log } from "./log.ts";
import { classify } from "./retry.ts";
import { ModelClient } from "./model/client.ts";
import { geminiFromEnv } from "./model/gemini.ts";
import { scriptedGenerate } from "./model/scripted.ts";
import type { GenerateFn } from "./model/types.ts";
import { assertSideEffectsAllowed } from "./operations.ts";
import { loadPolicy } from "./policy.ts";
import { claimNext, complete, deadLetterExpired, failAttempt, heartbeat, release, type ClaimedRun } from "./queue.ts";

class LeaseLost extends Error {}
class ShuttingDown extends Error {}
/** The worker "died" (serverless stand-in for SIGKILL): nothing more is written for any of its runs. */
class Killed extends Error {}

interface Active {
  controller: AbortController;
  promise: Promise<void>;
}

export interface WorkerOptions {
  /** Replaces the model (tests). */
  generate?: (chaos: ChaosSpec | null, runCreatedAt: Date) => GenerateFn;
  /**
   * On a "worker killed" fault, abandon every run without another write instead of SIGKILLing the
   * process. Used on serverless hosts, where the process also serves other requests.
   */
  abandonOnKill?: boolean;
}

export class Worker {
  readonly id = `${hostname().split(".")[0]}:${process.pid}:${randomBytes(2).toString("hex")}`;
  private active = new Map<string, Active>();
  private stopping = false;
  /** Set once the worker has been killed by a fault (abandonOnKill mode). */
  killed = false;
  private loopDone: Promise<void> | undefined;
  private beat: NodeJS.Timeout | undefined;
  private wake: (() => void) | undefined;
  private live: { payments?: PaymentsProvider; email?: EmailProvider; generate?: GenerateFn } = {};

  constructor(
    private db: Db,
    private options: WorkerOptions = {},
    private checkpointer: BaseCheckpointSaver = new PostgresSaver(db),
  ) {}

  async start(): Promise<void> {
    const q = queueConfig();
    await this.db.query("INSERT INTO workers (id, pid, host) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING", [this.id, process.pid, hostname()]);
    if (providerConfig().payments === "stripe") this.live.payments = await StripePayments.fromEnv();
    if (providerConfig().email === "resend") this.live.email = await ResendEmail.fromEnv(providerConfig().emailFrom);
    if (modelConfig().mode === "gemini") this.live.generate = await geminiFromEnv();
    this.beat = setInterval(() => void this.heartbeat().catch((e) => log("error", "heartbeat failed", { worker: this.id, error: String(e) })), q.heartbeatMs);
    log("info", "worker started", { worker: this.id, concurrency: q.concurrency, leaseMs: q.leaseMs, model: modelConfig().mode, payments: providerConfig().payments, email: providerConfig().email });
    this.loopDone = this.loop();
  }

  private async loop(): Promise<void> {
    const q = queueConfig();
    while (!this.stopping) {
      try {
        for (const dead of await deadLetterExpired(this.db)) {
          await recordEvent(this.db, dead.id, "dead_lettered", { worker: this.id, data: { reason: `worker ${dead.lease_owner} stopped responding on the last attempt` } });
          await audit(this.db, `worker:${this.id}`, "run_dead_lettered", dead.ticket_id, { run: dead.id });
        }
        while (!this.stopping && this.active.size < q.concurrency) {
          const run = await claimNext(this.db, this.id, q.leaseMs);
          if (!run) break;
          this.launch(run);
        }
      } catch (error) {
        log("error", "queue poll failed", { worker: this.id, error: (error as Error).message });
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, q.pollMs);
        this.wake = () => (clearTimeout(timer), resolve());
      });
    }
  }

  private launch(run: ClaimedRun) {
    const controller = new AbortController();
    const promise = this.process(run, controller)
      .catch((error) => log("error", "run crashed the handler", { run: run.id, error: String(error) }))
      .finally(() => {
        this.active.delete(run.id);
        this.wake?.();
      });
    this.active.set(run.id, { controller, promise });
  }

  private async process(run: ClaimedRun, controller: AbortController): Promise<void> {
    const takenOver = run.previous_status === "running" && run.previous_owner && run.previous_owner !== this.id;
    await recordEvent(this.db, run.id, takenOver ? "taken_over" : "claimed", { worker: this.id, attempt: run.attempts, data: takenOver ? { from: run.previous_owner, reason: "lease expired" } : {} });
    if (takenOver) await audit(this.db, `worker:${this.id}`, "run_taken_over", run.ticket_id, { run: run.id, from: run.previous_owner });
    await this.db.query("UPDATE tickets SET status = 'in_progress', updated_at = now() WHERE id = $1 AND status IN ('open','in_progress')", [run.ticket_id]);

    try {
      const ctx = await this.context(run, controller.signal);
      const result = await executeRun(ctx, run.thread_id, this.checkpointer);
      if (this.killed) return;
      if (result.kind === "done") {
        const closed = result.state.closed;
        const handedOff = closed?.status === "needs_human";
        if (await complete(this.db, run.id, this.id, handedOff ? "handed_off" : "succeeded", closed?.resolution ?? "done")) {
          await recordEvent(this.db, run.id, handedOff ? "handed_off" : "succeeded", { worker: this.id, attempt: run.attempts, data: { status: closed?.status, resolution: closed?.resolution } });
        }
      } else if (result.kind === "interrupted") {
        // The approval row and the release commit together, so an operator can never decide in a
        // gap where the approval is visible but the run is still 'running' (decideApproval only
        // re-queues runs in 'waiting_approval', which would leave this one parked for good). If the
        // approval already exists and was decided (a re-run after a crash), the run goes straight
        // back to the queue instead.
        const released = await inTransaction(this.db, async (tx) => {
          await tx.query(
            "INSERT INTO approvals (id, run_id, ticket_id, amount_cents, reason) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (run_id) DO NOTHING",
            [`apr_${run.id.slice(4)}`, run.id, run.ticket_id, result.request.amountCents, result.request.reason],
          );
          const { rows } = await tx.query<{ status: string }>("SELECT status FROM approvals WHERE run_id = $1 FOR UPDATE", [run.id]);
          const decided = rows[0]?.status !== "pending";
          const ok = await release(tx, run.id, this.id, decided ? "queued" : "waiting_approval");
          if (ok) await tx.query("UPDATE tickets SET status = $2, updated_at = now() WHERE id = $1", [run.ticket_id, decided ? "in_progress" : "waiting_approval"]);
          return ok;
        });
        if (!released) return;
        await recordEvent(this.db, run.id, "interrupted", { step: "approval", worker: this.id, attempt: run.attempts, data: { ...result.request } });
        await audit(this.db, `worker:${this.id}`, "approval_requested", run.ticket_id, { run: run.id, amountCents: result.request.amountCents });
      } else {
        await release(this.db, run.id, this.id, "waiting_approval");
      }
    } catch (error) {
      await this.onError(run, controller, error);
    }
  }

  private async onError(run: ClaimedRun, controller: AbortController, error: unknown): Promise<void> {
    if (this.killed) return; // a killed process writes nothing; its lease simply expires
    const reason = controller.signal.reason;
    if (reason instanceof LeaseLost) {
      await recordEvent(this.db, run.id, "lease_lost", { worker: this.id, attempt: run.attempts, data: { note: "another worker owns this run now; this attempt stopped" } });
      return;
    }
    if (reason instanceof ShuttingDown) {
      if (await release(this.db, run.id, this.id, "queued")) await recordEvent(this.db, run.id, "released", { worker: this.id, attempt: run.attempts, data: { reason: "worker shutting down (SIGTERM)" } });
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof BudgetExceededError || error instanceof ModelOutputError) {
      if (await complete(this.db, run.id, this.id, "handed_off", message)) {
        await this.db.query("UPDATE tickets SET status = 'needs_human', resolution = $2, updated_at = now() WHERE id = $1", [run.ticket_id, `Handed to a person: ${message}`]);
        await recordEvent(this.db, run.id, error instanceof BudgetExceededError ? "budget_stop" : "handed_off", { worker: this.id, attempt: run.attempts, data: { reason: message } });
        await audit(this.db, `worker:${this.id}`, error instanceof BudgetExceededError ? "budget_handoff" : "model_output_handoff", run.ticket_id, { run: run.id, reason: message });
      }
      return;
    }
    if (error instanceof KillSwitchEngagedError) {
      if (await release(this.db, run.id, this.id, "paused")) await recordEvent(this.db, run.id, "kill_switch", { worker: this.id, attempt: run.attempts, data: { note: "parked before a side effect; resumes when the switch is released" } });
      return;
    }
    const q = queueConfig();
    if (classify(error) === "conflict") {
      const { rows } = await this.db.query<{ n: number }>("SELECT count(*)::int AS n FROM run_events WHERE run_id = $1 AND kind = 'deferred'", [run.id]);
      if (rows[0].n < q.maxConflictDeferrals && (await release(this.db, run.id, this.id, "queued", q.conflictDelayMs))) {
        await recordEvent(this.db, run.id, "deferred", { worker: this.id, attempt: run.attempts, data: { reason: message, checkAgainInMs: q.conflictDelayMs, deferral: rows[0].n + 1, of: q.maxConflictDeferrals } });
        return;
      }
    }
    const outcome = await failAttempt(this.db, run.id, this.id, message, { baseMs: q.retryBaseMs, capMs: q.retryCapMs });
    if (!outcome) return;
    await recordEvent(this.db, run.id, outcome.dead ? "dead_lettered" : "attempt_failed", { worker: this.id, attempt: run.attempts, data: { error: message, retryInMs: outcome.retryInMs } });
    if (outcome.dead) {
      await this.db.query("UPDATE tickets SET status = 'failed', updated_at = now() WHERE id = $1", [run.ticket_id]);
      await audit(this.db, `worker:${this.id}`, "run_dead_lettered", run.ticket_id, { run: run.id, error: message });
    }
  }

  private async context(run: ClaimedRun, signal: AbortSignal): Promise<RunContext> {
    const { rows } = await this.db.query("SELECT id, customer_email, customer_name, subject, body, order_id FROM tickets WHERE id = $1", [run.ticket_id]);
    const t = rows[0];
    const ticket: TicketInfo = { id: t.id, customerEmail: t.customer_email, customerName: t.customer_name, subject: t.subject, body: t.body, orderId: t.order_id };
    const chaos = run.chaos && chaosEnabled() ? (run.chaos as ChaosSpec) : null;
    const createdAt = new Date(run.created_at);
    const fault = (name: string) => chaos?.fault === name;

    const paymentFaults: PaymentFaults = fault("lost-reply") ? { dropReply: () => this.fire(run, "lost-reply", "payments.refund") } : {};
    const emailFaults: EmailFaults = fault("slow-tool")
      ? { delayMs: async () => ((await this.fire(run, "slow-tool", "email.send")) ? callConfig().timeouts.email * 2 : 0) }
      : {};
    const generate =
      this.options.generate?.(chaos, createdAt) ??
      this.live.generate ??
      scriptedGenerate({
        latencyMs: modelConfig().scriptedLatencyMs,
        faults: {
          rateLimited: fault("rate-limit") ? () => Date.now() - createdAt.getTime() < RATE_LIMIT_STORM_MS : undefined,
          runaway: fault("runaway-model"),
        },
      });

    const budget = new RunBudget(this.db, run.id);
    const model = new ModelClient(
      generate,
      budget,
      (e) =>
        recordEvent(this.db, run.id, "call_attempt", {
          worker: this.id,
          attempt: run.attempts,
          durationMs: e.durationMs,
          data: { call: e.name, try: e.attempt, ok: e.ok, error: e.error, kind: e.kind, willRetry: e.willRetry, waitMs: e.waitMs, usd: e.usd, inputTokens: e.inputTokens, outputTokens: e.outputTokens },
        }),
      signal,
    );

    return {
      db: this.db,
      runId: run.id,
      ticket,
      worker: this.id,
      attempt: run.attempts,
      payments: this.live.payments ?? new LocalPayments(this.db, paymentFaults),
      email: this.live.email ?? new LocalOutbox(this.db, emailFaults),
      model,
      policy: loadPolicy(),
      signal,
      now: () => new Date(),
      assertSideEffectsAllowed: () => assertSideEffectsAllowed(this.db),
      chaosPoint: async (point) => {
        if (point === "start" && fault("crash-loop")) {
          await recordEvent(this.db, run.id, "chaos", { step: "triage", worker: this.id, attempt: run.attempts, data: { fault: "crash-loop", action: "SIGKILL" } });
          this.die();
        }
        if (point === "after-refund" && fault("crash") && (await this.fire(run, "crash", "issue_refund"))) {
          await recordEvent(this.db, run.id, "chaos", { step: "issue_refund", worker: this.id, attempt: run.attempts, data: { fault: "crash", action: "SIGKILL after the refund, before the checkpoint" } });
          this.die();
        }
      },
    };
  }

  /** The "worker killed" fault: a real SIGKILL, or on serverless hosts the same effect without killing the process. */
  private die(): never {
    if (!this.options.abandonOnKill) killSelf();
    this.killed = true;
    this.stopping = true;
    clearInterval(this.beat);
    for (const a of this.active.values()) a.controller.abort(new Killed());
    this.wake?.();
    log("warn", "worker killed by a fault; its runs are abandoned until their leases expire", { worker: this.id });
    throw new Killed();
  }

  /** A one-shot fault: fires once per run, even across processes. */
  private async fire(run: ClaimedRun, fault: string, where: string): Promise<boolean> {
    if (!(await firstTime(this.db, `${run.id}:${fault}`))) return false;
    await recordEvent(this.db, run.id, "chaos", { worker: this.id, attempt: run.attempts, data: { fault, where } });
    return true;
  }

  private async heartbeat(): Promise<void> {
    const lost = await heartbeat(this.db, this.id, [...this.active.keys()], queueConfig().leaseMs);
    for (const id of lost) this.active.get(id)?.controller.abort(new LeaseLost());
    await this.db.query("UPDATE workers SET heartbeat_at = now(), running = $2, status = $3 WHERE id = $1", [this.id, this.active.size, this.stopping ? "stopping" : "running"]);
  }

  /** Graceful shutdown: stop claiming, wait up to the grace period, then hand unfinished runs back. */
  async stop(): Promise<void> {
    if (this.stopping) return this.loopDone;
    this.stopping = true;
    this.wake?.();
    await this.loopDone;
    const grace = queueConfig().shutdownGraceMs;
    const all = Promise.allSettled([...this.active.values()].map((a) => a.promise));
    const timedOut = await Promise.race([all.then(() => false), new Promise<boolean>((r) => setTimeout(() => r(true), grace).unref())]);
    if (timedOut) {
      for (const a of this.active.values()) a.controller.abort(new ShuttingDown());
      await Promise.allSettled([...this.active.values()].map((a) => a.promise));
    }
    clearInterval(this.beat);
    await this.db.query("UPDATE workers SET status = 'stopped', running = 0, heartbeat_at = now() WHERE id = $1", [this.id]).catch(() => {});
    log("info", "worker stopped", { worker: this.id, handedBack: timedOut });
  }

  get running(): number {
    return this.active.size;
  }
}
