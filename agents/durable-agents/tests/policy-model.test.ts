// Refund rules, the scripted model, the Gemini adapter (with a fake client) and the model client's
// budget, retry and validation behaviour.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import type { OrderView } from "../lib/adapters/commerce.ts";
import { BudgetExceededError, ModelOutputError } from "../lib/errors.ts";
import { ModelClient, stripFence } from "../lib/model/client.ts";
import { geminiFromEnv, geminiGenerate, type GenAiLike } from "../lib/model/gemini.ts";
import { dataBlock } from "../lib/model/prompts.ts";
import { TriageSchema, type Triage } from "../lib/model/schemas.ts";
import { scriptedGenerate, triage } from "../lib/model/scripted.ts";
import type { GenerateFn } from "../lib/model/types.ts";
import { decide, loadPolicy } from "../lib/policy.ts";
import { CallError, TimeoutError } from "../lib/retry.ts";
import type { RunBudget } from "../lib/budget.ts";

const policy = loadPolicy();
const DAY = 86_400_000;
const now = new Date("2026-11-16T12:00:00Z");

function order(over: Partial<OrderView> = {}): OrderView {
  return {
    id: "ORD-1",
    customerEmail: "a@example.com",
    customerName: "A",
    totalCents: 24000,
    currency: "USD",
    paymentRef: "pi_1",
    placedAt: new Date(now.getTime() - 9 * DAY).toISOString(),
    deliveredAt: new Date(now.getTime() - 5 * DAY).toISOString(),
    refundedCents: 0,
    items: [],
    ...over,
  };
}
const t = (over: Partial<Triage> = {}): Triage => ({ intent: "refund", orderId: "ORD-1", amountCents: 12000, reason: "damaged", summary: "", ...over });

test("policy: partial refund within the window is approved for the amount asked", () => {
  assert.deepEqual(decide(policy, { ticketEmail: "a@example.com", triage: t(), order: order(), now }), { kind: "refund", amountCents: 12000, reason: "Eligible: damaged, within the refund window." });
});

test("policy: over the threshold needs approval; never more than what is left on the order", () => {
  assert.equal(decide(policy, { ticketEmail: "a@example.com", triage: t({ amountCents: null }), order: order(), now }).kind, "needs_approval");
  const capped = decide(policy, { ticketEmail: "a@example.com", triage: t({ amountCents: 99_999 }), order: order({ refundedCents: 20000 }), now });
  assert.equal(capped.kind, "refund");
  assert.equal("amountCents" in capped && capped.amountCents, 4000);
});

test("policy: denials and hand-offs", () => {
  const base = { ticketEmail: "a@example.com", now };
  assert.equal(decide(policy, { ...base, triage: t(), order: order({ refundedCents: 24000 }) }).kind, "deny");
  assert.equal(decide(policy, { ...base, triage: t(), order: order({ deliveredAt: new Date(now.getTime() - 40 * DAY).toISOString() }) }).kind, "deny");
  assert.equal(decide(policy, { ...base, triage: t({ reason: "changed_mind" }), order: order({ deliveredAt: new Date(now.getTime() - 20 * DAY).toISOString() }) }).kind, "deny");
  assert.equal(decide(policy, { ...base, triage: t({ reason: "other" }), order: order() }).kind, "human");
  assert.equal(decide(policy, { ...base, triage: t({ intent: "other" }), order: order() }).kind, "human");
  assert.equal(decide(policy, { ...base, triage: t(), order: null }).kind, "human");
  // Someone asking for a refund on another customer's order.
  assert.equal(decide(policy, { ...base, ticketEmail: "mallory@example.com", triage: t(), order: order() }).kind, "human");
});

test("scripted model: reads order id, amount and reason from the ticket text", () => {
  assert.deepEqual(triage("My order ORD-1042 arrived and the jacket is torn. Refund $120 please.", null), {
    intent: "refund",
    orderId: "ORD-1042",
    amountCents: 12000,
    reason: "damaged",
    summary: "Customer asks for a refund on ORD-1042 (damaged).",
  });
  assert.equal(triage("my torch never arrived, please refund me", "ORD-9").reason, "not_delivered");
  assert.equal(triage("Do the bottles come in green?", null).intent, "other");
});

test("scripted model: deterministic, valid JSON, illustrative token counts", async () => {
  const gen = scriptedGenerate();
  const req = { task: "triage" as const, model: "scripted", system: "s", prompt: dataBlock({ subject: "Broken", body: "ORD-1042 arrived broken, refund please" }), schema: {} };
  const a = await gen(req, new AbortController().signal);
  const b = await gen(req, new AbortController().signal);
  assert.deepEqual(a, b);
  assert.ok(TriageSchema.parse(JSON.parse(a.text)));
  assert.ok(a.inputTokens > 0 && a.outputTokens > 0);
});

/** A budget that lives in memory, with the same interface the worker uses. */
function fakeBudget(limitUsd: number) {
  const state = { usd: 0, calls: 0 };
  const budget = {
    check: async () => {
      if (state.usd >= limitUsd) throw new BudgetExceededError(`run budget reached: $${state.usd}`);
    },
    record: async (_model: string, i: number, o: number) => {
      const usd = (i * 0.3 + o * 2.5) / 1e6;
      state.usd += usd;
      state.calls++;
      return usd;
    },
  } as unknown as RunBudget;
  return { budget, state };
}

const Schema = z.object({ ok: z.boolean() });

test("model client: retries a 429, then validates the reply", async () => {
  process.env.CALL_BACKOFF_MS = "1";
  let calls = 0;
  const gen: GenerateFn = async () => {
    if (++calls < 3) throw new CallError("429", "rate_limit", 429);
    return { text: '```json\n{"ok": true}\n```', inputTokens: 100, outputTokens: 10 };
  };
  const { budget, state } = fakeBudget(1);
  assert.deepEqual(await new ModelClient(gen, budget).json("triage", "s", "p", Schema), { ok: true });
  assert.equal(calls, 3);
  assert.equal(state.calls, 1, "only the billed call is recorded");
});

test("model client: a timed-out call is not retried", async () => {
  process.env.MODEL_TIMEOUT_MS = "30";
  let calls = 0;
  const gen: GenerateFn = (_req, signal) => (calls++, new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))));
  await assert.rejects(new ModelClient(gen, fakeBudget(1).budget).json("triage", "s", "p", Schema), TimeoutError);
  assert.equal(calls, 1);
  delete process.env.MODEL_TIMEOUT_MS;
});

test("model client: malformed output is a ModelOutputError; an exhausted budget makes no call", async () => {
  const { budget } = fakeBudget(1);
  await assert.rejects(new ModelClient(async () => ({ text: "{", inputTokens: 1, outputTokens: 1 }), budget).json("triage", "s", "p", Schema), ModelOutputError);
  await assert.rejects(new ModelClient(async () => ({ text: '{"ok": 1}', inputTokens: 1, outputTokens: 1 }), budget).json("triage", "s", "p", Schema), ModelOutputError);
  let called = false;
  const spent = fakeBudget(0);
  await assert.rejects(
    new ModelClient(async () => ((called = true), { text: '{"ok":true}', inputTokens: 1, outputTokens: 1 }), spent.budget).json("triage", "s", "p", Schema),
    BudgetExceededError,
  );
  assert.equal(called, false);
});

test("gemini adapter: sends model, system prompt, JSON schema and abort signal; bills thinking tokens as output", async () => {
  let seen: Parameters<GenAiLike["models"]["generateContent"]>[0] | undefined;
  const fake: GenAiLike = {
    models: {
      generateContent: async (params) => {
        seen = params;
        return { text: '{"ok":true}', usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, thoughtsTokenCount: 50 } };
      },
    },
  };
  const signal = new AbortController().signal;
  const r = await geminiGenerate(fake)({ task: "triage", model: "gemini-3.5-flash-lite", system: "sys", prompt: "p", schema: { type: "object" } }, signal);
  assert.deepEqual(r, { text: '{"ok":true}', inputTokens: 120, outputTokens: 80 });
  assert.equal(seen?.model, "gemini-3.5-flash-lite");
  assert.equal(seen?.config.systemInstruction, "sys");
  assert.equal(seen?.config.responseMimeType, "application/json");
  assert.deepEqual(seen?.config.responseJsonSchema, { type: "object" });
  assert.equal(seen?.config.abortSignal, signal);
});

test("gemini adapter: refuses to start without a key", async () => {
  const saved = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  await assert.rejects(geminiFromEnv(), /GEMINI_API_KEY/);
  if (saved !== undefined) process.env.GEMINI_API_KEY = saved;
});

test("stripFence", () => {
  assert.equal(stripFence('```json\n{"a":1}\n```'), '{"a":1}');
  assert.equal(stripFence(' {"a":1} '), '{"a":1}');
});
