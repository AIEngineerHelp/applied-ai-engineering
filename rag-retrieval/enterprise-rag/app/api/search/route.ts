// Runs one query through every search method with the same filter and reports,
// for each, the chunks it found, how many of the true top k (exact search) it
// recovered, and its median latency over five runs.

import { groupsFor } from "@/lib/access";
import { db } from "@/lib/db/client";
import { embedAll } from "@/lib/embeddings";
import { formatQuery, models } from "@/lib/gemini";
import { fail, guardPost, json, roleFrom } from "@/lib/http";
import { allStored, recordToolCall, toolRefusal } from "@/lib/limits";
import { type Filter, type MethodResult, bm25Search, exactSearch, hnswSearch, hybridSearch, hydrate } from "@/lib/search/search";

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

export async function POST(request: Request) {
  const refused = guardPost(request);
  if (refused) return refused;
  try {
    const body = (await request.json().catch(() => ({}))) as { query?: string; role?: string; efSearch?: number; types?: string[]; includeSuperseded?: boolean; k?: number };
    const query = String(body.query ?? "").trim().slice(0, 400);
    if (!query) return json({ error: "Type a search first." }, 400);
    const role = roleFrom(body.role);
    const k = Math.min(20, Math.max(1, Number(body.k) || 10));
    const ef = Math.min(400, Math.max(1, Number(body.efSearch) || 40));
    const sql = await db();
    const filter: Filter = { groups: groupsFor(role), includeSuperseded: !!body.includeSuperseded, types: Array.isArray(body.types) ? body.types.map(String) : undefined };

    const paid = !(await allStored(sql, models().embedModel, [formatQuery(query)]));
    const refused = await toolRefusal(sql, request, paid);
    if (refused) return json({ error: refused }, 429);
    const { vectors, usage } = await embedAll(sql, [formatQuery(query)]);
    await recordToolCall(sql, request, `search: ${query}`, role, usage);
    const v = vectors[0];

    const runs: [string, () => Promise<MethodResult>][] = [
      ["exact", () => exactSearch(sql, v, filter, k)],
      ["hnsw-strict", () => hnswSearch(sql, v, filter, k, { efSearch: ef, iterative: "off" })],
      ["hnsw", () => hnswSearch(sql, v, filter, k, { efSearch: ef, iterative: "relaxed_order" })],
      ["bm25", () => bm25Search(sql, query, filter, k)],
      ["hybrid", () => hybridSearch(sql, query, v, filter, k, { efSearch: ef })],
    ];
    const results: Record<string, MethodResult> = {};
    for (const [name, run] of runs) {
      const times: number[] = [];
      let last: MethodResult | undefined;
      for (let i = 0; i < 5; i++) {
        last = await run();
        times.push(last.ms);
      }
      results[name] = { ...last!, ms: median(times) };
    }
    const truth = new Set(results.exact.hits.map((h) => h.id));
    const ids = [...new Set(Object.values(results).flatMap((r) => r.hits.map((h) => h.id)))];
    const rows = new Map((await hydrate(sql, ids)).map((r) => [r.id, r]));
    const [{ visible }] = await sql.query<{ visible: number }>(
      `select count(*)::int as visible from chunks where access && $1::text[] ${filter.includeSuperseded ? "" : "and status = 'current'"} ${filter.types?.length ? "and doc_type = any($2::text[])" : ""}`,
      filter.types?.length ? [filter.groups, filter.types] : [filter.groups],
    );
    const [{ total }] = await sql.query<{ total: number }>("select count(*)::int as total from chunks");
    return json({
      query,
      role,
      k,
      efSearch: ef,
      chunks: { total, visible },
      embedding: { model: usage.model, paid: usage.costUsd > 0, costUsd: usage.costUsd },
      methods: Object.fromEntries(
        Object.entries(results).map(([name, r]) => [
          name,
          {
            ms: r.ms,
            note: r.note,
            recall: truth.size ? r.hits.filter((h) => truth.has(h.id)).length / truth.size : 1,
            hits: r.hits.map((h) => {
              const c = rows.get(h.id)!;
              return { id: h.id, rank: h.rank, score: h.score, title: c.title, section: c.section, docType: c.doc_type, access: c.access, status: c.status, documentId: c.document_id, snippet: c.text.slice(0, 260), inTruth: truth.has(h.id) };
            }),
          },
        ]),
      ),
    });
  } catch (err) {
    return fail(err);
  }
}
