// Turns a run's events into what the console shows: each step's state, the calls made inside it,
// where the run would resume from, and one plain sentence about where things stand.
import type { RunEvent, TicketDetail } from "./console-data.ts";
import { STEPS, type Step } from "./agent/steps.ts";
import { money } from "./policy.ts";

export type StepState = "done" | "running" | "interrupted" | "waiting" | "skipped" | "pending";

export interface StepView {
  step: Step;
  label: string;
  state: StepState;
  runs: number;
  durationMs: number | null;
  detail: string | null;
  calls: { at: string; call: string; ok: boolean; try: number; error?: string; kind?: string; waitMs?: number; willRetry?: boolean; attempt: number | null }[];
  chaos: string | null;
}

export const STEP_LABELS: Record<Step, string> = {
  triage: "Read the ticket",
  lookup_order: "Look up the order",
  check_policy: "Check the refund policy",
  approval: "Operator approval",
  issue_refund: "Issue the refund",
  draft_email: "Draft the reply",
  send_email: "Email the customer",
  close_ticket: "Close the ticket",
};

export function stepViews(detail: Pick<TicketDetail, "events" | "run" | "approval">): StepView[] {
  const { events, run } = detail;
  const finishedRun = run && ["succeeded", "handed_off", "dead", "cancelled"].includes(run.status);
  const lastAttempt = Math.max(0, ...events.map((e) => e.attempt ?? 0));
  return STEPS.map((step) => {
    const mine = events.filter((e) => e.step === step);
    const started = mine.filter((e) => e.kind === "step_started");
    const finished = mine.filter((e) => e.kind === "step_finished");
    const lastStart = started.at(-1);
    const lastFinish = finished.at(-1);
    const doneAfterLastStart = lastFinish && lastStart && lastFinish.id > lastStart.id;
    let state: StepState = "pending";
    if (doneAfterLastStart) state = "done";
    else if (step === "approval" && run?.status === "waiting_approval") state = "waiting";
    else if (lastStart) state = run?.status === "running" && (lastStart.attempt ?? 0) === lastAttempt ? "running" : "interrupted";
    else if (finishedRun) state = "skipped";
    return {
      step,
      label: STEP_LABELS[step],
      state,
      runs: started.length,
      durationMs: doneAfterLastStart ? (lastFinish!.durationMs ?? null) : null,
      detail: lastFinish ? describeFinish(step, lastFinish.data) : null,
      calls: mine
        .filter((e) => e.kind === "call_attempt")
        .map((e) => ({
          at: e.at,
          call: String(e.data.call ?? ""),
          ok: Boolean(e.data.ok),
          try: Number(e.data.try ?? 1),
          error: e.data.error as string | undefined,
          kind: e.data.kind as string | undefined,
          waitMs: e.data.waitMs as number | undefined,
          willRetry: e.data.willRetry as boolean | undefined,
          attempt: e.attempt,
        })),
      chaos: (mine.find((e) => e.kind === "chaos")?.data.fault as string | undefined) ?? null,
    };
  });
}

function describeFinish(step: Step, d: Record<string, unknown>): string | null {
  switch (step) {
    case "triage":
      return d.intent === "refund" ? `Refund request${d.orderId ? ` for ${d.orderId}` : ""}, reason: ${String(d.reason).replace("_", " ")}` : "Not a refund request";
    case "lookup_order":
      return d.orderId ? `${d.orderId}: ${money(Number(d.totalCents))}, already refunded ${money(Number(d.refundedCents))}` : "No order found";
    case "check_policy":
      return `${({ refund: "Refund", needs_approval: "Needs approval", deny: "Deny", human: "Needs a person" } as Record<string, string>)[String(d.decision)] ?? d.decision}${d.amountCents ? ` ${money(Number(d.amountCents))}` : ""}: ${d.reason}`;
    case "approval":
      return d.approved === undefined ? "Not needed" : `${d.approved ? "Approved" : "Rejected"} by ${d.by}`;
    case "issue_refund":
      return `${d.refundId} for ${money(Number(d.amountCents))}${d.replayed ? " (returned from the idempotency key)" : ""}`;
    case "draft_email":
      return `"${d.subject}"`;
    case "send_email":
      return `${d.messageId}${d.replayed ? " (returned from the idempotency key)" : ""}`;
    case "close_ticket":
      return `Ticket ${String(d.status).replace("_", " ")}`;
  }
}

/** Where a resumed run would pick up: after the last step that was checkpointed. */
export function resumePoint(events: RunEvent[]): { after: string | null; inFlight: string | null; checkpointId: string | null } {
  const last = [...events].reverse().find((e) => e.kind === "checkpoint" && e.step);
  // The step started after the last checkpoint, if any, is the one a resumed run repeats.
  const lastStart = [...events].reverse().find((e) => e.kind === "step_started");
  const inFlight = lastStart && (!last || lastStart.id > last.id) ? lastStart.step : null;
  return { after: last?.step ?? null, inFlight, checkpointId: (last?.data.checkpointId as string) ?? null };
}

export interface Headline {
  tone: "accent" | "warn" | "bad" | "neutral";
  text: string;
}

/** One sentence about where the run stands. */
export function headline(d: TicketDetail, now = Date.now()): Headline {
  const run = d.run;
  if (!run) return { tone: "neutral", text: "No run yet." };
  const refunded = d.refunds.filter((r) => r.status === "succeeded");
  const resume = resumePoint(d.events);
  const after = resume.after ? STEP_LABELS[resume.after as Step]?.toLowerCase() : null;
  switch (run.status) {
    case "succeeded":
      return refunded.length
        ? { tone: "accent", text: `Resolved: refunded ${money(refunded.reduce((s, r) => s + r.amountCents, 0))}${refunded.length > 1 ? ` in ${refunded.length} refunds` : " once"} and sent ${d.emails.length} email${d.emails.length === 1 ? "" : "s"}.` }
        : { tone: "accent", text: `Closed without a refund: ${d.ticket.resolution ?? run.outcome}` };
    case "handed_off":
      return { tone: "warn", text: `Handed to a person: ${run.outcome}` };
    case "waiting_approval":
      return { tone: "warn", text: `Waiting for an operator to approve a ${money(d.approval?.amountCents ?? 0)} refund. No money has moved.` };
    case "dead":
      return { tone: "bad", text: `Failed ${run.attempts} attempts and is in the dead-letter queue. An operator can retry it; it will resume${after ? ` after "${after}"` : " from the start"}.` };
    case "paused":
      return { tone: "warn", text: "Paused by the kill switch before a side effect. It resumes when the switch is released." };
    case "running": {
      const expires = run.leaseExpiresAt ? new Date(run.leaseExpiresAt).getTime() : null;
      const beat = run.heartbeatAt ? new Date(run.heartbeatAt).getTime() : null;
      if (expires && expires >= now && beat && now - beat > d.heartbeatMs * 2)
        return { tone: "bad", text: `The worker running this ticket stopped sending heartbeats ${Math.round((now - beat) / 1000)} s ago. When its lease runs out in ${Math.max(1, Math.ceil((expires - now) / 1000))} s, another worker takes over and resumes${after ? ` after "${after}"` : " from the start"}.` };
      if (expires && expires < now) return { tone: "bad", text: `The worker running this ticket stopped responding. Another worker will take it over and resume${after ? ` after "${after}"` : " from the start"}.` };
      return { tone: "neutral", text: `Running on ${run.leaseOwner} (attempt ${run.attempts} of ${run.maxAttempts}).` };
    }
    case "queued": {
      const at = run.availableAt ? new Date(run.availableAt).getTime() : now;
      if (run.attempts > 0 && at > now) return { tone: "warn", text: `Attempt ${run.attempts} failed (${shorten(run.lastError)}). Retrying in ${Math.ceil((at - now) / 1000)} s, from ${after ? `after "${after}"` : "the start"}.` };
      return { tone: "neutral", text: run.attempts > 0 ? `Queued to resume${after ? ` after "${after}"` : ""}.` : "Queued for the next free worker." };
    }
    default:
      return { tone: "neutral", text: run.status };
  }
}

/** Compares the providers' ledgers with what the agent recorded. */
export function truthCheck(d: TicketDetail): { tone: "accent" | "bad" | "neutral"; text: string } {
  const refunds = d.refunds.filter((r) => r.status === "succeeded");
  const other = d.otherRefundedCents ? ` Other tickets refunded ${money(d.otherRefundedCents)} on the same order.` : "";
  const believed = d.events.filter((e) => e.kind === "step_finished" && e.step === "issue_refund").at(-1);
  const believedEmail = d.events.filter((e) => e.kind === "step_finished" && e.step === "send_email").at(-1);
  if (!refunds.length && !d.emails.length) return { tone: "neutral", text: `This ticket has moved no money and sent no email.${other}` };
  const dup = refunds.length > 1 || d.emails.length > 1;
  const parts = [`${refunds.length} refund${refunds.length === 1 ? "" : "s"} (${money(refunds.reduce((s, r) => s + r.amountCents, 0))})`, `${d.emails.length} email${d.emails.length === 1 ? "" : "s"}`];
  const agent = [believed ? `refund ${believed.data.refundId}` : null, believedEmail ? `email ${believedEmail.data.messageId}` : null].filter(Boolean).join(" and ");
  return {
    tone: dup ? "bad" : "accent",
    text: `Providers recorded ${parts.join(" and ")} for this ticket.${agent ? ` The agent recorded ${agent}.` : ""} ${dup ? "That is a duplicate." : "They match."}${other}`,
  };
}

function shorten(text: string | null): string {
  if (!text) return "unknown error";
  return text.length > 90 ? text.slice(0, 87) + "…" : text;
}

export function describeEvent(e: RunEvent): string {
  const d = e.data;
  switch (e.kind) {
    case "claimed":
      return "Claimed from the queue";
    case "taken_over":
      return `Took over from ${d.from} (its lease expired)`;
    case "step_started":
      return `Started: ${STEP_LABELS[e.step as Step] ?? e.step}`;
    case "step_finished":
      return `Finished: ${STEP_LABELS[e.step as Step] ?? e.step}`;
    case "call_attempt":
      return d.ok
        ? `${d.call}: ok${Number(d.try) > 1 ? ` on try ${d.try}` : ""}`
        : `${d.call}: ${d.kind === "invalid_output" ? "malformed reply" : d.kind} (${shorten(d.error as string)})${d.willRetry ? (d.waitMs !== undefined ? `, retrying in ${d.waitMs} ms` : ", asking again") : ", not retried"}`;
    case "checkpoint":
      return e.step ? `Checkpoint saved after ${STEP_LABELS[e.step as Step]?.toLowerCase() ?? e.step}` : `Resuming from checkpoint ${String(d.resumingFrom ?? "").slice(0, 13)} (${d.resume})`;
    case "chaos":
      return `Chaos: ${d.fault}${d.action ? ` (${d.action})` : d.where ? ` at ${d.where}` : ""}`;
    case "interrupted":
      return `Paused for approval of ${money(Number(d.amountCents))}`;
    case "budget_stop":
      return `Budget stop: ${d.reason}`;
    case "kill_switch":
      return "Parked by the kill switch";
    case "attempt_failed":
      return `Attempt failed: ${shorten(d.error as string)}. Retry in ${Math.round(Number(d.retryInMs) / 100) / 10} s`;
    case "deferred":
      return `The provider is still processing an earlier request with this key; checking again in ${Math.round(Number(d.checkAgainInMs) / 1000)} s (${d.deferral} of ${d.of}, does not use an attempt)`;
    case "dead_lettered":
      return `Dead-lettered: ${shorten((d.error ?? d.reason) as string)}`;
    case "succeeded":
      return `Run finished: ${d.resolution ?? "done"}`;
    case "handed_off":
      return `Handed to a person: ${d.reason ?? d.resolution}`;
    case "released":
      return `Handed back to the queue: ${d.reason}`;
    case "lease_lost":
      return "Lost the lease; stopped this attempt";
    default:
      return e.kind;
  }
}
