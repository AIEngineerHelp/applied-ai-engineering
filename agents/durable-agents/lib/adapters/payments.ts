// Payments: the agent refunds through this interface. The local provider (the default) keeps a
// real ledger in Postgres and honours idempotency keys the way Stripe documents them:
//   - same key, same parameters, finished  -> the original result again ("replayed"), nothing new happens
//   - same key, same parameters, in flight -> 409, retry later with the same key
//   - same key, different parameters        -> 400, a bug in the caller
// The Stripe adapter is opt-in (PAYMENTS_PROVIDER=stripe) and refuses anything but a test-mode key.
import type { Db } from "../db/pool.ts";
import { CallError } from "../retry.ts";
import { newId, requestHash } from "../ids.ts";

export interface RefundRequest {
  orderId: string;
  paymentRef: string;
  amountCents: number;
  /** null only in the naive benchmark, to show what happens without one. */
  idempotencyKey: string | null;
}

export interface RefundResult {
  refundId: string;
  amountCents: number;
  /** True when the provider returned a stored result for a repeated key. */
  replayed: boolean;
}

export interface PaymentsProvider {
  readonly name: string;
  refund(request: RefundRequest, signal?: AbortSignal): Promise<RefundResult>;
}

/** Network faults the chaos feature can inject into the local provider. */
export interface PaymentFaults {
  /** Perform the refund, then fail as if the reply was lost. Return true to drop this reply. */
  dropReply?: () => Promise<boolean>;
}

interface LedgerRow {
  id: string;
  request_hash: string;
  amount_cents: number;
  status: "processing" | "succeeded";
}

export class LocalPayments implements PaymentsProvider {
  readonly name = "local";
  constructor(
    private db: Db,
    private faults: PaymentFaults = {},
  ) {}

  async refund(request: RefundRequest): Promise<RefundResult> {
    const hash = requestHash({ orderId: request.orderId, paymentRef: request.paymentRef, amountCents: request.amountCents });
    const id = newId("re");
    // #region provider-idempotency
    if (request.idempotencyKey) {
      const inserted = await this.db.query<LedgerRow>(
        `INSERT INTO payment_ledger (id, idempotency_key, request_hash, order_id, payment_ref, amount_cents, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'processing') ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
        [id, request.idempotencyKey, hash, request.orderId, request.paymentRef, request.amountCents],
      );
      if (inserted.rowCount === 0) return this.replay(request.idempotencyKey, hash);
    // #endregion
    } else {
      await this.db.query(
        `INSERT INTO payment_ledger (id, idempotency_key, request_hash, order_id, payment_ref, amount_cents, status)
         VALUES ($1, NULL, $2, $3, $4, $5, 'processing')`,
        [id, hash, request.orderId, request.paymentRef, request.amountCents],
      );
    }
    await this.db.query("UPDATE payment_ledger SET status = 'succeeded', completed_at = clock_timestamp() WHERE id = $1", [id]);
    // The money has moved. Anything that goes wrong from here is the reply getting lost.
    if (await this.faults.dropReply?.()) throw new CallError("connection reset by peer: the refund reply was lost", "network");
    return { refundId: id, amountCents: request.amountCents, replayed: false };
  }

  private async replay(key: string, hash: string): Promise<RefundResult> {
    // A request the provider accepted finishes on the provider's side even if the caller died, so a
    // "processing" row older than 30 s is completed rather than left to block the key forever.
    await this.db.query("UPDATE payment_ledger SET status = 'succeeded', completed_at = clock_timestamp() WHERE idempotency_key = $1 AND status = 'processing' AND created_at < clock_timestamp() - interval '30 seconds'", [key]);
    const { rows } = await this.db.query<LedgerRow>("SELECT id, request_hash, amount_cents, status FROM payment_ledger WHERE idempotency_key = $1", [key]);
    const row = rows[0];
    if (!row) throw new CallError("idempotency key vanished", "server", 500);
    if (row.request_hash !== hash) throw new CallError(`idempotency key ${key} was reused with different parameters`, "client", 400);
    if (row.status === "processing") throw new CallError(`a request with idempotency key ${key} is still in progress`, "conflict", 409, 500);
    await this.db.query("UPDATE payment_ledger SET replays = replays + 1 WHERE id = $1", [row.id]);
    return { refundId: row.id, amountCents: row.amount_cents, replayed: true };
  }
}

/** The subset of the Stripe client this adapter uses, so tests can pass a fake. */
export interface StripeLike {
  refunds: {
    create(
      params: { payment_intent: string; amount: number; reason?: "requested_by_customer"; metadata?: Record<string, string> },
      options: { idempotencyKey: string },
    ): Promise<{ id: string; amount: number; lastResponse?: { headers?: Record<string, string> } }>;
  };
}

export class StripePayments implements PaymentsProvider {
  readonly name = "stripe";
  constructor(private stripe: StripeLike) {}

  static async fromEnv(): Promise<StripePayments> {
    const key = process.env.STRIPE_SECRET_KEY ?? "";
    assertStripeTestKey(key);
    const { default: Stripe } = await import("stripe");
    // Our call policy owns retries, so the SDK's own retry is off (it would retry under the same key).
    const client = new Stripe(key, { maxNetworkRetries: 0 });
    return new StripePayments(client as unknown as StripeLike);
  }

  async refund(request: RefundRequest): Promise<RefundResult> {
    if (!request.idempotencyKey) throw new CallError("Stripe refunds require an idempotency key in this service", "client", 400);
    const refund = await this.stripe.refunds.create(
      { payment_intent: request.paymentRef, amount: request.amountCents, reason: "requested_by_customer", metadata: { order_id: request.orderId } },
      { idempotencyKey: request.idempotencyKey },
    );
    return { refundId: refund.id, amountCents: refund.amount, replayed: refund.lastResponse?.headers?.["idempotent-replayed"] === "true" };
  }
}

/** Refuses live and missing keys. This example never moves real money. */
export function assertStripeTestKey(key: string): void {
  if (!/^(sk|rk)_test_/.test(key)) throw new Error("PAYMENTS_PROVIDER=stripe needs a test-mode key (sk_test_… or rk_test_…) in STRIPE_SECRET_KEY; live keys are refused");
}
