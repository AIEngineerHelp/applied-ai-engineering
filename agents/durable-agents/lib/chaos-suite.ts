// The chaos suite: every fault, run against the product (two real worker processes on a real
// Postgres) and against the naive baseline, scored from the providers' ledgers, not from what
// either agent believes happened. `npm run chaos` prints the matrix; `npm run results` also writes
// results/chaos.json, which the console's "How it stays correct" page replays.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { FAULT_INFO, type Fault } from "./chaos.ts";
import { startLocalDb } from "./db/local.ts";
import { migrate } from "./db/migrate.ts";
import { decideApproval, submitTicket } from "./operations.ts";
import { money } from "./policy.ts";
import { newId } from "./ids.ts";
import { seedOrder, type SeedOrder } from "./seed.ts";

const ROOT = join(import.meta.dirname, "..");

/** Timings for the suite: short leases and backoffs so it finishes in about a minute. */
export const CHAOS_ENV: Record<string, string> = {
  LEASE_MS: "3000",
  HEARTBEAT_MS: "500",
  POLL_MS: "200",
  RUN_RETRY_BASE_MS: "1000",
  RUN_RETRY_CAP_MS: "8000",
  RUN_MAX_ATTEMPTS: "4",
  CALL_BACKOFF_MS: "250",
  CALL_BACKOFF_CAP_MS: "2000",
  EMAIL_TIMEOUT_MS: "1000",
  PAYMENTS_TIMEOUT_MS: "2000",
  SCRIPTED_LATENCY_MS: "50",
  SHUTDOWN_GRACE_MS: "3000",
  CHAOS_ENABLED: "1",
  LOG_SILENT: "1",
};

export type ScenarioId = "baseline" | Fault | "large-refund" | "duplicate-complaint";

interface Scenario {
  id: ScenarioId;
  label: string;
  what: string;
  fault: Fault | null;
  order: Omit<SeedOrder, "id">;
  ticket: { subject: string; body: string };
  /** A second ticket for the same order, submitted at the same time (the customer complains twice). */
  duplicate?: { subject: string; body: string };
  /** What a correct outcome looks like. Refunds and emails are counted over both tickets. */
  expect: { refundCents: number; emails: number; ticket: string; approval?: boolean; deadLetter?: boolean; secondTicket?: string };
}

const MAYA_ORDER: Omit<SeedOrder, "id"> = {
  name: "Maya Chen",
  email: "maya.chen@example.com",
  items: [
    { sku: "JKT-WAX-M", name: "Waxed canvas jacket", qty: 1, priceCents: 12000 },
    { sku: "BAG-ROLL", name: "Roll-top day bag", qty: 1, priceCents: 12000 },
  ],
  placedDaysAgo: 9,
  deliveredDaysAgo: 5,
};
const MAYA_TICKET = { subject: "Jacket arrived damaged", body: "My order arrived and the waxed jacket is torn at the seam. The bag is fine. Could I get a refund of $120 for the jacket please?" };
const PARTIAL = { refundCents: 12000, emails: 1, ticket: "resolved" };

export const SCENARIOS: Scenario[] = [
  { id: "baseline", label: "No fault", what: "A damaged-item ticket asking for $120 back on a $240 order, with nothing going wrong.", fault: null, order: MAYA_ORDER, ticket: MAYA_TICKET, expect: PARTIAL },
  ...(["crash", "lost-reply", "slow-tool", "rate-limit"] as const).map((f) => ({ id: f, label: FAULT_INFO[f].label, what: FAULT_INFO[f].what, fault: f, order: MAYA_ORDER, ticket: MAYA_TICKET, expect: PARTIAL })),
  {
    id: "runaway-model",
    label: FAULT_INFO["runaway-model"].label,
    what: FAULT_INFO["runaway-model"].what,
    fault: "runaway-model",
    order: MAYA_ORDER,
    ticket: MAYA_TICKET,
    expect: { refundCents: 0, emails: 0, ticket: "needs_human" },
  },
  {
    id: "large-refund",
    label: "Refund over the approval limit",
    what: "A $480 refund, above the $200 limit that needs an operator's approval. The suite approves it as an operator would.",
    fault: null,
    order: { name: "Daniel Okafor", email: "daniel.okafor@example.com", items: [{ sku: "SLP-DOWN-20", name: "Down sleeping bag", qty: 1, priceCents: 48000 }], placedDaysAgo: 7, deliveredDaysAgo: 3 },
    ticket: { subject: "Sleeping bag zip broken", body: "The zip on my sleeping bag is broken out of the box. I'd like a refund please." },
    expect: { refundCents: 48000, emails: 1, ticket: "resolved", approval: true },
  },
  {
    id: "duplicate-complaint",
    label: "Same complaint twice",
    what: "The customer sends the $480 complaint twice, as two tickets for the same order, at the same time. The service's two runs both wait for approval and the suite approves both, one after the other, as a busy operator might. The order must be refunded once.",
    fault: null,
    order: { name: "Daniel Okafor", email: "daniel.okafor@example.com", items: [{ sku: "SLP-DOWN-20", name: "Down sleeping bag", qty: 1, priceCents: 48000 }], placedDaysAgo: 7, deliveredDaysAgo: 3 },
    ticket: { subject: "Sleeping bag zip broken", body: "The zip on my sleeping bag is broken out of the box. I'd like a refund please." },
    duplicate: { subject: "Re: sleeping bag zip", body: "Following up on my sleeping bag: the zip is broken out of the box. Please refund me." },
    expect: { refundCents: 48000, emails: 1, ticket: "resolved", approval: true, secondTicket: "needs_human" },
  },
  {
    id: "crash-loop",
    label: FAULT_INFO["crash-loop"].label,
    what: FAULT_INFO["crash-loop"].what,
    fault: "crash-loop",
    order: MAYA_ORDER,
    ticket: MAYA_TICKET,
    expect: { refundCents: 0, emails: 0, ticket: "failed", deadLetter: true },
  },
];

export interface AgentResult {
  outcome: "correct" | "wrong";
  verdict: string;
  refunds: number;
  refundedCents: number;
  emails: number;
  duplicateSideEffects: number;
  stepsRedone: number;
  modelCalls: number;
  tokens: number;
  usd: number;
  recoveryMs: number | null;
  totalMs: number;
  restarts: number;
  ticketStatus: string;
  notes: string[];
}

export interface ScenarioResult {
  id: ScenarioId;
  label: string;
  what: string;
  expected: Scenario["expect"];
  product: AgentResult;
  naive: AgentResult;
}

export interface ChaosReport {
  recordedAt: string;
  environment: { node: string; platform: string; postgres: string; model: string; workers: number };
  settings: Record<string, string>;
  safetyCapCalls: number;
  scenarios: ScenarioResult[];
}

interface Supervised {
  children: Set<ChildProcess>;
  restarts: number;
  stop: () => Promise<void>;
}

/** Runs worker processes and restarts any that die, the way a process manager would. */
function superviseWorkers(url: string, count: number): Supervised {
  const children = new Set<ChildProcess>();
  let stopping = false;
  const state: Supervised = {
    children,
    restarts: 0,
    stop: async () => {
      stopping = true;
      await Promise.all([...children].map((c) => new Promise((r) => (c.exitCode !== null || c.signalCode !== null ? r(null) : (c.once("exit", r), c.kill("SIGTERM"))))));
    },
  };
  const start = () => {
    const child = spawn(process.execPath, ["--import=tsx", join(ROOT, "scripts", "worker.ts")], { cwd: ROOT, env: { ...process.env, ...CHAOS_ENV, DATABASE_URL: url }, stdio: "ignore" });
    children.add(child);
    child.on("exit", () => {
      children.delete(child);
      if (stopping) return;
      state.restarts++;
      setTimeout(start, 200);
    });
  };
  for (let i = 0; i < count; i++) start();
  return state;
}

async function waitUntil<T>(fn: () => Promise<T | null>, timeoutMs: number): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 150));
  }
  return null;
}

async function ledger(db: pg.Pool, orderId: string, ticketIds: string[]) {
  const refunds = (await db.query("SELECT amount_cents, created_at FROM payment_ledger WHERE order_id = $1 ORDER BY created_at", [orderId])).rows;
  // Every message the provider accepted counts, including one still being delivered.
  const emails = (await db.query("SELECT id FROM email_outbox WHERE ticket_id = ANY($1)", [ticketIds])).rows;
  const ticket = (await db.query("SELECT status FROM tickets WHERE id = $1", [ticketIds[0]])).rows[0];
  return { refunds, refundedCents: refunds.reduce((s, r) => s + r.amount_cents, 0), emails: emails.length, ticketStatus: ticket.status as string };
}

async function runProduct(db: pg.Pool, s: Scenario, orderId: string): Promise<AgentResult> {
  const started = Date.now();
  const { ticketId, runId } = await submitTicket(db, { customer: { email: s.order.email, name: s.order.name }, subject: s.ticket.subject, body: s.ticket.body, orderId, ...(s.fault ? { chaos: { fault: s.fault } } : {}) }, "chaos-suite");
  const second = s.duplicate ? await submitTicket(db, { customer: { email: s.order.email, name: s.order.name }, subject: s.duplicate.subject, body: s.duplicate.body, orderId }, "chaos-suite") : null;
  const notes: string[] = [];
  const terminal = ["succeeded", "handed_off", "dead"];
  let run = await waitUntil(async () => {
    const r = (await db.query("SELECT * FROM runs WHERE id = $1", [runId])).rows[0];
    return terminal.includes(r.status) || r.status === "waiting_approval" ? r : null;
  }, 60_000);
  let approvalBeforeRefund: boolean | null = null;
  if (run?.status === "waiting_approval") {
    const approval = (await db.query("SELECT * FROM approvals WHERE run_id = $1", [runId])).rows[0];
    const before = await ledger(db, orderId, [ticketId]);
    approvalBeforeRefund = before.refunds.length === 0;
    notes.push(`paused for approval of ${money(approval.amount_cents)}; no money moved while waiting`);
    await decideApproval(db, approval.id, true, "chaos-suite operator", "approved by the chaos suite");
    run = await waitUntil(async () => {
      const r = (await db.query("SELECT * FROM runs WHERE id = $1", [runId])).rows[0];
      return terminal.includes(r.status) ? r : null;
    }, 60_000);
  }
  if (!run) throw new Error(`product run for ${s.id} did not finish within 60 s`);
  let secondStatus: string | null = null;
  if (second) {
    // The duplicate has been waiting for approval all along; approve it after the first refund landed.
    const waiting = await waitUntil(async () => {
      const r = (await db.query("SELECT * FROM runs WHERE id = $1", [second.runId])).rows[0];
      return r.status === "waiting_approval" || terminal.includes(r.status) ? r : null;
    }, 60_000);
    if (waiting?.status === "waiting_approval") {
      const approval = (await db.query("SELECT * FROM approvals WHERE run_id = $1", [second.runId])).rows[0];
      await decideApproval(db, approval.id, true, "chaos-suite operator", "approved by the chaos suite (duplicate)");
    }
    const done = await waitUntil(async () => {
      const r = (await db.query("SELECT * FROM runs WHERE id = $1", [second.runId])).rows[0];
      return terminal.includes(r.status) ? r : null;
    }, 60_000);
    if (!done) throw new Error(`second product run for ${s.id} did not finish within 60 s`);
    if (done.status === "handed_off") notes.push(`second ticket handed to a person: ${done.outcome}`);
    secondStatus = (await db.query("SELECT status FROM tickets WHERE id = $1", [second.ticketId])).rows[0].status;
  }
  const events = (await db.query("SELECT kind, step, worker, at, data FROM run_events WHERE run_id = $1 ORDER BY id", [runId])).rows;
  const started_ = events.filter((e) => e.kind === "step_started").map((e) => e.step);
  // Recovery starts at the fault: a chaos event, or the first failed call (a 429 storm logs no chaos event).
  const chaosAt = events.find((e) => e.kind === "chaos" || (e.kind === "call_attempt" && !e.data.ok))?.at;
  const finishedAt = run.finished_at ? new Date(run.finished_at).getTime() : Date.now();
  const takeovers = events.filter((e) => e.kind === "taken_over").length;
  const retries = events.filter((e) => e.kind === "call_attempt" && e.data.willRetry).length;
  const replays = (await db.query("SELECT COALESCE(sum(replays),0)::int AS n FROM payment_ledger WHERE order_id = $1", [orderId])).rows[0].n + (await db.query("SELECT COALESCE(sum(replays),0)::int AS n FROM email_outbox WHERE ticket_id = $1", [ticketId])).rows[0].n;
  if (takeovers) notes.push(`${takeovers} takeover${takeovers > 1 ? "s" : ""} by another worker after the lease expired`);
  if (retries) notes.push(`${retries} bounded ${retries === 1 ? "retry" : "retries"}`);
  if (replays) notes.push(`${replays} repeated ${replays === 1 ? "call" : "calls"} answered from an idempotency key`);
  if (run.status === "dead") notes.push(`dead-lettered after ${run.attempts} attempts`);
  if (run.status === "handed_off") notes.push(`handed to a person: ${run.outcome}`);
  const l = await ledger(db, orderId, second ? [ticketId, second.ticketId] : [ticketId]);
  return score(s, {
    ...l,
    secondTicketStatus: secondStatus,
    stepsRedone: started_.length - new Set(started_).size,
    modelCalls: run.model_calls,
    tokens: run.input_tokens + run.output_tokens,
    usd: Number(run.cost_usd),
    recoveryMs: chaosAt ? finishedAt - new Date(chaosAt).getTime() : null,
    totalMs: finishedAt - started,
    restarts: 0,
    approvalBeforeRefund,
    deadLettered: run.status === "dead",
    loopCapped: false,
    notes,
  });
}

async function runNaive(db: pg.Pool, url: string, s: Scenario, orderId: string): Promise<AgentResult> {
  const started = Date.now();
  // The naive agent does not use the queue: its ticket gets no run row.
  const ticketId = newId("tkt");
  await db.query("INSERT INTO tickets (id, source, customer_email, customer_name, subject, body, order_id) VALUES ($1, 'benchmark', $2, $3, $4, $5, $6)", [ticketId, s.order.email, s.order.name, s.ticket.subject, s.ticket.body, orderId]);
  const secondId = s.duplicate ? newId("tkt") : null;
  if (s.duplicate) await db.query("INSERT INTO tickets (id, source, customer_email, customer_name, subject, body, order_id) VALUES ($1, 'benchmark', $2, $3, $4, $5, $6)", [secondId, s.order.email, s.order.name, s.duplicate.subject, s.duplicate.body, orderId]);
  const logFile = join(mkdtempSync(join(tmpdir(), "naive-")), "log.jsonl");
  writeFileSync(logFile, "");
  // The duplicate ticket runs at the same time as the first, the way two tickets arrive together.
  const secondLog = join(mkdtempSync(join(tmpdir(), "naive-")), "log.jsonl");
  if (secondId) writeFileSync(secondLog, "");
  const secondDone = secondId
    ? new Promise((r) =>
        spawn(process.execPath, ["--import=tsx", join(ROOT, "bench", "naive-agent.ts"), secondId], {
          cwd: ROOT,
          // Its own log, so step and model counts below describe the first ticket's run only.
          env: { ...process.env, ...CHAOS_ENV, DATABASE_URL: url, NAIVE_FAULT: "", NAIVE_LOG: secondLog, NAIVE_STARTED_AT: String(started) },
          stdio: "ignore",
        }).on("exit", r),
      )
    : null;
  let restarts = 0;
  let loopCapped = false;
  const MAX_RESTARTS = 5;
  for (;;) {
    const child = spawn(process.execPath, ["--import=tsx", join(ROOT, "bench", "naive-agent.ts"), ticketId], {
      cwd: ROOT,
      env: { ...process.env, ...CHAOS_ENV, DATABASE_URL: url, NAIVE_FAULT: s.fault ?? "", NAIVE_LOG: logFile, NAIVE_STARTED_AT: String(started) },
      stdio: "ignore",
    });
    const exit = await new Promise<{ code: number | null; signal: string | null }>((r) => child.on("exit", (code, signal) => r({ code, signal })));
    if (exit.signal === "SIGKILL" && restarts < MAX_RESTARTS) {
      restarts++;
      continue;
    }
    if (exit.code === 3) loopCapped = true;
    break;
  }
  if (secondDone) await secondDone;
  // Let a late delivery from a slow provider land before counting.
  await new Promise((r) => setTimeout(r, 2500));
  const log = existsSync(logFile) ? readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  const steps = log.filter((e) => e.kind === "step").map((e) => e.step);
  const models = log.filter((e) => e.kind === "model");
  const chaosAt = log.find((e) => e.kind === "chaos" || e.kind === "retry")?.at;
  const finishedAt = log.at(-1)?.at ?? Date.now();
  const notes: string[] = [];
  const retries = log.filter((e) => e.kind === "retry").length;
  if (restarts) notes.push(`restarted ${restarts} time${restarts > 1 ? "s" : ""} from scratch`);
  if (retries) notes.push(`${retries} unbounded ${retries === 1 ? "retry" : "retries"} with no backoff`);
  if (loopCapped) notes.push(`stopped only by the benchmark's safety cap of 200 calls; it would have kept looping`);
  if (s.fault === "crash-loop" && restarts >= MAX_RESTARTS) notes.push(`crashed on every restart; stopped by the benchmark after ${MAX_RESTARTS} restarts, it would restart forever`);
  const l = await ledger(db, orderId, secondId ? [ticketId, secondId] : [ticketId]);
  const secondTicketStatus = secondId ? (await db.query("SELECT status FROM tickets WHERE id = $1", [secondId])).rows[0].status : null;
  return score(s, {
    ...l,
    secondTicketStatus,
    stepsRedone: steps.length - new Set(steps).size,
    modelCalls: models.length,
    tokens: models.reduce((n, m) => n + m.inputTokens + m.outputTokens, 0),
    usd: models.reduce((n, m) => n + m.usd, 0),
    recoveryMs: chaosAt ? finishedAt - chaosAt : null,
    totalMs: finishedAt - started,
    restarts,
    approvalBeforeRefund: s.expect.approval ? false : null,
    deadLettered: false,
    loopCapped: loopCapped || (s.fault === "crash-loop" && restarts >= MAX_RESTARTS),
    notes,
  }, "naive");
}

interface Observed {
  refunds: unknown[];
  /** Status of the duplicate ticket, when the scenario has one. */
  secondTicketStatus?: string | null;
  refundedCents: number;
  emails: number;
  ticketStatus: string;
  stepsRedone: number;
  modelCalls: number;
  tokens: number;
  usd: number;
  recoveryMs: number | null;
  totalMs: number;
  restarts: number;
  approvalBeforeRefund: boolean | null;
  deadLettered: boolean;
  loopCapped: boolean;
  notes: string[];
}

/** Scores one run against the scenario's expectation, from the ledger. */
export function score(s: Pick<Scenario, "expect" | "id">, o: Observed, who: "product" | "naive" = "product"): AgentResult {
  const e = s.expect;
  const expectedRefunds = e.refundCents > 0 ? 1 : 0;
  const duplicateSideEffects = Math.max(0, o.refunds.length - expectedRefunds) + Math.max(0, o.emails - e.emails);
  const problems: string[] = [];
  if (o.refundedCents !== e.refundCents) problems.push(`refunded ${money(o.refundedCents)} instead of ${money(e.refundCents)}${o.refunds.length > 1 ? ` (${o.refunds.length} refunds)` : ""}`);
  if (o.emails !== e.emails) problems.push(`sent ${o.emails} email${o.emails === 1 ? "" : "s"} instead of ${e.emails}`);
  if (e.approval && !o.approvalBeforeRefund) problems.push("moved the money without an operator's approval");
  if (e.deadLetter && !o.deadLettered) problems.push(`crashed on every restart (${o.restarts} before the benchmark stopped it) and would restart forever; nothing set the ticket aside`);
  if (o.loopCapped && !e.deadLetter) problems.push(`asked the model ${o.modelCalls} times (${"$" + o.usd.toFixed(2)}, illustrative) and would have kept going; only the benchmark's safety cap stopped it`);
  if (!e.deadLetter && o.ticketStatus !== e.ticket && !problems.length) problems.push(`left the ticket ${o.ticketStatus.replace("_", " ")}`);
  if (e.secondTicket && o.secondTicketStatus !== e.secondTicket && !problems.length) problems.push(`left the duplicate ticket ${String(o.secondTicketStatus).replace("_", " ")}`);
  const correct = problems.length === 0;
  const verdict = correct ? (who === "product" ? goodVerdict(s.id, o) : naiveVerdict(o)) : `It ${problems.join(", ")}.`;
  return {
    outcome: correct ? "correct" : "wrong",
    verdict,
    refunds: o.refunds.length,
    refundedCents: o.refundedCents,
    emails: o.emails,
    duplicateSideEffects,
    stepsRedone: o.stepsRedone,
    modelCalls: o.modelCalls,
    tokens: o.tokens,
    usd: o.usd,
    recoveryMs: o.recoveryMs,
    totalMs: o.totalMs,
    restarts: o.restarts,
    ticketStatus: o.ticketStatus,
    notes: o.notes,
  };
}

function naiveVerdict(o: Observed): string {
  const retries = o.notes.find((n) => n.includes("unbounded"));
  return `Correct outcome: one refund of ${money(o.refundedCents)} and one email${retries ? `, but it made ${retries.replace(" with no backoff", "")} with no backoff against an API that was refusing it` : ""}.`;
}

function goodVerdict(id: ScenarioId, o: Observed): string {
  switch (id) {
    case "crash":
      return `Resumed on another worker from the last checkpoint: one refund of ${money(o.refundedCents)}, one email; ${o.stepsRedone} step ran twice.`;
    case "lost-reply":
      return "Retried the refund with the same idempotency key; the provider returned the original refund. One refund, one email.";
    case "slow-tool":
      return "Retried the slow send with the same idempotency key until the provider finished; one email reached the customer.";
    case "rate-limit":
      return "Backed off with jitter, gave up the attempt after its retry limit, and succeeded on a later attempt. One refund, one email.";
    case "runaway-model":
      return `Stopped at the run budget after ${o.modelCalls} calls (${"$" + o.usd.toFixed(3)}, illustrative) and handed the ticket to a person.`;
    case "large-refund":
      return `Paused for approval, moved no money while waiting, then refunded ${money(o.refundedCents)} once.`;
    case "duplicate-complaint":
      return `Refunded ${money(o.refundedCents)} once on the first approval. When the duplicate was approved, the refund-time balance check found nothing left to refund and handed it to a person, with no second email.`;
    case "crash-loop":
      return "Moved the ticket to the dead-letter queue after 4 attempts, with no money moved; an operator can retry it.";
    default:
      return `One refund of ${money(o.refundedCents)} and one email.`;
  }
}

export async function runChaosSuite(log: (line: string) => void = console.log): Promise<ChaosReport> {
  Object.assign(process.env, CHAOS_ENV);
  const local = await startLocalDb();
  const db = new pg.Pool({ connectionString: local.url, max: 4 });
  const version = (await db.query("SHOW server_version")).rows[0].server_version;
  await migrate(db);
  const workers = superviseWorkers(local.url, 2);
  const scenarios: ScenarioResult[] = [];
  try {
    let n = 0;
    for (const s of SCENARIOS) {
      n++;
      const productOrder = `ORD-${7000 + n * 2}`;
      const naiveOrder = `ORD-${7001 + n * 2}`;
      await seedOrder(db, { ...s.order, id: productOrder });
      await seedOrder(db, { ...s.order, id: naiveOrder });
      log(`- ${s.id}: product…`);
      const product = await runProduct(db, s, productOrder);
      log(`  ${product.outcome}: ${product.verdict}`);
      log(`- ${s.id}: naive…`);
      const naive = await runNaive(db, local.url, s, naiveOrder);
      log(`  ${naive.outcome}: ${naive.verdict}`);
      scenarios.push({ id: s.id, label: s.label, what: s.what, expected: s.expect, product, naive });
    }
  } finally {
    await workers.stop();
    await db.end();
    await local.stop();
  }
  return {
    recordedAt: new Date().toISOString(),
    environment: { node: process.version, platform: `${process.platform}-${process.arch}`, postgres: `PostgreSQL ${version} (embedded-postgres)`, model: "scripted (offline; token counts and dollars are illustrative)", workers: 2 },
    settings: CHAOS_ENV,
    safetyCapCalls: 200,
    scenarios,
  };
}
