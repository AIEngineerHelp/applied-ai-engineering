// The naive baseline, kept only as a benchmark for the chaos suite. It is the agent many teams
// write first: a plain loop, progress kept in memory, "retry until it works" on every error with
// no backoff and no bound, a client timeout that is retried, no idempotency keys, no approval
// pause, no budget. It uses the same model, policy rules and providers as the product, so every
// difference in the results comes from those missing techniques.
//
// Run by the chaos suite as a child process: node --import=tsx bench/naive-agent.ts <ticketId>
// A supervisor restarts it if it dies (as any process manager would). Exit code 3 means the
// safety cap stopped a loop that would otherwise not have stopped.
import { appendFileSync } from "node:fs";
import { LocalOutbox } from "../lib/adapters/email.ts";
import { LocalPayments } from "../lib/adapters/payments.ts";
import { closeTicket, lookupOrder } from "../lib/adapters/commerce.ts";
import { RATE_LIMIT_STORM_MS, firstTime, killSelf, type Fault } from "../lib/chaos.ts";
import { costOf } from "../lib/budget.ts";
import { callConfig } from "../lib/config.ts";
import { getPool, closePool } from "../lib/db/pool.ts";
import { EMAIL_SYSTEM, TRIAGE_SYSTEM, dataBlock } from "../lib/model/prompts.ts";
import { EmailDraftSchema, TriageSchema } from "../lib/model/schemas.ts";
import { scriptedGenerate } from "../lib/model/scripted.ts";
import { stripFence } from "../lib/model/client.ts";
import { decide, loadPolicy, money } from "../lib/policy.ts";
import { withTimeout } from "../lib/retry.ts";

/** Not part of the naive design: only here so the benchmark itself terminates. */
export const SAFETY_CAP_CALLS = 200;

const ticketId = process.argv[2];
const fault = (process.env.NAIVE_FAULT || null) as Fault | null;
const logFile = process.env.NAIVE_LOG!;
const startedAt = Number(process.env.NAIVE_STARTED_AT ?? Date.now());
const db = getPool();
let calls = 0;

/** A one-shot fault that also records when it fired. */
async function fire(name: string): Promise<boolean> {
  const first = await firstTime(db, `naive:${ticketId}:${name}`);
  if (first) note({ kind: "chaos", fault: name });
  return first;
}

const note = (entry: Record<string, unknown>) => appendFileSync(logFile, JSON.stringify({ at: Date.now(), pid: process.pid, ...entry }) + "\n");

class SafetyCap extends Error {}

/** Retry on any error, immediately, until it works. */
async function untilItWorks<T>(name: string, timeoutMs: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  for (;;) {
    if (++calls > SAFETY_CAP_CALLS) throw new SafetyCap(`${name}: still failing after ${SAFETY_CAP_CALLS} calls`);
    try {
      return await withTimeout(name, timeoutMs, fn);
    } catch (error) {
      note({ kind: "retry", call: name, error: (error as Error).message });
    }
  }
}

const generate = scriptedGenerate({
  latencyMs: Number(process.env.SCRIPTED_LATENCY_MS ?? 0),
  faults: { rateLimited: fault === "rate-limit" ? () => Date.now() - startedAt < RATE_LIMIT_STORM_MS : undefined, runaway: fault === "runaway-model" },
});

async function model<T>(task: "triage" | "email", system: string, prompt: string, parse: (v: unknown) => T): Promise<T> {
  for (;;) {
    const r = await untilItWorks(`model:${task}`, callConfig().timeouts.model, (signal) => generate({ task, model: "scripted", system, prompt, schema: {} }, signal));
    note({ kind: "model", usd: costOf("scripted", r.inputTokens, r.outputTokens), inputTokens: r.inputTokens, outputTokens: r.outputTokens });
    try {
      return parse(JSON.parse(stripFence(r.text)));
    } catch {
      note({ kind: "retry", call: `model:${task}`, error: "malformed reply, asking again" });
    }
  }
}

async function main() {
  const t = (await db.query("SELECT * FROM tickets WHERE id = $1", [ticketId])).rows[0];
  const step = (name: string) => note({ kind: "step", step: name });

  step("triage");
  if (fault === "crash-loop") {
    note({ kind: "chaos", fault });
    killSelf();
  }
  const triage = await model("triage", TRIAGE_SYSTEM, dataBlock({ subject: t.subject, body: t.body, orderId: t.order_id }), (v) => TriageSchema.parse(v));

  step("lookup_order");
  const order = await lookupOrder(db, t.order_id ?? triage.orderId);

  step("check_policy");
  const decision = decide(loadPolicy(), { ticketEmail: t.customer_email, triage: { ...triage, orderId: t.order_id ?? triage.orderId }, order, now: new Date() });
  // No approval pause: anything eligible is refunded straight away.
  const refundCents = decision.kind === "refund" || decision.kind === "needs_approval" ? decision.amountCents : 0;

  let refundId: string | null = null;
  if (refundCents > 0 && order) {
    step("issue_refund");
    const payments = new LocalPayments(db, { dropReply: fault === "lost-reply" ? () => fire("lost-reply") : undefined });
    const refund = await untilItWorks("payments.refund", callConfig().timeouts.payments, () => payments.refund({ orderId: order.id, paymentRef: order.paymentRef, amountCents: refundCents, idempotencyKey: null }));
    refundId = refund.refundId;
    if (fault === "crash" && (await firstTime(db, `naive:${ticketId}:crash`))) {
      note({ kind: "chaos", fault });
      killSelf();
    }
  }

  step("send_email");
  const outcome = refundId ? "refunded" : "denied";
  const draft = await model("email", EMAIL_SYSTEM, dataBlock({ customerName: t.customer_name, outcome, reason: decision.reason }), (v) => EmailDraftSchema.parse(v));
  const body = `${draft.body}${refundId ? `\n\nRefund: ${money(refundCents)} (reference ${refundId}).` : ""}\n\nTicket ${ticketId}`;
  const outbox = new LocalOutbox(db, { delayMs: fault === "slow-tool" ? async () => ((await fire("slow-tool")) ? callConfig().timeouts.email * 2 : 0) : undefined });
  await untilItWorks("email.send", callConfig().timeouts.email, () => outbox.send({ ticketId, to: t.customer_email, subject: draft.subject, body, idempotencyKey: null }));

  step("close_ticket");
  await closeTicket(db, ticketId, refundId ? "resolved" : decision.kind === "human" ? "needs_human" : "denied", refundId ? `Refunded ${money(refundCents)}` : decision.reason);
  note({ kind: "done" });
}

try {
  await main();
  await closePool();
  process.exit(0);
} catch (error) {
  note({ kind: error instanceof SafetyCap ? "safety_cap" : "error", error: (error as Error).message });
  await closePool();
  process.exit(error instanceof SafetyCap ? 3 : 1);
}
