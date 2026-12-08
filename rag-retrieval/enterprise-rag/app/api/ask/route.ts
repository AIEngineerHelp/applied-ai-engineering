import { db } from "@/lib/db/client";
import { fail, guardPost, json, roleFrom } from "@/lib/http";
import { clientId, rateLimited } from "@/lib/limits";
import { ask } from "@/lib/rag";
import type { Guard } from "@/lib/cache/semantic";

export const maxDuration = 60;

export async function POST(request: Request) {
  const refused = guardPost(request);
  if (refused) return refused;
  try {
    const body = (await request.json().catch(() => ({}))) as { question?: string; role?: string; rerank?: boolean; cache?: boolean; guards?: Guard[] };
    const sql = await db();
    const client = clientId(request);
    const limited = await rateLimited(sql, client);
    if (limited) return json({ error: limited }, 429);
    const guards = Array.isArray(body.guards) ? body.guards.filter((g): g is Guard => ["similarity", "key-terms", "evidence"].includes(g)) : undefined;
    const result = await ask(sql, String(body.question ?? ""), roleFrom(body.role), { rerank: body.rerank !== false, cache: body.cache !== false, guards, client });
    return json(result);
  } catch (err) {
    return fail(err);
  }
}
