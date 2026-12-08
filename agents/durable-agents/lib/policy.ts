// Refund rules as configuration (config/refund-policy.json), evaluated by code. The model reads
// the ticket; it never decides whether money moves or how much.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { OrderView } from "./adapters/commerce.ts";
import type { Triage } from "./model/schemas.ts";

const Rule = z.enum(["refund", "refund_within_changed_mind_window", "human"]);

export const PolicySchema = z
  .object({
    currency: z.string().length(3),
    refundWindowDays: z.number().int().positive(),
    changedMindWindowDays: z.number().int().positive(),
    approvalThresholdCents: z.number().int().positive(),
    reasons: z.object({ damaged: Rule, not_delivered: Rule, wrong_item: Rule, changed_mind: Rule, other: Rule }),
  })
  .strict();
export type Policy = z.infer<typeof PolicySchema>;

export function loadPolicy(path?: string): Policy {
  const file = path ?? process.env.REFUND_POLICY_PATH;
  const text = file ? readFileSync(/*turbopackIgnore: true*/ file, "utf8") : readFileSync(join(process.cwd(), "config", "refund-policy.json"), "utf8");
  return PolicySchema.parse(JSON.parse(text));
}

export type PolicyDecision =
  | { kind: "refund"; amountCents: number; reason: string }
  | { kind: "needs_approval"; amountCents: number; reason: string }
  | { kind: "deny"; reason: string }
  | { kind: "human"; reason: string };

const DAY = 86_400_000;

export function decide(policy: Policy, input: { ticketEmail: string; triage: Triage; order: OrderView | null; now: Date }): PolicyDecision {
  const { triage, order, now } = input;
  if (triage.intent !== "refund") return { kind: "human", reason: "The ticket is not a refund request." };
  if (!order) return { kind: "human", reason: "No matching order was found." };
  // Someone asking for a refund on another customer's order goes to a person, whatever the ticket says.
  if (order.customerEmail.toLowerCase() !== input.ticketEmail.toLowerCase()) return { kind: "human", reason: "The ticket's email does not match the order's customer." };
  const remaining = order.totalCents - order.refundedCents;
  if (remaining <= 0) return { kind: "deny", reason: "The order has already been refunded in full." };
  const rule = policy.reasons[triage.reason];
  if (rule === "human") return { kind: "human", reason: `Refund reason "${triage.reason}" needs a person.` };
  const since = (now.getTime() - new Date(order.deliveredAt ?? order.placedAt).getTime()) / DAY;
  if (since > policy.refundWindowDays) return { kind: "deny", reason: `Outside the ${policy.refundWindowDays}-day refund window.` };
  if (rule === "refund_within_changed_mind_window" && since > policy.changedMindWindowDays)
    return { kind: "deny", reason: `Change-of-mind refunds are accepted within ${policy.changedMindWindowDays} days of delivery.` };
  const amountCents = Math.min(triage.amountCents ?? remaining, remaining);
  if (amountCents > policy.approvalThresholdCents)
    return { kind: "needs_approval", amountCents, reason: `Refunds over ${money(policy.approvalThresholdCents)} need an operator's approval.` };
  return { kind: "refund", amountCents, reason: `Eligible: ${triage.reason.replace("_", " ")}, within the refund window.` };
}

export function money(cents: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}
