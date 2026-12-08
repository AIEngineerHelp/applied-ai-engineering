// The baseline really does what the chaos suite says it does, and the scoring reads the ledger right.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setupDb, FAST_ENV, ledgerFor, type TestDb } from "./helpers.ts";
import { score } from "../lib/chaos-suite.ts";
import { newId } from "../lib/ids.ts";

let t: TestDb;
before(async () => {
  t = await setupDb();
});
after(async () => {
  await t.close();
});

async function naiveTicket() {
  const id = newId("tkt");
  await t.db.query(
    "INSERT INTO tickets (id, source, customer_email, customer_name, subject, body, order_id) VALUES ($1, 'benchmark', 'maya.chen@example.com', 'Maya Chen', 'Jacket arrived damaged', 'The jacket is torn. Could I get a refund of $120 for the jacket please?', 'ORD-1042')",
    [id],
  );
  return id;
}

function runNaive(ticketId: string, fault: string) {
  const log = join(mkdtempSync(join(tmpdir(), "naive-test-")), "log.jsonl");
  writeFileSync(log, "");
  return new Promise<{ code: number | null; signal: string | null; log: string }>((resolve) => {
    const child = spawn(process.execPath, ["--import=tsx", "bench/naive-agent.ts", ticketId], {
      cwd: join(import.meta.dirname, ".."),
      env: { ...process.env, ...FAST_ENV, DATABASE_URL: t.url, NAIVE_FAULT: fault, NAIVE_LOG: log },
      stdio: "ignore",
    });
    child.on("exit", (code, signal) => resolve({ code, signal, log }));
  });
}

test("naive loop + lost reply: it really refunds twice", async () => {
  await t.db.query("DELETE FROM payment_ledger WHERE order_id = 'ORD-1042'");
  const ticket = await naiveTicket();
  const r = await runNaive(ticket, "lost-reply");
  assert.equal(r.code, 0);
  const l = await ledgerFor(t.db, "ORD-1042", ticket);
  assert.equal(l.refunds.length, 2);
  assert.equal(l.refundedCents, 24000);
});

test("naive loop + crash: the restart begins from scratch and refunds again", async () => {
  await t.db.query("DELETE FROM payment_ledger WHERE order_id = 'ORD-1042'");
  const ticket = await naiveTicket();
  const first = await runNaive(ticket, "crash");
  assert.equal(first.signal, "SIGKILL");
  const second = await runNaive(ticket, "crash");
  assert.equal(second.code, 0);
  const l = await ledgerFor(t.db, "ORD-1042", ticket);
  assert.equal(l.refunds.length, 2, "120 of 240 was refunded, so 120 still looked refundable after the restart");
  const steps = readFileSync(second.log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === "step");
  assert.equal(steps[0].step, "triage", "progress was lost: it started over");
});

test("naive loop + runaway model: it would loop forever; only the safety cap stops it", async () => {
  const ticket = await naiveTicket();
  const r = await runNaive(ticket, "runaway-model");
  assert.equal(r.code, 3);
  const models = readFileSync(r.log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.kind === "model");
  assert.equal(models.length, 200);
});

test("scoring counts duplicates from the ledger and explains them in plain words", () => {
  const observed = {
    refunds: [{}, {}],
    refundedCents: 24000,
    emails: 1,
    ticketStatus: "resolved",
    stepsRedone: 4,
    modelCalls: 3,
    tokens: 900,
    usd: 0.0005,
    recoveryMs: 200,
    totalMs: 400,
    restarts: 1,
    approvalBeforeRefund: null,
    deadLettered: false,
    loopCapped: false,
    notes: [],
  };
  const r = score({ id: "crash", expect: { refundCents: 12000, emails: 1, ticket: "resolved" } }, observed, "naive");
  assert.equal(r.outcome, "wrong");
  assert.equal(r.duplicateSideEffects, 1);
  assert.equal(r.verdict, "It refunded $240.00 instead of $120.00 (2 refunds).");
  const ok = score({ id: "crash", expect: { refundCents: 12000, emails: 1, ticket: "resolved" } }, { ...observed, refunds: [{}], refundedCents: 12000, stepsRedone: 1 });
  assert.equal(ok.outcome, "correct");
  const unapproved = score({ id: "large-refund", expect: { refundCents: 48000, emails: 1, ticket: "resolved", approval: true } }, { ...observed, refunds: [{}], refundedCents: 48000, approvalBeforeRefund: false }, "naive");
  assert.match(unapproved.verdict, /without an operator's approval/);
  const dup = { id: "duplicate-complaint" as const, expect: { refundCents: 48000, emails: 1, ticket: "resolved", approval: true, secondTicket: "needs_human" } };
  const doubled = score(dup, { ...observed, refunds: [{}, {}], refundedCents: 96000, emails: 2, approvalBeforeRefund: true, secondTicketStatus: "resolved" }, "naive");
  assert.equal(doubled.outcome, "wrong");
  assert.equal(doubled.duplicateSideEffects, 2, "a second refund and a second email");
  assert.equal(score(dup, { ...observed, refunds: [{}], refundedCents: 48000, emails: 1, approvalBeforeRefund: true, secondTicketStatus: "needs_human" }).outcome, "correct");
  assert.match(score(dup, { ...observed, refunds: [{}], refundedCents: 48000, emails: 1, approvalBeforeRefund: true, secondTicketStatus: "open" }).verdict, /duplicate ticket/);
});
