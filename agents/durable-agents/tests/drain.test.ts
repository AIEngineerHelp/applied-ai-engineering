// The serverless worker used by the public demo: a "killed" worker abandons its run without
// another write, a replacement takes it over after the lease expires, and the order is refunded once.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { MAYA, eventsFor, ledgerFor, setupDb, type TestDb } from "./helpers.ts";
import { autoReleaseKillSwitch, drain, resetDemo, workSoon } from "../lib/drain.ts";
import { killSwitch, setKillSwitch, submitTicket } from "../lib/operations.ts";
import { seedDemo } from "../lib/seed.ts";

let t: TestDb;
before(async () => {
  t = await setupDb();
});
after(async () => {
  await t.close();
});

test("serverless drain: a worker killed after the refund is replaced, the run resumes, and the order is refunded once", async () => {
  const { runId, ticketId } = await submitTicket(t.db, { ...MAYA, chaos: { fault: "crash" } }, "test");
  assert.equal(await workSoon(t.db), true);
  await drain(t.db, 20_000);
  const run = (await t.db.query("SELECT status, attempts, last_error FROM runs WHERE id = $1", [runId])).rows[0];
  assert.equal(run.status, "succeeded", run.last_error);
  assert.equal(run.attempts, 2);
  const ledger = await ledgerFor(t.db, "ORD-1042", ticketId);
  assert.equal(ledger.refunds.length, 1, "exactly one refund");
  assert.equal(ledger.refunds[0].replays, 1, "the resumed refund was answered from its idempotency key");
  assert.equal(ledger.emails.length, 1);
  const kinds = (await eventsFor(t.db, runId)).map((e) => e.kind);
  assert.ok(kinds.includes("taken_over"), "a new worker took the run over after the lease expired");
  assert.equal(await workSoon(t.db), false, "nothing is left for a worker");
});

test("the kill switch releases itself after the configured minutes, and reset clears the desk", async () => {
  process.env.KILL_SWITCH_AUTO_RELEASE_MIN = "1";
  try {
    await setKillSwitch(t.db, true, "visitor", null);
    assert.equal(await autoReleaseKillSwitch(t.db), false, "not yet");
    await t.db.query("UPDATE settings SET updated_at = now() - interval '2 minutes' WHERE key = 'kill_switch'");
    assert.equal(await autoReleaseKillSwitch(t.db), true);
    assert.equal((await killSwitch(t.db)).engaged, false);
  } finally {
    delete process.env.KILL_SWITCH_AUTO_RELEASE_MIN;
  }
  await resetDemo(t.db);
  await seedDemo(t.db);
  const counts = (await t.db.query("SELECT (SELECT count(*) FROM tickets)::int AS tickets, (SELECT count(*) FROM payment_ledger)::int AS refunds, (SELECT count(*) FROM orders)::int AS orders")).rows[0];
  assert.deepEqual(counts, { tickets: 0, refunds: 0, orders: 5 });
});
