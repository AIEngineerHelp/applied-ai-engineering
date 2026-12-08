// Fixed-window rate limits in Postgres: one atomic upsert per request, shared by every instance.
import type { Queryable } from "./db/pool.ts";

export async function hit(db: Queryable, key: string, limitPerMinute: number): Promise<{ allowed: boolean; count: number; retryAfterS: number }> {
  const { rows } = await db.query<{ count: number; window_start: Date; now: Date }>(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, date_trunc('minute', now()), 1)
     ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1
     RETURNING count, window_start, now() AS now`,
    [key],
  );
  const r = rows[0];
  const retryAfterS = Math.max(1, 60 - Math.floor((new Date(r.now).getTime() - new Date(r.window_start).getTime()) / 1000));
  // Old windows are cleaned up opportunistically.
  if (Math.random() < 0.02) await db.query("DELETE FROM rate_limits WHERE window_start < now() - interval '10 minutes'");
  return { allowed: r.count <= limitPerMinute, count: r.count, retryAfterS };
}
