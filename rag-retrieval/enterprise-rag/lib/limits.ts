// Abuse and spend limits for a public deployment, kept in Postgres so they hold
// across server instances:
// - questions per client per hour (the client is a salted hash of the IP address);
// - a daily spending cap across all users, checked before any paid model call.
// Cached answers are free and are served even when the budget is used up.

import { createHash, randomUUID } from "node:crypto";
import { config } from "./config";
import type { Sql } from "./db/client";

export function clientId(request: Request): string | undefined {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim();
  if (!ip) return undefined;
  return createHash("sha256").update(`${config().RATE_LIMIT_SALT}:${ip}`).digest("hex").slice(0, 32);
}

/** A message explaining the limit, or null when the client may ask. */
export async function rateLimited(sql: Sql, client: string | undefined): Promise<string | null> {
  const limit = config().RATE_LIMIT_PER_HOUR;
  if (!client || !limit) return null;
  const [r] = await sql.query<{ n: number }>("select count(*)::int as n from requests where client = $1 and created_at > now() - interval '1 hour'", [client]);
  return r.n >= limit ? `You've asked ${limit} questions in the last hour, the limit for this demo. Please try again later.` : null;
}

export async function overBudget(sql: Sql): Promise<boolean> {
  const cap = config().DAILY_BUDGET_USD;
  if (!cap) return false;
  const [r] = await sql.query<{ usd: number }>("select coalesce((select usd from spend where day = (now() at time zone 'utc')::date), 0) as usd");
  return Number(r.usd) >= cap;
}

export async function addSpend(sql: Sql, usd: number) {
  await sql.query(
    "insert into spend (day, usd) values ((now() at time zone 'utc')::date, $1) on conflict (day) do update set usd = spend.usd + excluded.usd",
    [usd],
  );
}

/**
 * The search and cache-check pages embed text too. When that needs a paid call, it counts
 * against the same hourly limit and daily cap as questions, recorded as a "tool" row that
 * the cache statistics leave out.
 */
export async function toolRefusal(sql: Sql, request: Request, paid: boolean): Promise<string | null> {
  if (!paid) return null;
  if (await overBudget(sql)) return "The demo's daily spending limit has been reached; stored examples still work until tomorrow (UTC).";
  return rateLimited(sql, clientId(request));
}

export async function recordToolCall(sql: Sql, request: Request, label: string, role: string, usage: { inputTokens: number; costUsd: number }) {
  if (usage.costUsd <= 0) return;
  await sql.query(
    `insert into requests (id, question, role, cache, stages, input_tokens, cost_usd, client) values ($1, $2, $3, 'tool', '[]'::jsonb, $4, $5, $6)`,
    [randomUUID(), label, role, usage.inputTokens, usage.costUsd, clientId(request) ?? null],
  );
  await addSpend(sql, usage.costUsd);
}

/** Whether every text already has a stored vector, so embedding it is free. */
export async function allStored(sql: Sql, model: string, texts: string[]): Promise<boolean> {
  const [r] = await sql.query<{ n: number }>(
    "select count(*)::int as n from embedding_cache where model = $1 and hash = any(select encode(sha256(convert_to(t, 'UTF8')), 'hex') from unnest($2::text[]) as t)",
    [model, texts],
  );
  return r.n >= new Set(texts).size;
}
