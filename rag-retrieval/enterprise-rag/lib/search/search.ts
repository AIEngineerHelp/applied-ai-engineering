// The four ways this app finds chunks for a question, all in plain SQL:
//
// exact    Compare the question with every visible chunk (a sequential scan). Always
//          returns the true nearest neighbours; cost grows with the number of chunks.
// hnsw     Walk pgvector's HNSW graph. Visits a few hundred chunks instead of all of
//          them; ef_search sets how many candidates it keeps while walking. pgvector
//          applies WHERE filters after the walk, so a strict scan with a selective
//          filter can return fewer than k rows. Iterative scans (pgvector 0.8) keep
//          walking until k rows pass the filter.
// bm25     Keyword search. Postgres finds candidate chunks with its full-text index,
//          then this query scores them with BM25 using the term statistics the
//          ingestion pipeline stores (Postgres's own ts_rank has no IDF).
// hybrid   Runs hnsw and bm25 and fuses the two rankings with Reciprocal Rank Fusion.
//
// Query planner note: with a selective filter, Postgres may skip the HNSW index entirely
// and run an exact scan through another index. hnswSearch disables that so the method
// measured is really HNSW; in production you may prefer to let the planner choose.
//
// Every method takes the same visibility filter: the user's groups, current versions
// only (unless asked otherwise), and optional document type or department filters.

import { type Sql, vec } from "../db/client";

export interface Filter {
  groups: string[];
  includeSuperseded?: boolean;
  types?: string[];
  departments?: string[];
}

export interface Hit {
  id: string;
  score: number;
  rank: number;
}

export interface MethodResult {
  method: string;
  hits: Hit[];
  ms: number;
  note?: string;
}

export interface HnswOptions {
  efSearch?: number;
  /** off = strict (filter after the walk); relaxed_order = pgvector 0.8 iterative scan. */
  iterative?: "off" | "relaxed_order" | "strict_order";
}

function where(f: Filter, params: unknown[]): string {
  const parts: string[] = [];
  params.push(f.groups);
  parts.push(`c.access && $${params.length}::text[]`);
  if (!f.includeSuperseded) parts.push(`c.status = 'current'`);
  if (f.types?.length) {
    params.push(f.types);
    parts.push(`c.doc_type = any($${params.length}::text[])`);
  }
  if (f.departments?.length) {
    params.push(f.departments);
    parts.push(`c.department = any($${params.length}::text[])`);
  }
  return parts.join(" and ");
}

const ranked = (rows: { id: string; score: number }[]): Hit[] => rows.map((r, i) => ({ id: r.id, score: Number(r.score), rank: i + 1 }));

export async function exactSearch(sql: Sql, q: number[], f: Filter, k = 10): Promise<MethodResult> {
  const params: unknown[] = [vec(q)];
  const w = where(f, params);
  params.push(k);
  const t0 = performance.now();
  const rows = await sql.tx(async (t) => {
    // Turning off index scans forces a full scan: the ground truth the other methods are measured against.
    await t.query("set local enable_indexscan = off");
    await t.query("set local enable_bitmapscan = off");
    return t.query<{ id: string; score: number }>(
      `select c.id, 1 - (c.embedding <=> $1::vector) as score from chunks c where ${w} order by c.embedding <=> $1::vector limit $${params.length}`,
      params,
    );
  });
  return { method: "exact", hits: ranked(rows), ms: performance.now() - t0 };
}

export async function hnswSearch(sql: Sql, q: number[], f: Filter, k = 10, o: HnswOptions = {}): Promise<MethodResult> {
  const ef = Math.max(1, Math.min(1000, Math.round(o.efSearch ?? 40)));
  const iterative = o.iterative ?? "relaxed_order";
  const params: unknown[] = [vec(q)];
  const w = where(f, params);
  params.push(k);
  const t0 = performance.now();
  const rows = await sql.tx(async (t) => {
    // Force the HNSW index. With a selective filter, Postgres's planner otherwise prefers the
    // GIN permissions index plus a sort: an exact search in disguise (fine at this size,
    // slow at millions of rows, and it would hide what HNSW does with filters).
    await t.query("set local enable_seqscan = off");
    await t.query("set local enable_bitmapscan = off");
    await t.query(`set local hnsw.ef_search = ${ef}`);
    await t.query(`set local hnsw.iterative_scan = ${iterative}`);
    // Relaxed order can return rows slightly out of distance order; re-sort the small result.
    return t.query<{ id: string; score: number }>(
      `select * from (select c.id, 1 - (c.embedding <=> $1::vector) as score from chunks c where ${w} order by c.embedding <=> $1::vector limit $${params.length}) r order by score desc`,
      params,
    );
  });
  const note = rows.length < k ? `Returned ${rows.length} of ${k}: the graph walk kept ${ef} candidates and the filter removed the rest.` : undefined;
  return { method: iterative === "off" ? "hnsw-strict" : "hnsw", hits: ranked(rows), ms: performance.now() - t0, note };
}

export const BM25 = { k1: 1.2, b: 0.75 };

export async function bm25Search(sql: Sql, query: string, f: Filter, k = 10): Promise<MethodResult> {
  const params: unknown[] = [query];
  const w = where(f, params);
  params.push(k);
  const t0 = performance.now();
  const rows = await sql.query<{ id: string; score: number }>(
    `with q as (select distinct unnest(tsvector_to_array(to_tsvector('english', $1))) as lexeme),
          tsq as (select to_tsquery('simple', string_agg(quote_literal(lexeme), ' | ')) as query from q),
          st as (select n, avg_len from corpus_stats where id = 1),
          cand as (select c.id, c.len, c.tsv from chunks c, tsq where c.tsv @@ tsq.query and ${w})
     select cand.id,
            sum(ln(1 + (st.n - ts.df + 0.5) / (ts.df + 0.5)) * (t.tf * (${BM25.k1} + 1)) / (t.tf + ${BM25.k1} * (1 - ${BM25.b} + ${BM25.b} * cand.len / st.avg_len))) as score
       from cand
       cross join st
       cross join lateral (select u.lexeme, coalesce(array_length(u.positions, 1), 1) as tf from unnest(cand.tsv) u where u.lexeme in (select lexeme from q)) t
       join term_stats ts on ts.lexeme = t.lexeme
      group by cand.id
      order by score desc
      limit $${params.length}`,
    params,
  );
  return { method: "bm25", hits: ranked(rows), ms: performance.now() - t0 };
}

/** Reciprocal Rank Fusion: each list contributes 1 / (k + rank) for every chunk it ranks. */
export function rrf(lists: Hit[][], k = 60, limit = 10): Hit[] {
  const scores = new Map<string, number>();
  for (const list of lists) for (const h of list) scores.set(h.id, (scores.get(h.id) ?? 0) + 1 / (k + h.rank));
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id, score], i) => ({ id, score, rank: i + 1 }));
}

export async function hybridSearch(sql: Sql, query: string, q: number[], f: Filter, k = 10, o: HnswOptions & { depth?: number } = {}): Promise<MethodResult & { parts: MethodResult[] }> {
  const depth = o.depth ?? 40;
  const t0 = performance.now();
  const [dense, sparse] = await Promise.all([hnswSearch(sql, q, f, depth, o), bm25Search(sql, query, f, depth)]);
  return { method: "hybrid", hits: rrf([dense.hits, sparse.hits], 60, k), ms: performance.now() - t0, parts: [dense, sparse] };
}

export interface ChunkRow {
  id: string;
  document_id: string;
  title: string;
  doc_type: string;
  format: string;
  department: string | null;
  access: string[];
  status: string;
  version: string;
  effective_date: string | null;
  section: string;
  page: number | null;
  kind: string;
  text: string;
  tokens: number;
}

/** Loads chunk text and document metadata for a list of chunk ids, keeping their order. */
export async function hydrate(sql: Sql, ids: string[]): Promise<ChunkRow[]> {
  if (!ids.length) return [];
  const rows = await sql.query<ChunkRow>(
    `select c.id, c.document_id, d.title, c.doc_type, d.format, c.department, c.access, c.status, d.version,
            to_char(c.effective_date, 'YYYY-MM-DD') as effective_date, c.section, c.page, c.kind, c.text, c.tokens
       from chunks c join documents d on d.id = c.document_id where c.id = any($1::text[])`,
    [ids],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)).filter((r): r is ChunkRow => !!r);
}
