// Every model call goes through this file: embeddings and JSON generation, each
// with a timeout, bounded retries on rate limits and server errors, token counts
// and cost. Tests swap in a deterministic fake through setModels().

import { createHash } from "node:crypto";
import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import { config, costUsd, EMBED_DIM } from "./config";

export interface Usage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface Models {
  /** Embeds texts already formatted for their role (see formatQuery/formatDocument). */
  embed(texts: string[]): Promise<{ vectors: number[][]; usage: Usage }>;
  /** Returns parsed JSON that matches the schema, plus usage. */
  json<T>(args: { model: string; system: string; prompt: string; schema: object; timeoutMs?: number; thinking?: "minimal" | "low" | "medium" }): Promise<{ value: T; usage: Usage }>;
  embedModel: string;
}

// gemini-embedding-2 takes no task_type field; the task goes in the text itself.
export const formatQuery = (q: string) => `task: question answering | query: ${q}`;
export const formatDocument = (title: string, text: string) => `title: ${title || "none"} | text: ${text}`;

export class ModelError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly status?: number) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retries 429, 5xx and timeouts with exponential backoff and jitter; anything else fails at once. */
export async function withRetry<T>(fn: () => Promise<T>, attempts = 4, baseMs = 800): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      const status = (err as { status?: number }).status;
      const timedOut = (err as Error).name === "AbortError" || /timed? ?out|ETIMEDOUT|ECONNRESET|fetch failed/i.test(String((err as Error).message));
      const retryable = status === 429 || (status !== undefined && status >= 500) || timedOut;
      if (!retryable || i === attempts - 1) break;
      await sleep(baseMs * 2 ** i + Math.random() * 250);
    }
  }
  const status = (last as { status?: number }).status;
  throw new ModelError(`Model call failed: ${(last as Error)?.message ?? last}`, status === 429 || (status ?? 0) >= 500, status);
}

function gemini(): Models {
  const key = config().GEMINI_API_KEY;
  if (!key) throw new ModelError("GEMINI_API_KEY is not set. Add it to .env to embed new text or generate answers.", false);
  const ai = new GoogleGenAI({ apiKey: key });
  const embedModel = config().EMBED_MODEL;
  return {
    embedModel,
    async embed(texts) {
      const vectors: number[][] = [];
      let tokens = 0;
      // Separate Content objects give one embedding each (one Content with many parts would be averaged).
      for (let i = 0; i < texts.length; i += 50) {
        const batch = texts.slice(i, i + 50);
        const res = await withRetry(() =>
          ai.models.embedContent({
            model: embedModel,
            contents: batch.map((t) => ({ role: "user", parts: [{ text: t }] })),
            config: { outputDimensionality: EMBED_DIM, httpOptions: { timeout: 30_000 } },
          }),
        );
        const got = res.embeddings ?? [];
        if (got.length !== batch.length) throw new ModelError(`Expected ${batch.length} embeddings, got ${got.length}`, false);
        for (const e of got) vectors.push(normalize(e.values ?? []));
        // The embeddings endpoint reports no usage; estimate tokens for cost (about 4 characters per token).
        tokens += batch.reduce((n, t) => n + Math.ceil(t.length / 4), 0);
      }
      return { vectors, usage: { model: embedModel, inputTokens: tokens, outputTokens: 0, costUsd: costUsd(embedModel, tokens) } };
    },
    async json({ model, system, prompt, schema, timeoutMs = 45_000, thinking = "low" }) {
      const level = { minimal: ThinkingLevel.MINIMAL, low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM }[thinking];
      const res = await withRetry(
        () =>
          ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              systemInstruction: system,
              responseMimeType: "application/json",
              responseJsonSchema: schema,
              temperature: 0.2,
              thinkingConfig: { thinkingLevel: level },
              httpOptions: { timeout: timeoutMs },
            },
          }),
        3,
      );
      const text = res.text ?? "";
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        throw new ModelError(`Model returned text that is not JSON: ${text.slice(0, 200)}`, false);
      }
      const u = res.usageMetadata ?? {};
      const input = u.promptTokenCount ?? 0;
      // Thinking tokens are billed as output.
      const output = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
      return { value: value as never, usage: { model, inputTokens: input, outputTokens: output, costUsd: costUsd(model, input, output) } };
    },
  };
}

export function normalize(v: number[]): number[] {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
}

/**
 * A deterministic stand-in for tests and offline runs: hashed bag of word stems.
 * Shares vocabulary-level similarity only, so it is useless for meaning, but it
 * exercises every code path without a network call.
 */
export function fakeModels(responder?: (prompt: string, system: string) => unknown): Models {
  return {
    embedModel: "fake-hash",
    async embed(texts) {
      const vectors = texts.map((t) => {
        const v = new Array(EMBED_DIM).fill(0);
        const body = t.replace(/^(task: [^|]+\| query: |title: [^|]*\| text: )/, "");
        for (const w of body.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
          const stem = w.replace(/(ing|ed|es|s)$/, "");
          const h = createHash("md5").update(stem).digest();
          v[h.readUInt16BE(0) % EMBED_DIM] += 1;
          v[h.readUInt16BE(2) % EMBED_DIM] += 0.5;
        }
        return normalize(v.some((x) => x) ? v : v.map((_, i) => (i === 0 ? 1 : 0)));
      });
      return { vectors, usage: { model: "fake-hash", inputTokens: 0, outputTokens: 0, costUsd: 0 } };
    },
    async json({ model, prompt, system }) {
      if (!responder) throw new ModelError("No fake responder configured", false);
      return { value: responder(prompt, system) as never, usage: { model, inputTokens: Math.ceil(prompt.length / 4), outputTokens: 50, costUsd: 0 } };
    },
  };
}

let current: Models | undefined;

/**
 * The model backend. OFFLINE_MODELS=1 swaps in the deterministic fake, for working on
 * the interface without an API key: search still runs, but vectors only capture shared
 * words and every answer is a placeholder. Never use it for results.
 */
export function models(): Models {
  current ??= process.env.OFFLINE_MODELS === "1" ? fakeModels(offlineResponder) : gemini();
  return current;
}

function offlineResponder(prompt: string, system: string): unknown {
  if (system.includes("score passages")) {
    const n = (prompt.match(/^\[\d+\]/gm) ?? []).length;
    return { scores: Array.from({ length: n }, (_, id) => ({ id, score: id < 3 ? 3 - id : 1 })) };
  }
  const has = (k: number) => prompt.includes(`[S${k}]`);
  if (!has(1)) return { answer: "Offline mode: no sources were found for this question.", found: false };
  return { answer: `Offline mode (OFFLINE_MODELS=1): this placeholder stands in for a generated answer. The top sources were [S1]${has(2) ? " and [S2]" : ""}.`, found: true };
}

/** Replaces the model backend (tests, offline scripts). */
export function setModels(m: Models | undefined) {
  current = m;
}

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
