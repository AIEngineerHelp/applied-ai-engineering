// What the model must return. Validated with zod; the JSON schema is sent to Gemini.
import { z } from "zod";

export const REASONS = ["damaged", "not_delivered", "wrong_item", "changed_mind", "other"] as const;

export const TriageSchema = z.object({
  intent: z.enum(["refund", "other"]),
  orderId: z.string().max(40).nullable(),
  amountCents: z.number().int().positive().nullable(),
  reason: z.enum(REASONS),
  summary: z.string().max(300),
});
export type Triage = z.infer<typeof TriageSchema>;

export const EmailDraftSchema = z.object({
  subject: z.string().min(1).max(150),
  body: z.string().min(1).max(2000),
});
export type EmailDraft = z.infer<typeof EmailDraftSchema>;
