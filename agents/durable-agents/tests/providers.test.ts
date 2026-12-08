// Idempotency at the providers: the local ledger and outbox against a real Postgres, and the
// Stripe and Resend adapters against fakes of their SDKs.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { setupDb, type TestDb } from "./helpers.ts";
import { LocalOutbox, ResendEmail, type ResendLike } from "../lib/adapters/email.ts";
import { LocalPayments, StripePayments, assertStripeTestKey, type StripeLike } from "../lib/adapters/payments.ts";
import { CallError, classify } from "../lib/retry.ts";

let t: TestDb;
before(async () => {
  t = await setupDb();
});
after(async () => {
  await t.close();
});

const req = (key: string | null, amountCents = 1000) => ({ orderId: "ORD-1042", paymentRef: "pi_1", amountCents, idempotencyKey: key });
const count = async (sql: string, args: unknown[]) => (await t.db.query(sql, args)).rows.length;

test("same key, same request: the original refund comes back and no money moves twice", async () => {
  const payments = new LocalPayments(t.db);
  const first = await payments.refund(req("refund:k1"));
  const second = await payments.refund(req("refund:k1"));
  assert.equal(second.refundId, first.refundId);
  assert.equal(first.replayed, false);
  assert.equal(second.replayed, true);
  assert.equal(await count("SELECT 1 FROM payment_ledger WHERE idempotency_key = $1", ["refund:k1"]), 1);
});

test("same key, different amount: refused as a caller bug (400), not replayed", async () => {
  const payments = new LocalPayments(t.db);
  await payments.refund(req("refund:k2", 1000));
  await assert.rejects(payments.refund(req("refund:k2", 2000)), (e: CallError) => e.status === 400 && classify(e) === "client");
});

test("same key while the first request is still running: 409, which the retry policy treats as retryable", async () => {
  await t.db.query("INSERT INTO payment_ledger (id, idempotency_key, request_hash, order_id, payment_ref, amount_cents, status) VALUES ('re_busy', 'refund:k3', $1, 'ORD-1042', 'pi_1', 1000, 'processing')", [
    // the hash of req("refund:k3") as LocalPayments computes it
    (await import("../lib/ids.ts")).requestHash({ orderId: "ORD-1042", paymentRef: "pi_1", amountCents: 1000 }),
  ]);
  await assert.rejects(new LocalPayments(t.db).refund(req("refund:k3")), (e: CallError) => e.status === 409 && classify(e) === "conflict");
});

test("without a key, every call is a new refund (what the naive baseline does)", async () => {
  const payments = new LocalPayments(t.db);
  await payments.refund(req(null, 777));
  await payments.refund(req(null, 777));
  assert.equal(await count("SELECT 1 FROM payment_ledger WHERE idempotency_key IS NULL AND amount_cents = 777", []), 2);
});

test("lost reply: the refund is in the ledger even though the caller saw a network error; the retry is answered from the key", async () => {
  let drop = true;
  const payments = new LocalPayments(t.db, { dropReply: async () => (drop ? ((drop = false), true) : false) });
  await assert.rejects(payments.refund(req("refund:k4")), (e: CallError) => classify(e) === "network");
  assert.equal(await count("SELECT 1 FROM payment_ledger WHERE idempotency_key = 'refund:k4' AND status = 'succeeded'", []), 1);
  const retry = await payments.refund(req("refund:k4"));
  assert.equal(retry.replayed, true);
  assert.equal(await count("SELECT 1 FROM payment_ledger WHERE idempotency_key = 'refund:k4'", []), 1);
});

test("email outbox: one message per key, even when the first send is slow and a retry arrives meanwhile", async () => {
  let slow = true;
  const outbox = new LocalOutbox(t.db, { delayMs: async () => (slow ? ((slow = false), 300) : 0) });
  const message = { ticketId: "tkt_x", to: "a@example.com", subject: "Hi", body: "Body", idempotencyKey: "email:tkt_x:refunded" };
  const first = outbox.send(message);
  await new Promise((r) => setTimeout(r, 50));
  await assert.rejects(outbox.send(message), (e: CallError) => e.status === 409);
  const original = await first;
  const replay = await outbox.send(message);
  assert.equal(replay.messageId, original.messageId);
  assert.equal(replay.replayed, true);
  await assert.rejects(outbox.send({ ...message, body: "Different" }), (e: CallError) => classify(e) === "client");
  assert.equal(await count("SELECT 1 FROM email_outbox WHERE idempotency_key = $1", [message.idempotencyKey]), 1);
});

test("stripe adapter: passes the idempotency key, reads Idempotent-Replayed, refuses live keys and keyless calls", async () => {
  const calls: unknown[] = [];
  const fake: StripeLike = {
    refunds: {
      create: async (params, options) => {
        calls.push({ params, options });
        return { id: "re_123", amount: params.amount, lastResponse: { headers: { "idempotent-replayed": calls.length > 1 ? "true" : "false" } } };
      },
    },
  };
  const stripe = new StripePayments(fake);
  assert.deepEqual(await stripe.refund(req("refund:tkt_1", 12000)), { refundId: "re_123", amountCents: 12000, replayed: false });
  assert.equal((await stripe.refund(req("refund:tkt_1", 12000))).replayed, true);
  assert.deepEqual(calls[0], { params: { payment_intent: "pi_1", amount: 12000, reason: "requested_by_customer", metadata: { order_id: "ORD-1042" } }, options: { idempotencyKey: "refund:tkt_1" } });
  await assert.rejects(stripe.refund(req(null)), /idempotency key/);
  assert.throws(() => assertStripeTestKey("sk_live_abc"), /test-mode/);
  assert.throws(() => assertStripeTestKey(""), /test-mode/);
  assert.doesNotThrow(() => assertStripeTestKey("sk_test_abc"));
});

test("resend adapter: passes the idempotency key; a concurrent duplicate is retryable, a changed payload is not", async () => {
  const seen: unknown[] = [];
  let reply: Awaited<ReturnType<ResendLike["emails"]["send"]>> = { data: { id: "em_1" }, error: null };
  const fake: ResendLike = { emails: { send: async (payload, options) => (seen.push({ payload, options }), reply) } };
  const resend = new ResendEmail(fake, "Support <support@example.com>");
  const msg = { ticketId: "tkt_1", to: "a@example.com", subject: "S", body: "B", idempotencyKey: "email:tkt_1:refunded" };
  assert.deepEqual(await resend.send(msg), { messageId: "em_1", replayed: false });
  assert.deepEqual(seen[0], { payload: { from: "Support <support@example.com>", to: "a@example.com", subject: "S", text: "B" }, options: { idempotencyKey: "email:tkt_1:refunded" } });
  reply = { data: null, error: { name: "concurrent_idempotent_requests", message: "in progress", statusCode: 409 } };
  await assert.rejects(resend.send(msg), (e: CallError) => classify(e) === "conflict");
  reply = { data: null, error: { name: "invalid_idempotent_request", message: "payload differs", statusCode: 409 } };
  await assert.rejects(resend.send(msg), (e: CallError) => classify(e) === "client");
  reply = { data: null, error: { name: "rate_limit_exceeded", message: "slow down", statusCode: 429 } };
  await assert.rejects(resend.send(msg), (e: CallError) => classify(e) === "rate_limit");
});
