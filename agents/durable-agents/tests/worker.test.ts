// End-to-end worker mechanics with real worker processes and a real SIGKILL.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { DANIEL, MAYA, eventsFor, ledgerFor, runRow, setupDb, spawnWorker, stopWorker, waitFor, waitForStatus, type TestDb } from "./helpers.ts";
import { decideApproval, setKillSwitch, submitTicket, retryDead } from "../lib/operations.ts";
import { Worker } from "../lib/worker.ts";
import { seedOrder } from "../lib/seed.ts";

let t: TestDb;
before(async () => {
  t = await setupDb();
});
after(async () => {
  await t.close();
});

test("happy path: one refund, one email, ticket resolved, every step checkpointed", async () => {
  const { runId, ticketId } = await submitTicket(t.db, MAYA, "test");
  const worker = new Worker(t.db);
  await worker.start();
  try {
    const run = await waitForStatus(t.db, runId, ["succeeded", "dead", "handed_off"]);
    assert.equal(run.status, "succeeded", run.last_error);
  } finally {
    await worker.stop();
  }
  const ledger = await ledgerFor(t.db, "ORD-1042", ticketId);
  assert.equal(ledger.refunds.length, 1);
  assert.equal(ledger.refundedCents, 12000);
  assert.equal(ledger.emails.length, 1);
  assert.match(ledger.emails[0].body, /\$120\.00/);
  const ticket = (await t.db.query("SELECT status FROM tickets WHERE id = $1", [ticketId])).rows[0];
  assert.equal(ticket.status, "resolved");
  const checkpoints = (await eventsFor(t.db, runId)).filter((e) => e.kind === "checkpoint").map((e) => e.step);
  assert.deepEqual(checkpoints, ["triage", "lookup_order", "check_policy", "issue_refund", "draft_email", "send_email", "close_ticket"]);
});

test("a worker killed with SIGKILL after the refund: another worker takes over, resumes from the checkpoint, no second refund", async () => {
  await t.db.query("DELETE FROM payment_ledger WHERE order_id = 'ORD-1042'");
  const { runId, ticketId } = await submitTicket(t.db, { ...MAYA, chaos: { fault: "crash" } }, "test");
  const a = spawnWorker(t.url);
  const exit = await a.exited;
  assert.equal(exit.signal, "SIGKILL", "the first worker really died");
  const b = spawnWorker(t.url);
  try {
    const run = await waitForStatus(t.db, runId, ["succeeded", "dead"]);
    assert.equal(run.status, "succeeded", run.last_error);
    assert.equal(run.attempts, 2);
  } finally {
    await stopWorker(b);
  }
  const ledger = await ledgerFor(t.db, "ORD-1042", ticketId);
  assert.equal(ledger.refunds.length, 1, "exactly one refund in the ledger");
  assert.equal(ledger.refunds[0].replays, 1, "the resumed step's refund call was answered from the idempotency key");
  assert.equal(ledger.emails.length, 1);
  const events = await eventsFor(t.db, runId);
  const takeover = events.find((e) => e.kind === "taken_over");
  assert.ok(takeover, "the second worker took the run over after the lease expired");
  const started = events.filter((e) => e.kind === "step_started").map((e) => e.step);
  // Steps before the crash ran once; only the step in flight (issue_refund) ran twice.
  assert.equal(started.filter((s) => s === "triage").length, 1);
  assert.equal(started.filter((s) => s === "issue_refund").length, 2);
});

test("approval: the run pauses, survives a worker restart, and resumes on the operator's decision", async () => {
  const { runId, ticketId } = await submitTicket(t.db, DANIEL, "test");
  const first = spawnWorker(t.url);
  const waiting = await waitForStatus(t.db, runId, ["waiting_approval", "succeeded", "dead"]);
  assert.equal(waiting.status, "waiting_approval");
  await stopWorker(first); // graceful stop; nothing is running
  assert.equal((await ledgerFor(t.db, "ORD-1043", ticketId)).refunds.length, 0, "no money moves before approval");
  const approval = (await t.db.query("SELECT * FROM approvals WHERE run_id = $1", [runId])).rows[0];
  assert.equal(approval.amount_cents, 48000);
  await decideApproval(t.db, approval.id, true, "test-operator", "zip defect confirmed");
  await assert.rejects(decideApproval(t.db, approval.id, false, "someone-else", null), /already decided/);
  const second = spawnWorker(t.url);
  try {
    const done = await waitForStatus(t.db, runId, ["succeeded", "dead"]);
    assert.equal(done.status, "succeeded", done.last_error);
  } finally {
    await stopWorker(second);
  }
  const ledger = await ledgerFor(t.db, "ORD-1043", ticketId);
  assert.equal(ledger.refunds.length, 1);
  assert.equal(ledger.refundedCents, 48000);
  const triageRuns = (await eventsFor(t.db, runId)).filter((e) => e.kind === "step_started" && e.step === "triage").length;
  assert.equal(triageRuns, 1, "resuming after approval does not redo earlier steps");
});

test("crash on every attempt: the run is dead-lettered after max attempts, then retried from the console", async () => {
  const { runId } = await submitTicket(t.db, { ...MAYA, externalId: "crash-loop-1", chaos: { fault: "crash-loop" } }, "test");
  for (let i = 0; i < 4; i++) {
    const w = spawnWorker(t.url, { RUN_MAX_ATTEMPTS: "4" });
    const exit = await w.exited;
    assert.equal(exit.signal, "SIGKILL");
  }
  // The fourth attempt's lease expires; the next worker to poll moves it to the dead-letter queue.
  const reaper = spawnWorker(t.url);
  try {
    const run = await waitForStatus(t.db, runId, ["dead"]);
    assert.equal(run.attempts, 4);
    assert.match(run.last_error, /stopped responding/);
  } finally {
    await stopWorker(reaper);
  }
  await retryDead(t.db, runId, "test-operator");
  const r = await runRow(t.db, runId);
  assert.equal(r.status, "queued");
  assert.equal(r.attempts, 0);
  // It would crash again (the fault is permanent); take it out of the queue so later tests'
  // in-process workers do not claim it.
  await t.db.query("UPDATE runs SET status = 'cancelled' WHERE id = $1", [runId]);
});

test("kill switch: side effects stop, the run parks, and resumes when released", async () => {
  await setKillSwitch(t.db, true, "test-operator", "incident drill");
  const { runId, ticketId } = await submitTicket(t.db, { ...MAYA, externalId: "kill-switch-1", customer: { email: "lucas.martin@example.com", name: "Lucas Martin" }, body: "My head torch never arrived. Please refund me.", orderId: "ORD-1045" }, "test");
  const worker = new Worker(t.db);
  await worker.start();
  try {
    await waitForStatus(t.db, runId, ["paused"]);
    assert.equal((await ledgerFor(t.db, "ORD-1045", ticketId)).refunds.length, 0);
    const { requeued } = await setKillSwitch(t.db, false, "test-operator", null);
    assert.ok(requeued >= 1);
    const done = await waitForStatus(t.db, runId, ["succeeded", "dead"]);
    assert.equal(done.status, "succeeded", done.last_error);
  } finally {
    await worker.stop();
  }
  assert.equal((await ledgerFor(t.db, "ORD-1045", ticketId)).refunds.length, 1);
});

test("budget: a runaway model is stopped by the run budget and handed to a person", async () => {
  const { runId, ticketId } = await submitTicket(t.db, { ...MAYA, externalId: "runaway-1", chaos: { fault: "runaway-model" } }, "test");
  const worker = new Worker(t.db);
  await worker.start();
  try {
    const run = await waitForStatus(t.db, runId, ["handed_off", "succeeded", "dead"]);
    assert.equal(run.status, "handed_off");
    assert.match(run.outcome, /budget/);
    assert.ok(Number(run.cost_usd) >= Number(run.budget_usd));
    assert.ok(Number(run.cost_usd) < Number(run.budget_usd) + 0.02, "stops within one call of the limit");
  } finally {
    await worker.stop();
  }
  const ticket = (await t.db.query("SELECT status FROM tickets WHERE id = $1", [ticketId])).rows[0];
  assert.equal(ticket.status, "needs_human");
});

test("lease takeover: a worker that loses its lease stops; the new owner finishes", async () => {
  const { runId } = await submitTicket(t.db, { ...MAYA, externalId: "lease-1", customer: { email: "sofia.rossi@example.com", name: "Sofia Rossi" }, body: "Do the bottles come in green?", orderId: "ORD-1046" }, "test");
  // Simulate a worker that claimed the run and then hung (no heartbeats): an expired lease.
  await t.db.query("UPDATE runs SET status = 'running', lease_owner = 'hung-worker', lease_expires_at = now() - interval '1 second', attempts = 1 WHERE id = $1", [runId]);
  const worker = new Worker(t.db);
  await worker.start();
  try {
    const run = await waitForStatus(t.db, runId, ["succeeded", "handed_off", "dead"]);
    assert.equal(run.status, "handed_off", "not a refund request: closed as needs_human");
  } finally {
    await worker.stop();
  }
  const takeover = (await eventsFor(t.db, runId)).find((e) => e.kind === "taken_over");
  assert.equal(takeover?.data.from, "hung-worker");
  // The hung worker cannot write a result any more.
  const { complete } = await import("../lib/queue.ts");
  assert.equal(await complete(t.db, runId, "hung-worker", "succeeded", "late"), false);
});

test("a provider still processing (409) defers the run without using attempts, then the send is answered from its key", async () => {
  Object.assign(process.env, { CALL_MAX_ATTEMPTS: "1", CONFLICT_DELAY_MS: "300", RUN_MAX_ATTEMPTS: "2" });
  const { runId, ticketId } = await submitTicket(t.db, { ...MAYA, externalId: "slow-409", customer: { email: "lucas.martin@example.com", name: "Lucas Martin" }, body: "My head torch never arrived. Please refund me.", orderId: "ORD-1045", chaos: { fault: "slow-tool" } }, "test");
  const worker = new Worker(t.db);
  await worker.start();
  try {
    const run = await waitForStatus(t.db, runId, ["succeeded", "dead"]);
    assert.equal(run.status, "succeeded", run.last_error);
    assert.ok(run.attempts <= 2, "deferrals did not use up attempts");
  } finally {
    await worker.stop();
    for (const k of ["CALL_MAX_ATTEMPTS", "CONFLICT_DELAY_MS", "RUN_MAX_ATTEMPTS"]) delete process.env[k];
  }
  assert.ok((await eventsFor(t.db, runId)).some((e) => e.kind === "deferred"));
  const ledger = await ledgerFor(t.db, "ORD-1045", ticketId);
  assert.equal(ledger.emails.length, 1);
  assert.equal(ledger.emails[0].replays, 1);
});

test("graceful shutdown hands an unfinished run back to the queue without counting the attempt", async () => {
  process.env.SCRIPTED_LATENCY_MS = "3000";
  process.env.SHUTDOWN_GRACE_MS = "200";
  const { runId } = await submitTicket(t.db, { ...MAYA, externalId: "sigterm-1" }, "test");
  const worker = new Worker(t.db);
  await worker.start();
  try {
    await waitFor("the run to start", async () => (await runRow(t.db, runId)).status === "running");
    await worker.stop();
    const run = await runRow(t.db, runId);
    assert.equal(run.status, "queued");
    assert.equal(run.attempts, 0);
    assert.ok((await eventsFor(t.db, runId)).some((e) => e.kind === "released"));
  } finally {
    process.env.SCRIPTED_LATENCY_MS = "0";
    process.env.SHUTDOWN_GRACE_MS = "3000";
  }
  // Drain it so later tests start from an empty queue.
  const drain = new Worker(t.db);
  await drain.start();
  await waitForStatus(t.db, runId, ["succeeded", "dead"]);
  await drain.stop();
});

const DUP_ORDER = { name: "Daniel Okafor", email: "daniel.okafor@example.com", items: [{ sku: "SLP-DOWN-20", name: "Down sleeping bag", qty: 1, priceCents: 48000 }], placedDaysAgo: 7, deliveredDaysAgo: 3 };

test("two tickets for the same order, both approved: the order is refunded once and the second goes to a person", async () => {
  await seedOrder(t.db, { ...DUP_ORDER, id: "ORD-DUP1" });
  const ticket = { ...DANIEL, orderId: "ORD-DUP1" };
  const a = await submitTicket(t.db, ticket, "test");
  const b = await submitTicket(t.db, { ...ticket, body: "Following up: the sleeping bag zip is broken. Please refund me." }, "test");
  const worker = new Worker(t.db);
  await worker.start();
  try {
    await waitForStatus(t.db, a.runId, ["waiting_approval"]);
    await waitForStatus(t.db, b.runId, ["waiting_approval"]);
    // An operator approves the first; while the second still waits, the refund lands.
    const approvalOf = async (runId: string) => (await t.db.query("SELECT id FROM approvals WHERE run_id = $1", [runId])).rows[0].id;
    await decideApproval(t.db, await approvalOf(a.runId), true, "test-operator", null);
    assert.equal((await waitForStatus(t.db, a.runId, ["succeeded", "handed_off", "dead"])).status, "succeeded");
    // Then the duplicate is approved too, by someone who did not notice.
    await decideApproval(t.db, await approvalOf(b.runId), true, "test-operator", null);
    const second = await waitForStatus(t.db, b.runId, ["succeeded", "handed_off", "dead"]);
    assert.equal(second.status, "handed_off", second.last_error);
    assert.match(second.outcome, /still refundable|already been refunded/);
  } finally {
    await worker.stop();
  }
  const refunds = (await t.db.query("SELECT amount_cents FROM payment_ledger WHERE order_id = 'ORD-DUP1'")).rows;
  assert.deepEqual(refunds.map((r) => r.amount_cents), [48000], "one refund of the order total, never more");
  assert.equal((await ledgerFor(t.db, "ORD-DUP1", b.ticketId)).emails.length, 0, "the blocked ticket sends no refund email");
  assert.equal((await t.db.query("SELECT status FROM tickets WHERE id = $1", [b.ticketId])).rows[0].status, "needs_human");
});

test("an approval decided before the worker parks the run does not leave the run stuck", async () => {
  await seedOrder(t.db, { ...DUP_ORDER, id: "ORD-RACE1" });
  const { runId } = await submitTicket(t.db, { ...DANIEL, orderId: "ORD-RACE1" }, "test");
  const ticketId = (await runRow(t.db, runId)).ticket_id;
  // The operator's decision is already recorded when the worker reaches the approval step.
  await t.db.query("INSERT INTO approvals (id, run_id, ticket_id, amount_cents, reason, status, decided_by, decided_at) VALUES ($1, $2, $3, 48000, 'test', 'approved', 'test-operator', now())", [`apr_${runId.slice(4)}`, runId, ticketId]);
  const worker = new Worker(t.db);
  await worker.start();
  try {
    const done = await waitForStatus(t.db, runId, ["succeeded", "handed_off", "dead"], 10_000);
    assert.equal(done.status, "succeeded", done.last_error);
  } finally {
    await worker.stop();
  }
});
