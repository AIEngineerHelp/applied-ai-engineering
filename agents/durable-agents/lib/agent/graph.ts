// The refund agent as a LangGraph state graph. Each node is one step; LangGraph checkpoints the
// state after every step (durability "sync"), so a run that dies resumes after its last finished
// step. The step that was in flight runs again, which is why every side effect below carries an
// idempotency key derived from the ticket, not from the attempt.
//
//   triage -> lookup_order -> check_policy -+-> issue_refund -> draft_email -> send_email -> close_ticket
//                                           +-> approval (interrupt) -+-> issue_refund
//   issue_refund re-checks the order's refundable balance under a lock; if another refund used it
//   up, it hands the ticket to a person (close_ticket) instead of refunding.
//                                           |                        +-> draft_email (rejected)
//                                           +-> draft_email (denied)
//                                           +-> close_ticket (needs a person)
import { Annotation, END, START, StateGraph, interrupt } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import type { OrderView, TicketFinalStatus } from "../adapters/commerce.ts";
import { closeTicket, lookupOrder } from "../adapters/commerce.ts";
import type { EmailProvider, EmailResult } from "../adapters/email.ts";
import type { PaymentsProvider, RefundResult } from "../adapters/payments.ts";
import { callConfig } from "../config.ts";
import { inTransaction, type Db, type Queryable } from "../db/pool.ts";
import { ModelOutputError } from "../errors.ts";
import { audit, recordEvent } from "../events.ts";
import type { ModelClient } from "../model/client.ts";
import { EMAIL_SYSTEM, TRIAGE_SYSTEM, dataBlock } from "../model/prompts.ts";
import { EmailDraftSchema, TriageSchema, type EmailDraft, type Triage } from "../model/schemas.ts";
import { decide, money, type Policy, type PolicyDecision } from "../policy.ts";
import { callWithPolicy } from "../retry.ts";

export interface TicketInfo {
  id: string;
  customerEmail: string;
  customerName: string;
  subject: string;
  body: string;
  orderId: string | null;
}

export interface ApprovalRequest {
  amountCents: number;
  reason: string;
  orderId: string;
}

export interface ApprovalDecision {
  approved: boolean;
  by: string;
  note: string | null;
}

/** Everything a node needs that must not be stored in a checkpoint. */
export interface RunContext {
  db: Db;
  runId: string;
  ticket: TicketInfo;
  worker: string;
  attempt: number;
  payments: PaymentsProvider;
  email: EmailProvider;
  model: ModelClient;
  policy: Policy;
  signal: AbortSignal;
  now: () => Date;
  /** Throws KillSwitchEngagedError when an operator has paused side effects. */
  assertSideEffectsAllowed: () => Promise<void>;
  /** Chaos hook (testing only): may kill this process at a named point. */
  chaosPoint: (point: "start" | "after-refund") => Promise<void>;
}

import type { Step } from "./steps.ts";
export { STEPS, type Step } from "./steps.ts";

/** Malformed model replies are re-asked at most this many times in total. */
export const MAX_TRIAGE_ASKS = 5;

export const AgentState = Annotation.Root({
  ticketId: Annotation<string>,
  classification: Annotation<Triage | undefined>,
  order: Annotation<OrderView | null | undefined>,
  decision: Annotation<PolicyDecision | undefined>,
  decisionByOperator: Annotation<ApprovalDecision | undefined>,
  refund: Annotation<RefundResult | undefined>,
  draft: Annotation<(EmailDraft & { outcome: "refunded" | "denied" }) | undefined>,
  email: Annotation<EmailResult | undefined>,
  closed: Annotation<{ status: TicketFinalStatus; resolution: string } | undefined>,
});
export type AgentStateType = typeof AgentState.State;

/**
 * Locks the order row for the rest of the transaction and returns its total and what other
 * refunds (any idempotency key but `ownKey`, finished or in flight) have already taken from it.
 */
export async function lockOrderBalance(tx: Queryable, orderId: string, ownKey: string): Promise<{ totalCents: number; refundedByOthers: number } | null> {
  const { rows } = await tx.query("SELECT total_cents FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
  if (!rows[0]) return null;
  const sum = await tx.query(
    "SELECT COALESCE(sum(amount_cents), 0)::int AS n FROM payment_ledger WHERE order_id = $1 AND idempotency_key IS DISTINCT FROM $2",
    [orderId, ownKey],
  );
  return { totalCents: rows[0].total_cents, refundedByOthers: sum.rows[0].n };
}

export function refundKey(ticketId: string) {
  return `refund:${ticketId}`;
}
export function emailKey(ticketId: string, outcome: string) {
  return `email:${ticketId}:${outcome}`;
}

export function buildGraph(ctx: RunContext, checkpointer: BaseCheckpointSaver) {
  const step =
    (name: Step, fn: (state: AgentStateType) => Promise<Partial<AgentStateType>>) =>
    async (state: AgentStateType): Promise<Partial<AgentStateType>> => {
      const started = performance.now();
      await recordEvent(ctx.db, ctx.runId, "step_started", { step: name, worker: ctx.worker, attempt: ctx.attempt });
      const update = await fn(state);
      await recordEvent(ctx.db, ctx.runId, "step_finished", { step: name, worker: ctx.worker, attempt: ctx.attempt, durationMs: Math.round(performance.now() - started), data: summarise(update) });
      return update;
    };

  const call = <T>(stepName: Step, name: string, idempotent: boolean, timeoutMs: number, fn: (signal: AbortSignal) => Promise<T>) => {
    const c = callConfig();
    return callWithPolicy(name, fn, {
      timeoutMs,
      idempotent,
      maxAttempts: c.maxAttempts,
      baseBackoffMs: c.baseBackoffMs,
      maxBackoffMs: c.maxBackoffMs,
      signal: ctx.signal,
      onAttempt: (e) =>
        recordEvent(ctx.db, ctx.runId, "call_attempt", {
          step: stepName,
          worker: ctx.worker,
          attempt: ctx.attempt,
          durationMs: e.durationMs,
          data: { call: name, try: e.attempt, ok: e.ok, error: e.error, kind: e.kind, willRetry: e.willRetry, waitMs: e.waitMs },
        }),
    });
  };
  const timeouts = callConfig().timeouts;

  const triage = step("triage", async () => {
    await ctx.chaosPoint("start");
    const prompt = dataBlock({ subject: ctx.ticket.subject, body: ctx.ticket.body, orderId: ctx.ticket.orderId });
    for (let ask = 1; ; ask++) {
      try {
        const t = await ctx.model.json("triage", TRIAGE_SYSTEM, prompt, TriageSchema);
        // An order id given at intake wins over one the model read from the text.
        return { classification: { ...t, orderId: ctx.ticket.orderId ?? t.orderId } };
      } catch (error) {
        if (!(error instanceof ModelOutputError) || ask >= MAX_TRIAGE_ASKS) throw error;
        await recordEvent(ctx.db, ctx.runId, "call_attempt", { step: "triage", worker: ctx.worker, attempt: ctx.attempt, data: { call: "model:triage", ok: false, error: error.message, kind: "invalid_output", willRetry: true } });
      }
    }
  });

  const lookup = step("lookup_order", async (state) => {
    const orderId = state.classification?.orderId;
    if (!orderId) return { order: null };
    return { order: await call("lookup_order", "orders.lookup", true, timeouts.orders, () => lookupOrder(ctx.db, orderId)) };
  });

  const checkPolicy = step("check_policy", async (state) => ({
    decision: decide(ctx.policy, { ticketEmail: ctx.ticket.customerEmail, triage: state.classification!, order: state.order ?? null, now: ctx.now() }),
  }));

  // #region approval-interrupt
  // Nothing with an effect may run before interrupt(): on resume LangGraph re-runs this node from the top.
  const approval = step("approval", async (state) => {
    const d = state.decision!;
    if (d.kind !== "needs_approval") return {};
    const decision = interrupt<ApprovalRequest, ApprovalDecision>({ amountCents: d.amountCents, reason: d.reason, orderId: state.order!.id });
    return { decisionByOperator: decision };
  });
  // #endregion

  // #region idempotent-refund
  const issueRefund = step("issue_refund", async (state) => {
    const d = state.decision!;
    if (d.kind !== "refund" && d.kind !== "needs_approval") throw new Error(`issue_refund reached with decision ${d.kind}`);
    if (d.kind === "needs_approval" && !state.decisionByOperator?.approved) throw new Error("issue_refund reached without an approval");
    await ctx.assertSideEffectsAllowed();
    const order = state.order!;
    // The idempotency key stops this ticket refunding twice. It does not stop two tickets for the
    // same order (a customer who complains twice), or a refund that lands while this one waited
    // hours for approval. So the order's refundable balance is re-checked at refund time, under a
    // row lock on the order: concurrent refunds for one order run one at a time, and each sees what
    // the others already refunded. This ticket's own ledger row is excluded, so a retry after a
    // crash still replays its original refund instead of being refused.
    const outcome = await inTransaction(ctx.db, async (tx): Promise<{ blocked: string } | { refund: RefundResult }> => {
      const fresh = await lockOrderBalance(tx, order.id, refundKey(ctx.ticket.id));
      if (!fresh) return { blocked: "The order no longer exists." };
      const recheck = decide(ctx.policy, { ticketEmail: ctx.ticket.customerEmail, triage: state.classification!, order: { ...order, refundedCents: fresh.refundedByOthers }, now: ctx.now() });
      const remaining = fresh.totalCents - fresh.refundedByOthers;
      if (recheck.kind === "deny" || recheck.kind === "human") return { blocked: `Refund not issued: ${recheck.reason}` };
      if (d.amountCents > remaining) return { blocked: `Refund not issued: ${money(d.amountCents)} was approved, but only ${money(remaining)} of the order is still refundable (another refund landed first).` };
      const refund = await call("issue_refund", `payments.refund (${ctx.payments.name})`, true, timeouts.payments, (signal) =>
        ctx.payments.refund({ orderId: order.id, paymentRef: order.paymentRef, amountCents: d.amountCents, idempotencyKey: refundKey(ctx.ticket.id) }, signal),
      );
      return { refund };
    });
    if ("blocked" in outcome) {
      await audit(ctx.db, `worker:${ctx.worker}`, "refund_blocked", ctx.ticket.id, { reason: outcome.blocked, run: ctx.runId });
      return { decision: { kind: "human", reason: outcome.blocked } };
    }
    const refund = outcome.refund;
    await ctx.chaosPoint("after-refund");
    await audit(ctx.db, `worker:${ctx.worker}`, refund.replayed ? "refund_replayed" : "refund_issued", ctx.ticket.id, { refundId: refund.refundId, amountCents: refund.amountCents, run: ctx.runId });
    return { refund };
  });
  // #endregion

  // The draft is its own checkpointed step, so a retried send sends exactly the same message
  // (a provider rejects a reused idempotency key with a different body).
  const draftEmail = step("draft_email", async (state) => {
    const outcome = state.refund ? "refunded" : "denied";
    const reason = state.decisionByOperator && !state.decisionByOperator.approved ? `an operator reviewed it${state.decisionByOperator.note ? `: ${state.decisionByOperator.note}` : "."}` : (state.decision?.reason ?? "");
    const draft = await ctx.model.json("email", EMAIL_SYSTEM, dataBlock({ customerName: ctx.ticket.customerName, outcome, reason, ticketSubject: ctx.ticket.subject }), EmailDraftSchema);
    // Model text never carries links or amounts to a customer; the facts are added by code.
    const body = /https?:\/\/|www\.|\$\s?\d/i.test(draft.body) ? `Hi ${ctx.ticket.customerName.split(/\s+/)[0]},\n\nWe have finished looking at your request.` : draft.body;
    const facts =
      outcome === "refunded"
        ? `\n\nRefund: ${money(state.refund!.amountCents)} to your original payment method (reference ${state.refund!.refundId}).`
        : "";
    return { draft: { subject: draft.subject, body: `${body}${facts}\n\nTicket ${ctx.ticket.id}`, outcome } };
  });

  const sendEmail = step("send_email", async (state) => {
    const draft = state.draft!;
    await ctx.assertSideEffectsAllowed();
    const email = await call("send_email", `email.send (${ctx.email.name})`, true, timeouts.email, (signal) =>
      ctx.email.send({ ticketId: ctx.ticket.id, to: ctx.ticket.customerEmail, subject: draft.subject, body: draft.body, idempotencyKey: emailKey(ctx.ticket.id, draft.outcome) }, signal),
    );
    await audit(ctx.db, `worker:${ctx.worker}`, email.replayed ? "email_replayed" : "email_sent", ctx.ticket.id, { messageId: email.messageId, run: ctx.runId });
    return { email };
  });

  const close = step("close_ticket", async (state) => {
    await ctx.assertSideEffectsAllowed();
    const closed = finalStatus(state);
    await call("close_ticket", "tickets.close", true, timeouts.tickets, () => closeTicket(ctx.db, ctx.ticket.id, closed.status, closed.resolution));
    return { closed };
  });

  return new StateGraph(AgentState)
    .addNode("triage", triage)
    .addNode("lookup_order", lookup)
    .addNode("check_policy", checkPolicy)
    .addNode("approval", approval)
    .addNode("issue_refund", issueRefund)
    .addNode("draft_email", draftEmail)
    .addNode("send_email", sendEmail)
    .addNode("close_ticket", close)
    .addEdge(START, "triage")
    .addEdge("triage", "lookup_order")
    .addEdge("lookup_order", "check_policy")
    .addConditionalEdges("check_policy", routeAfterPolicy, ["issue_refund", "approval", "draft_email", "close_ticket"])
    .addConditionalEdges("approval", (s: AgentStateType) => (s.decisionByOperator?.approved ? "issue_refund" : "draft_email"), ["issue_refund", "draft_email"])
    // A refund refused by the balance re-check goes to a person without emailing the customer.
    .addConditionalEdges("issue_refund", (s: AgentStateType) => (s.refund ? "draft_email" : "close_ticket"), ["draft_email", "close_ticket"])
    .addEdge("draft_email", "send_email")
    .addEdge("send_email", "close_ticket")
    .addEdge("close_ticket", END)
    .compile({ checkpointer });
}

export function routeAfterPolicy(state: AgentStateType): "issue_refund" | "approval" | "draft_email" | "close_ticket" {
  switch (state.decision?.kind) {
    case "refund":
      return "issue_refund";
    case "needs_approval":
      return "approval";
    case "deny":
      return "draft_email";
    default:
      return "close_ticket";
  }
}

export function finalStatus(state: AgentStateType): { status: TicketFinalStatus; resolution: string } {
  if (state.refund) return { status: "resolved", resolution: `Refunded ${money(state.refund.amountCents)} (${state.refund.refundId}).` };
  if (state.decisionByOperator && !state.decisionByOperator.approved) return { status: "denied", resolution: `Refund rejected by ${state.decisionByOperator.by}.` };
  if (state.decision?.kind === "deny") return { status: "denied", resolution: state.decision.reason };
  return { status: "needs_human", resolution: state.decision?.reason ?? "Needs a person." };
}

function summarise(update: Partial<AgentStateType>): Record<string, unknown> {
  if (update.classification) return { intent: update.classification.intent, orderId: update.classification.orderId, reason: update.classification.reason };
  if (update.order !== undefined) return update.order ? { orderId: update.order.id, totalCents: update.order.totalCents, refundedCents: update.order.refundedCents } : { order: "not found" };
  if (update.decision) return { decision: update.decision.kind, reason: update.decision.reason, amountCents: "amountCents" in update.decision ? update.decision.amountCents : undefined };
  if (update.decisionByOperator) return { approved: update.decisionByOperator.approved, by: update.decisionByOperator.by };
  if (update.refund) return { refundId: update.refund.refundId, amountCents: update.refund.amountCents, replayed: update.refund.replayed };
  if (update.draft) return { subject: update.draft.subject, outcome: update.draft.outcome };
  if (update.email) return { messageId: update.email.messageId, replayed: update.email.replayed };
  if (update.closed) return { status: update.closed.status };
  return {};
}
