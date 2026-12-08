// Gemini client for live mode: per-call timeout, bounded retries with backoff on rate limits and
// server errors, a per-run budget, and cost from the token counts the API returns. Offline mode
// never constructs this. Tests inject a fake `generate` function.
import { LLM_LIMITS, PRICES } from "./config.ts";
import type { UsageTotals } from "./types.ts";

export interface GenerateRequest {
  model: string;
  system: string;
  prompt: string;
  /** JSON schema for the response; the reply is parsed as JSON when set. */
  schema?: Record<string, unknown>;
}

export interface GenerateResponse {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export type GenerateFn = (req: GenerateRequest, signal: AbortSignal) => Promise<GenerateResponse>;

export class BudgetExceededError extends Error {}

export interface LlmLimits {
  timeoutMs: number;
  maxAttempts: number;
  initialBackoffMs: number;
  maxCallsPerRun: number;
  maxUsdPerRun: number;
}

export function costOf(model: string, inputTokens: number, outputTokens: number): number {
  const price = PRICES[model];
  if (!price) throw new Error(`no price configured for ${model}; add it to PRICES in lib/config.ts`);
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

function retryable(error: unknown): boolean {
  const e = error as { status?: number; name?: string; message?: string };
  // Our own per-call timeout: the request was slow, not failed. In the live run of 2026-11-14 a
  // fix that ran past the timeout ran past it again on every retry, so retrying only multiplies the wait.
  if (e?.name === "AbortError" || e?.name === "TimeoutError") return false;
  if (typeof e?.status === "number") return e.status === 429 || e.status >= 500;
  return /\b(429|500|502|503|504|RESOURCE_EXHAUSTED|UNAVAILABLE|fetch failed)\b/.test(String(e?.message ?? ""));
}

/** Strips a Markdown code fence some models wrap around JSON. */
export function stripFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  return fenced ? fenced[1] : trimmed;
}

export class Llm {
  readonly usage: UsageTotals = { calls: 0, inputTokens: 0, outputTokens: 0, usd: 0 };
  readonly perModel: Record<string, UsageTotals> = {};

  constructor(
    private generate: GenerateFn,
    private limits: LlmLimits = LLM_LIMITS,
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async call(req: GenerateRequest): Promise<{ text: string; json?: unknown; usd: number }> {
    if (this.usage.calls >= this.limits.maxCallsPerRun) throw new BudgetExceededError(`run budget reached: ${this.limits.maxCallsPerRun} model calls`);
    if (this.usage.usd >= this.limits.maxUsdPerRun) throw new BudgetExceededError(`run budget reached: $${this.limits.maxUsdPerRun}`);
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.limits.maxAttempts; attempt++) {
      try {
        const response = await this.generate(req, AbortSignal.timeout(this.limits.timeoutMs));
        const usd = costOf(req.model, response.inputTokens, response.outputTokens);
        this.record(req.model, response.inputTokens, response.outputTokens, usd);
        const json = req.schema ? JSON.parse(stripFence(response.text)) : undefined;
        return { text: response.text, json, usd };
      } catch (error) {
        lastError = error;
        if (error instanceof SyntaxError || !retryable(error) || attempt === this.limits.maxAttempts) break;
        await this.sleep(this.limits.initialBackoffMs * 2 ** (attempt - 1));
      }
    }
    throw lastError;
  }

  private record(model: string, input: number, output: number, usd: number) {
    for (const t of [this.usage, (this.perModel[model] ??= { calls: 0, inputTokens: 0, outputTokens: 0, usd: 0 })]) {
      t.calls += 1;
      t.inputTokens += input;
      t.outputTokens += output;
      t.usd += usd;
    }
  }
}

/** The real Gemini call through @google/genai. Only used with --live and a GEMINI_API_KEY. */
export async function geminiGenerate(): Promise<GenerateFn> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("live mode needs GEMINI_API_KEY (see .env.example)");
  const { GoogleGenAI } = await import("@google/genai");
  const ai = new GoogleGenAI({ apiKey: key });
  return async (req, signal) => {
    const response = await ai.models.generateContent({
      model: req.model,
      contents: req.prompt,
      config: {
        systemInstruction: req.system,
        abortSignal: signal,
        ...(req.schema ? { responseMimeType: "application/json", responseJsonSchema: req.schema } : {}),
      },
    });
    const usage = response.usageMetadata ?? {};
    return {
      text: response.text ?? "",
      inputTokens: usage.promptTokenCount ?? 0,
      // Thinking tokens are billed as output tokens.
      outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
    };
  };
}
