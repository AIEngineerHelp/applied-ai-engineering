// Every setting the app reads from the environment, validated once. Defaults are
// the values the README documents; each can be overridden in .env.

import { z } from "zod";

const num = (fallback: number) => z.coerce.number().min(0).default(fallback);

const schema = z.object({
  GEMINI_API_KEY: z.string().optional(),
  DATABASE_URL: z.string().optional(),
  PGLITE_DIR: z.string().optional(),
  EMBED_MODEL: z.string().default("gemini-embedding-2"),
  ANSWER_MODEL: z.string().default("gemini-3.8-flash"),
  RERANK_MODEL: z.string().default("gemini-3.5-flash-lite"),
  CACHE_SIMILARITY: z.coerce.number().min(0).max(1).default(0.9),
  CACHE_TTL_HOURS: num(168),
  RATE_LIMIT_PER_HOUR: num(30),
  DAILY_BUDGET_USD: num(2),
  MAX_QUESTION_CHARS: num(400),
  ADMIN_TOKEN: z.string().optional(),
  RATE_LIMIT_SALT: z.string().default("enterprise-rag"),
});

export type Config = z.infer<typeof schema>;

let cached: Config | undefined;

export function config(): Config {
  cached ??= schema.parse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== "")));
  return cached;
}

/** Vector size used everywhere. gemini-embedding-2 normalizes reduced sizes itself; 768 fits pgvector's 2,000-dimension HNSW limit with room to spare. */
export const EMBED_DIM = 768;

/** Standard Gemini API prices per 1M tokens (USD), checked 2026-11-10 at ai.google.dev pricing. */
export const PRICES: Record<string, { input: number; output: number }> = {
  "gemini-embedding-2": { input: 0.2, output: 0 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
};

export function costUsd(model: string, inputTokens: number, outputTokens = 0): number {
  const p = PRICES[model];
  if (!p) return 0;
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000;
}
