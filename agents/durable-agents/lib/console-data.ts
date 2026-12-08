// Read models for the operator console. Server components call these directly.
import { budgetConfig, queueConfig } from "./config.ts";
import type { Queryable } from "./db/pool.ts";
import { killSwitch } from "./operations.ts";

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

export interface TicketListItem {
  id: string;
  subject: string;
  customerName: string;
  customerEmail: string;
  orderId: string | null;
  status: string;
  source: string;
  createdAt: string;
  updatedAt: string;
  runId: string | null;
  runStatus: string | null;
  attempts: number;
  costUsd: number;
  chaos: string | null;
}

export async function listTickets(db: Queryable, limit = 100): Promise<TicketListItem[]> {
  const { rows } = await db.query(
    `SELECT t.*, r.id AS run_id, r.status AS run_status, r.attempts, r.cost_usd::float AS cost, r.chaos
       FROM tickets t
       LEFT JOIN LATERAL (SELECT * FROM runs WHERE ticket_id = t.id ORDER BY created_at DESC LIMIT 1) r ON true
      WHERE t.source <> 'benchmark'
      ORDER BY t.created_at DESC LIMIT $1`,
    [limit],
  );
  return rows.map((r) => ({
    id: r.id,
    subject: r.subject,
    customerName: r.customer_name,
    customerEmail: r.customer_email,
    orderId: r.order_id,
    status: r.status,
    source: r.source,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    runId: r.run_id,
    runStatus: r.run_status,
    attempts: r.attempts ?? 0,
    costUsd: r.cost ?? 0,
    chaos: r.chaos?.fault ?? null,
  }));
}

export async function counts(db: Queryable) {
  const { rows } = await db.query(
    `SELECT
       (SELECT count(*) FROM tickets WHERE status IN ('open','in_progress') AND source <> 'benchmark')::int AS active,
       (SELECT count(*) FROM approvals WHERE status = 'pending')::int AS approvals,
       (SELECT count(*) FROM tickets WHERE status = 'needs_human')::int AS needs_human,
       (SELECT count(*) FROM runs WHERE status = 'dead')::int AS dead,
       (SELECT count(*) FROM runs WHERE status = 'paused')::int AS paused,
       (SELECT count(*) FROM tickets WHERE status IN ('resolved','denied'))::int AS done`,
  );
  return rows[0] as { active: number; approvals: number; needs_human: number; dead: number; paused: number; done: number };
}

export interface RunEvent {
  id: number;
  at: string;
  kind: string;
  step: string | null;
  worker: string | null;
  attempt: number | null;
  durationMs: number | null;
  data: Record<string, unknown>;
}

export async function ticketDetail(db: Queryable, ticketId: string) {
  const ticket = (await db.query("SELECT * FROM tickets WHERE id = $1", [ticketId])).rows[0];
  if (!ticket) return null;
  const run = (await db.query("SELECT *, cost_usd::float AS cost, budget_usd::float AS budget FROM runs WHERE ticket_id = $1 ORDER BY created_at DESC LIMIT 1", [ticketId])).rows[0] ?? null;
  const events: RunEvent[] = run
    ? (await db.query("SELECT id, at, kind, step, worker, attempt, duration_ms, data FROM run_events WHERE run_id = $1 ORDER BY id", [run.id])).rows.map((e) => ({
        id: Number(e.id),
        at: iso(e.at)!,
        kind: e.kind,
        step: e.step,
        worker: e.worker,
        attempt: e.attempt,
        durationMs: e.duration_ms,
        data: e.data,
      }))
    : [];
  const approval = run ? ((await db.query("SELECT * FROM approvals WHERE run_id = $1", [run.id])).rows[0] ?? null) : null;
  const order = ticket.order_id ? ((await db.query("SELECT * FROM orders WHERE id = $1", [ticket.order_id])).rows[0] ?? null) : null;
  // This ticket's refunds are the ones made under its key; other tickets may have refunded the same order.
  const refunds = (await db.query("SELECT * FROM payment_ledger WHERE idempotency_key = $1 ORDER BY created_at", [`refund:${ticketId}`])).rows;
  const otherRefundedCents = ticket.order_id
    ? (await db.query("SELECT COALESCE(sum(amount_cents), 0)::int AS c FROM payment_ledger WHERE order_id = $1 AND status = 'succeeded' AND idempotency_key IS DISTINCT FROM $2", [ticket.order_id, `refund:${ticketId}`])).rows[0].c
    : 0;
  const emails = (await db.query("SELECT * FROM email_outbox WHERE ticket_id = $1 ORDER BY created_at", [ticketId])).rows;
  const checkpoint = run
    ? ((await db.query("SELECT checkpoint_id, metadata FROM checkpoints WHERE thread_id = $1 AND checkpoint_ns = '' ORDER BY checkpoint_id DESC LIMIT 1", [run.thread_id])).rows[0] ?? null)
    : null;
  const checkpointCount = run ? (await db.query("SELECT count(*)::int AS n FROM checkpoints WHERE thread_id = $1", [run.thread_id])).rows[0].n : 0;
  return {
    ticket: {
      id: ticket.id,
      externalId: ticket.external_id,
      source: ticket.source,
      subject: ticket.subject,
      body: ticket.body,
      customerName: ticket.customer_name,
      customerEmail: ticket.customer_email,
      orderId: ticket.order_id,
      status: ticket.status,
      resolution: ticket.resolution,
      createdAt: iso(ticket.created_at)!,
    },
    run: run
      ? {
          id: run.id,
          threadId: run.thread_id,
          status: run.status,
          attempts: run.attempts,
          maxAttempts: run.max_attempts,
          leaseOwner: run.lease_owner,
          leaseExpiresAt: iso(run.lease_expires_at),
          heartbeatAt: iso(run.heartbeat_at),
          availableAt: iso(run.available_at),
          lastError: run.last_error,
          chaos: run.chaos?.fault ?? null,
          costUsd: run.cost,
          budgetUsd: run.budget,
          modelCalls: run.model_calls,
          budgetCalls: run.budget_calls,
          tokens: run.input_tokens + run.output_tokens,
          outcome: run.outcome,
          createdAt: iso(run.created_at)!,
          finishedAt: iso(run.finished_at),
        }
      : null,
    events,
    approval: approval
      ? { id: approval.id, status: approval.status, amountCents: approval.amount_cents, reason: approval.reason, requestedAt: iso(approval.requested_at)!, decidedBy: approval.decided_by, decidedAt: iso(approval.decided_at), note: approval.note }
      : null,
    order: order ? { id: order.id, totalCents: order.total_cents, items: order.items as { name: string; qty: number; priceCents: number }[], deliveredAt: iso(order.delivered_at), placedAt: iso(order.placed_at) } : null,
    refunds: refunds.map(ledgerRow),
    otherRefundedCents: otherRefundedCents as number,
    heartbeatMs: queueConfig().heartbeatMs,
    emails: emails.map(emailRow),
    checkpoint: checkpoint ? { id: checkpoint.checkpoint_id as string, step: (checkpoint.metadata?.step as number) ?? null, source: (checkpoint.metadata?.source as string) ?? null, count: checkpointCount as number } : null,
    now: new Date().toISOString(),
  };
}
export type TicketDetail = NonNullable<Awaited<ReturnType<typeof ticketDetail>>>;

function ledgerRow(r: Record<string, unknown>) {
  return {
    id: r.id as string,
    key: r.idempotency_key as string | null,
    orderId: r.order_id as string,
    amountCents: r.amount_cents as number,
    status: r.status as string,
    replays: r.replays as number,
    createdAt: iso(r.created_at as Date)!,
  };
}

function emailRow(r: Record<string, unknown>) {
  return {
    id: r.id as string,
    key: r.idempotency_key as string | null,
    ticketId: r.ticket_id as string,
    to: r.to_address as string,
    subject: r.subject as string,
    body: r.body as string,
    status: r.status as string,
    replays: r.replays as number,
    createdAt: iso(r.created_at as Date)!,
  };
}

export async function approvalsQueue(db: Queryable) {
  const { rows } = await db.query(
    `SELECT a.*, t.subject, t.customer_name, t.customer_email, t.order_id, t.body
       FROM approvals a JOIN tickets t ON t.id = a.ticket_id
      ORDER BY (a.status = 'pending') DESC, a.requested_at DESC LIMIT 100`,
  );
  return rows.map((a) => ({
    id: a.id,
    runId: a.run_id,
    ticketId: a.ticket_id,
    status: a.status as string,
    amountCents: a.amount_cents as number,
    reason: a.reason as string,
    requestedAt: iso(a.requested_at)!,
    decidedBy: a.decided_by as string | null,
    decidedAt: iso(a.decided_at),
    note: a.note as string | null,
    subject: a.subject as string,
    body: a.body as string,
    customerName: a.customer_name as string,
    customerEmail: a.customer_email as string,
    orderId: a.order_id as string | null,
  }));
}

export async function deadLetters(db: Queryable) {
  const { rows } = await db.query(
    `SELECT r.id, r.ticket_id, r.attempts, r.max_attempts, r.last_error, r.finished_at, r.chaos, t.subject, t.customer_name
       FROM runs r JOIN tickets t ON t.id = r.ticket_id WHERE r.status = 'dead' ORDER BY r.finished_at DESC NULLS LAST LIMIT 100`,
  );
  return rows.map((r) => ({
    runId: r.id as string,
    ticketId: r.ticket_id as string,
    attempts: r.attempts as number,
    maxAttempts: r.max_attempts as number,
    lastError: r.last_error as string | null,
    finishedAt: iso(r.finished_at),
    chaos: (r.chaos?.fault as string) ?? null,
    subject: r.subject as string,
    customerName: r.customer_name as string,
  }));
}

export async function ledger(db: Queryable) {
  const refunds = (await db.query("SELECT * FROM payment_ledger ORDER BY created_at DESC LIMIT 200")).rows.map(ledgerRow);
  const emails = (await db.query("SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 200")).rows.map(emailRow);
  const ticketByOrder = new Map<string, { id: string; source: string }[]>();
  for (const t of (await db.query("SELECT id, order_id, source FROM tickets WHERE order_id IS NOT NULL")).rows) {
    ticketByOrder.set(t.order_id, [...(ticketByOrder.get(t.order_id) ?? []), { id: t.id, source: t.source }]);
  }
  return { refunds, emails, ticketByOrder: Object.fromEntries(ticketByOrder) };
}

export async function budgets(db: Queryable) {
  const days = (await db.query("SELECT day, usd::float AS usd, calls FROM spend_daily ORDER BY day DESC LIMIT 14")).rows.map((d) => ({ day: new Date(d.day).toISOString().slice(0, 10), usd: d.usd as number, calls: d.calls as number }));
  const today = (await db.query("SELECT COALESCE((SELECT usd::float FROM spend_daily WHERE day = (now() AT TIME ZONE 'utc')::date), 0) AS usd")).rows[0].usd as number;
  const runs = (
    await db.query(
      `SELECT r.id, r.ticket_id, r.status, r.cost_usd::float AS cost, r.budget_usd::float AS budget, r.model_calls, r.budget_calls, r.input_tokens + r.output_tokens AS tokens, t.subject
         FROM runs r JOIN tickets t ON t.id = r.ticket_id WHERE r.model_calls > 0 ORDER BY r.created_at DESC LIMIT 25`,
    )
  ).rows.map((r) => ({ runId: r.id, ticketId: r.ticket_id, status: r.status, costUsd: r.cost, budgetUsd: r.budget, modelCalls: r.model_calls, budgetCalls: r.budget_calls, tokens: r.tokens, subject: r.subject }));
  const workers = (await db.query("SELECT id, pid, host, status, running, started_at, heartbeat_at, extract(epoch FROM now() - heartbeat_at)::float AS age_s FROM workers ORDER BY started_at DESC LIMIT 20")).rows.map((w) => ({
    id: w.id as string,
    pid: w.pid as number,
    status: w.status as string,
    running: w.running as number,
    startedAt: iso(w.started_at)!,
    ageS: w.age_s as number,
  }));
  return { days, today, runs, workers, limits: budgetConfig(), queue: queueConfig(), killSwitch: await killSwitch(db) };
}

export async function auditLog(db: Queryable, limit = 200) {
  const { rows } = await db.query("SELECT * FROM audit_log ORDER BY id DESC LIMIT $1", [limit]);
  return rows.map((a) => ({ id: Number(a.id), at: iso(a.at)!, actor: a.actor as string, action: a.action as string, target: a.target as string | null, data: a.data as Record<string, unknown> }));
}
