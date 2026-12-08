// The deterministic scripted model: offline, $0, reproducible. It reads the DATA block with simple
// rules and answers like a model would. Token counts are illustrative (about four characters per
// token), so dollar figures from scripted runs are illustrative too.
import { CallError } from "../retry.ts";
import { readDataBlock } from "./prompts.ts";
import type { GenerateFn, GenerateRequest } from "./types.ts";

export interface ScriptedFaults {
  /** Return true to answer this call with HTTP 429. */
  rateLimited?: () => boolean;
  /** Malformed output on every call, with a large (illustrative) context. */
  runaway?: boolean;
}

const tokens = (text: string) => Math.ceil(text.length / 4);

export function scriptedGenerate(options: { latencyMs?: number; faults?: ScriptedFaults } = {}): GenerateFn {
  return async (request, signal) => {
    if (options.latencyMs) await abortableSleep(options.latencyMs, signal);
    if (options.faults?.rateLimited?.()) throw new CallError("429 RESOURCE_EXHAUSTED: rate limit exceeded (scripted)", "rate_limit", 429);
    if (options.faults?.runaway) return { text: '{"intent": "refund", "orderId": ', inputTokens: 60_000, outputTokens: 12 };
    const text = JSON.stringify(answer(request));
    return { text, inputTokens: tokens(request.system + request.prompt), outputTokens: tokens(text) };
  };
}

function answer(request: GenerateRequest): unknown {
  if (request.task === "triage") {
    const data = readDataBlock<{ subject: string; body: string; orderId?: string | null }>(request.prompt);
    return triage(`${data.subject}\n${data.body}`, data.orderId ?? null);
  }
  const data = readDataBlock<{ customerName: string; outcome: string; reason: string }>(request.prompt);
  const first = data.customerName.split(/\s+/)[0];
  if (data.outcome === "refunded")
    return {
      subject: "Your refund is on its way",
      body: `Hi ${first},\n\nThanks for letting us know, and sorry about the trouble with your order. We have issued a refund to your original payment method; it usually appears within 5 to 10 business days.\n\nThe support team`,
    };
  return {
    subject: "About your refund request",
    body: `Hi ${first},\n\nThank you for getting in touch. We have looked at your request and cannot issue a refund this time: ${data.reason}\n\nIf anything about your order is not right, just reply to this email.\n\nThe support team`,
  };
}

export function triage(text: string, givenOrderId: string | null) {
  const lower = text.toLowerCase();
  const orderId = givenOrderId ?? /\bORD-\d{4,8}\b/i.exec(text)?.[0]?.toUpperCase() ?? null;
  const dollars = /\$\s?(\d{1,6}(?:\.\d{2})?)/.exec(text);
  const refund = /\b(refund|money back|reimburse|charge back)\b/.test(lower);
  const reason = /\b(damaged|broken|cracked|torn|defective)\b/.test(lower)
    ? "damaged"
    : /\b(never arrived|not arrived|didn'?t arrive|not delivered|never received|lost in transit)\b/.test(lower)
      ? "not_delivered"
      : /\b(wrong (item|size|colou?r)|not what i ordered)\b/.test(lower)
        ? "wrong_item"
        : /\b(changed my mind|no longer need|don'?t want)\b/.test(lower)
          ? "changed_mind"
          : "other";
  return {
    intent: refund ? "refund" : "other",
    orderId,
    amountCents: dollars ? Math.round(Number(dollars[1]) * 100) : null,
    reason,
    summary: `Customer ${refund ? "asks for a refund" : "writes in"}${orderId ? ` on ${orderId}` : ""} (${reason.replace("_", " ")}).`,
  };
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });
}
