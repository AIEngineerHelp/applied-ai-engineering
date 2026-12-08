// What operators and the intake API can do. The console's routes and the tests call these same
// functions, so what the tests prove is what the buttons do.
import { z } from "zod";
import { budgetConfig, queueConfig } from "./config.ts";
import { FAULTS, chaosEnabled } from "./chaos.ts";
import { inTransaction, type Db, type Queryable } from "./db/pool.ts";
import { KillSwitchEngagedError } from "./errors.ts";
import { audit } from "./events.ts";
import { newId } from "./ids.ts";

export const TicketInput = z
  .object({
    externalId: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[\w.:-]+$/, "use letters, digits, '.', ':', '_' or '-'")
      .optional(),
    customer: z.object({ email: z.email().max(254), name: z.string().trim().min(1).max(120) }).strict(),
    subject: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(5000),
    orderId: z
      .string()
      .regex(/^ORD-\d{4,8}$/, "order ids look like ORD-1042")
      .optional(),
    chaos: z.object({ fault: z.enum(FAULTS) }).strict().optional(),
  })
  .strict();
export type TicketInput = z.infer<typeof TicketInput>;

export interface Submitted {
  ticketId: string;
  runId: string;
  created: boolean;
}

/** Creates a ticket and queues its run. Resubmitting the same externalId returns the first ticket. */
export async function submitTicket(db: Db, input: TicketInput, actor: string, source: "api" | "console" = "api"): Promise<Submitted> {
  if (input.chaos && !chaosEnabled()) throw new ChaosDisabledError();
  return inTransaction(db, async (tx) => {
    if (input.externalId) {
      const existing = await tx.query<{ id: string; run_id: string }>(
        "SELECT t.id, r.id AS run_id FROM tickets t JOIN runs r ON r.ticket_id = t.id WHERE t.external_id = $1 ORDER BY r.created_at LIMIT 1",
        [input.externalId],
      );
      if (existing.rows[0]) return { ticketId: existing.rows[0].id, runId: existing.rows[0].run_id, created: false };
    }
    const ticketId = newId("tkt");
    const runId = newId("run");
    const inserted = await tx.query(
      `INSERT INTO tickets (id, external_id, source, customer_email, customer_name, subject, body, order_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (external_id) DO NOTHING`,
      [ticketId, input.externalId ?? null, source, input.customer.email, input.customer.name, input.subject, input.body, input.orderId ?? null],
    );
    if (inserted.rowCount === 0) throw new Error("a ticket with this externalId was created concurrently; retry the request");
    const budget = budgetConfig();
    await tx.query("INSERT INTO runs (id, ticket_id, thread_id, max_attempts, chaos, budget_usd, budget_calls) VALUES ($1, $2, $3, $4, $5, $6, $7)", [
      runId,
      ticketId,
      runId,
      queueConfig().maxAttempts,
      input.chaos ? JSON.stringify(input.chaos) : null,
      budget.runUsd,
      budget.runModelCalls,
    ]);
    await audit(tx, actor, "ticket_submitted", ticketId, { run: runId, source, externalId: input.externalId ?? null, chaos: input.chaos?.fault ?? null });
    return { ticketId, runId, created: true };
  });
}

export class ChaosDisabledError extends Error {
  constructor() {
    super("chaos faults are disabled here (they need the local providers and CHAOS_ENABLED)");
  }
}

export class ConflictError extends Error {}

/** Records an operator's decision and queues the run to resume. A decision can be made once. */
export async function decideApproval(db: Db, approvalId: string, approved: boolean, operator: string, note: string | null): Promise<{ runId: string }> {
  return inTransaction(db, async (tx) => {
    const { rows } = await tx.query<{ run_id: string; ticket_id: string; amount_cents: number }>(
      `UPDATE approvals SET status = $2, decided_by = $3, decided_at = now(), note = $4
        WHERE id = $1 AND status = 'pending' RETURNING run_id, ticket_id, amount_cents`,
      [approvalId, approved ? "approved" : "rejected", operator, note],
    );
    const row = rows[0];
    if (!row) throw new ConflictError("this approval was already decided or does not exist");
    await tx.query("UPDATE runs SET status = 'queued', available_at = now() WHERE id = $1 AND status = 'waiting_approval'", [row.run_id]);
    await tx.query("UPDATE tickets SET status = 'in_progress', updated_at = now() WHERE id = $1", [row.ticket_id]);
    await audit(tx, `operator:${operator}`, approved ? "approval_approved" : "approval_rejected", row.ticket_id, { approval: approvalId, run: row.run_id, amountCents: row.amount_cents, note });
    return { runId: row.run_id };
  });
}

/** The decision a resumed run passes to LangGraph's Command({ resume }), if one was made. */
export async function approvalDecision(db: Queryable, runId: string): Promise<{ approved: boolean; by: string; note: string | null } | null> {
  const { rows } = await db.query("SELECT status, decided_by, note FROM approvals WHERE run_id = $1 AND status <> 'pending'", [runId]);
  const r = rows[0];
  return r ? { approved: r.status === "approved", by: r.decided_by, note: r.note } : null;
}

/** Moves a dead-lettered run back to the queue with fresh attempts. It resumes from its checkpoint. */
export async function retryDead(db: Db, runId: string, operator: string): Promise<void> {
  await inTransaction(db, async (tx) => {
    const { rows } = await tx.query<{ ticket_id: string }>(
      "UPDATE runs SET status = 'queued', attempts = 0, available_at = now(), finished_at = NULL WHERE id = $1 AND status = 'dead' RETURNING ticket_id",
      [runId],
    );
    if (!rows[0]) throw new ConflictError("this run is not in the dead-letter queue");
    await tx.query("UPDATE tickets SET status = 'open', updated_at = now() WHERE id = $1", [rows[0].ticket_id]);
    await audit(tx, `operator:${operator}`, "dead_letter_retried", rows[0].ticket_id, { run: runId });
  });
}

export async function killSwitch(db: Queryable): Promise<{ engaged: boolean; by: string | null; at: string | null }> {
  const { rows } = await db.query("SELECT value, updated_by, updated_at FROM settings WHERE key = 'kill_switch'");
  const r = rows[0];
  return { engaged: Boolean(r?.value?.engaged), by: r?.updated_by ?? null, at: r?.updated_at ? new Date(r.updated_at).toISOString() : null };
}

/** Engaging stops every side effect at its next check; releasing re-queues the parked runs. */
export async function setKillSwitch(db: Db, engaged: boolean, operator: string, reason: string | null): Promise<{ requeued: number }> {
  return inTransaction(db, async (tx) => {
    await tx.query("UPDATE settings SET value = $1, updated_by = $2, updated_at = now() WHERE key = 'kill_switch'", [JSON.stringify({ engaged, reason }), operator]);
    let requeued = 0;
    if (!engaged) requeued = (await tx.query("UPDATE runs SET status = 'queued', available_at = now() WHERE status = 'paused'")).rowCount ?? 0;
    await audit(tx, `operator:${operator}`, engaged ? "kill_switch_engaged" : "kill_switch_released", null, { reason, requeued });
    return { requeued };
  });
}

// #region kill-switch
export async function assertSideEffectsAllowed(db: Queryable): Promise<void> {
  if ((await killSwitch(db)).engaged) throw new KillSwitchEngagedError();
}
// #endregion
