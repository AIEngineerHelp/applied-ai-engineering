// The local commerce and ticketing systems: order lookup and ticket closing. Both are naturally
// idempotent (a read, and an update to a fixed final state).
import type { Queryable } from "../db/pool.ts";

export interface OrderView {
  id: string;
  customerEmail: string;
  customerName: string;
  totalCents: number;
  currency: string;
  paymentRef: string;
  placedAt: string;
  deliveredAt: string | null;
  /** Already refunded, from the payment ledger (the truth, not the agent's memory). */
  refundedCents: number;
  items: { sku: string; name: string; qty: number; priceCents: number }[];
}

export async function lookupOrder(db: Queryable, orderId: string): Promise<OrderView | null> {
  const { rows } = await db.query(
    `SELECT o.*, COALESCE((SELECT sum(amount_cents) FROM payment_ledger p WHERE p.order_id = o.id AND p.status = 'succeeded'), 0)::int AS refunded
       FROM orders o WHERE o.id = $1`,
    [orderId],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    customerEmail: r.customer_email,
    customerName: r.customer_name,
    totalCents: r.total_cents,
    currency: r.currency,
    paymentRef: r.payment_ref,
    placedAt: new Date(r.placed_at).toISOString(),
    deliveredAt: r.delivered_at ? new Date(r.delivered_at).toISOString() : null,
    refundedCents: r.refunded,
    items: r.items,
  };
}

export type TicketFinalStatus = "resolved" | "denied" | "needs_human";

export async function closeTicket(db: Queryable, ticketId: string, status: TicketFinalStatus, resolution: string): Promise<void> {
  await db.query("UPDATE tickets SET status = $2, resolution = $3, updated_at = now() WHERE id = $1", [ticketId, status, resolution]);
}
