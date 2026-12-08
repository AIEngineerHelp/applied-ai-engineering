// The cache as the current user's access scope sees it, plus request statistics.
import { scopeFor } from "@/lib/access";
import { db } from "@/lib/db/client";
import { fail, json, roleFrom } from "@/lib/http";

export async function GET(request: Request) {
  try {
    const role = roleFrom(new URL(request.url).searchParams.get("role"));
    const sql = await db();
    const entries = await sql.query(
      `select a.id, a.question, a.hits, a.created_at::text, a.last_hit_at::text, a.expires_at::text, a.invalidated_at::text, a.invalidated_reason,
              (a.answer->>'found')::boolean as found,
              coalesce((select array_agg(d.title order by d.title) from documents d where d.id = any(a.source_docs)), '{}') as sources
         from answer_cache a where a.scope = $1 order by a.created_at desc limit 100`,
      [scopeFor(role)],
    );
    const [stats] = await sql.query(
      `select count(*)::int as requests,
              count(*) filter (where cache = 'exact')::int as exact,
              count(*) filter (where cache = 'semantic')::int as semantic,
              count(*) filter (where cache = 'miss')::int as miss,
              coalesce(round(avg(latency_ms) filter (where cache = 'miss')), 0)::int as miss_ms,
              coalesce(round(avg(latency_ms) filter (where cache in ('exact', 'semantic'))), 0)::int as hit_ms,
              coalesce(sum(cost_usd), 0)::float as cost_usd,
              coalesce(avg(cost_usd) filter (where cache = 'miss'), 0)::float as miss_cost
         from requests
        where cache <> 'tool'`,
    );
    return json({ role, scope: scopeFor(role), entries, stats });
  } catch (err) {
    return fail(err);
  }
}
