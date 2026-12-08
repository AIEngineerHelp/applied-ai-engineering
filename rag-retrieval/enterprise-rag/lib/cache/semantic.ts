// The answer cache, in two layers.
//
// 1. Exact: the same question (after lower-casing and removing punctuation) from
//    someone with the same access gets the stored answer. No model calls at all.
// 2. Semantic: a differently worded question whose embedding is close to a stored
//    question's ("I forgot my password" ~ "How do I reset my password?") reuses
//    that answer. This saves the answer model call, which is most of the cost and
//    latency of a request.
//
// Similarity alone is dangerous: "What was revenue in FY2024?" and "...in FY2025?"
// are almost identical to an embedding model and have different answers. So a
// semantic candidate must also pass two guards:
//   - key terms: numbers, years, codes and names in the two questions must match;
//   - evidence: searching for the new question must find at least one of the chunks
//     the cached answer cited. Same evidence, same answer.
//
// Correctness rules that hold regardless of similarity:
//   - scope: an answer is only served to users with exactly the same access groups;
//   - invalidation: when a document changes, is superseded or is removed, every
//     cached answer that cited it is invalidated at once;
//   - expiry: entries also expire after CACHE_TTL_HOURS.

import { randomUUID } from "node:crypto";
import { config } from "../config";
import { type Sql, vec } from "../db/client";

export const normalizeQuestion = (q: string) =>
  q
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

const COMMON = new Set(["i", "i'm", "im", "what", "how", "when", "where", "who", "which", "why", "can", "do", "does", "is", "are", "the", "a", "an", "my", "our", "we", "fernhill", "please", "hi", "hello"]);

/**
 * The parts of a question that change its answer while barely changing its embedding:
 * numbers and years, identifiers like VPN-809 or FY2025, and capitalised names.
 */
export function keyTerms(q: string): string[] {
  const terms = new Set<string>();
  for (const m of q.match(/\b[A-Za-z]{1,6}-?\d[\w-]*\b/g) ?? []) terms.add(m.toLowerCase().replace(/-/g, ""));
  for (const m of q.match(/\b\d+(?:[.,]\d+)?\b/g) ?? []) terms.add(m.replace(/,/g, ""));
  const words = q.replace(/[?!.,;:()"]/g, " ").replace(/['’]s\b/g, "").split(/\s+/).filter(Boolean);
  words.forEach((w, i) => {
    if (i > 0 && /^[A-Z][a-z]+/.test(w) && !COMMON.has(w.toLowerCase())) terms.add(w.toLowerCase());
  });
  return [...terms].sort();
}

export const sameKeyTerms = (a: string, b: string) => keyTerms(a).join("|") === keyTerms(b).join("|");

export interface CachedAnswer {
  answer: string;
  found: boolean;
  sources: { n: number; chunkId: string; documentId: string; title: string; section: string; page: number | null; effectiveDate: string | null; version: string; access?: string[] }[];
}

export interface CacheEntry {
  id: string;
  question: string;
  similarity: number;
  answer: CachedAnswer;
  source_docs: string[];
  source_chunks: string[];
  created_at: string;
  hits: number;
}

export type Guard = "similarity" | "key-terms" | "evidence";

export interface CacheDecision {
  status: "exact" | "semantic" | "miss";
  entry?: CacheEntry;
  /** The nearest stored question even on a miss, so the app can show why it missed. */
  nearest?: { question: string; similarity: number };
  rejectedBy?: Guard;
  threshold: number;
}

export interface LookupOptions {
  threshold?: number;
  /** Which guards apply: "similarity" alone is the naive cache the app compares against. */
  guards?: Guard[];
  /** Chunk ids a fresh search returns for the question, used by the evidence guard. */
  evidence?: () => Promise<string[]>;
}

export async function lookup(sql: Sql, question: string, qvec: number[] | null, scope: string, o: LookupOptions = {}): Promise<CacheDecision> {
  const threshold = o.threshold ?? config().CACHE_SIMILARITY;
  const guards = o.guards ?? ["similarity", "key-terms", "evidence"];
  const live = "scope = $1 and invalidated_at is null and expires_at > now()";
  const exact = await sql.query<CacheEntry>(
    `select id, question, 1.0 as similarity, answer, source_docs, source_chunks, created_at::text, hits from answer_cache where ${live} and normalized = $2 order by created_at desc limit 1`,
    [scope, normalizeQuestion(question)],
  );
  if (exact[0]) return { status: "exact", entry: { ...exact[0], similarity: 1 }, threshold };
  if (!qvec) return { status: "miss", threshold };

  const near = await sql.tx(async (t) => {
    await t.query("set local hnsw.iterative_scan = relaxed_order");
    return t.query<CacheEntry>(
      `select id, question, 1 - (embedding <=> $2::vector) as similarity, answer, source_docs, source_chunks, created_at::text, hits
         from answer_cache where ${live} order by embedding <=> $2::vector limit 1`,
      [scope, vec(qvec)],
    );
  });
  const best = near[0];
  if (!best) return { status: "miss", threshold };
  const entry = { ...best, similarity: Number(best.similarity) };
  const nearest = { question: entry.question, similarity: entry.similarity };
  if (entry.similarity < threshold) return { status: "miss", nearest, rejectedBy: "similarity", threshold };
  if (guards.includes("key-terms") && !sameKeyTerms(question, entry.question)) return { status: "miss", nearest, rejectedBy: "key-terms", threshold };
  if (guards.includes("evidence") && o.evidence) {
    const found = new Set(await o.evidence());
    if (!entry.source_chunks.some((c) => found.has(c))) return { status: "miss", nearest, rejectedBy: "evidence", threshold };
  }
  return { status: "semantic", entry, nearest, threshold };
}

export async function store(
  sql: Sql,
  args: { question: string; qvec: number[]; scope: string; answer: CachedAnswer; model: string; ttlHours?: number },
): Promise<string> {
  const id = randomUUID();
  const docs = [...new Set(args.answer.sources.map((s) => s.documentId))];
  const chunks = [...new Set(args.answer.sources.map((s) => s.chunkId))];
  // "Not found" answers are kept briefly: the document may be added soon.
  const ttl = args.answer.found ? (args.ttlHours ?? config().CACHE_TTL_HOURS) : 1;
  await sql.query(
    `insert into answer_cache (id, scope, question, normalized, embedding, answer, source_docs, source_chunks, model, expires_at)
     values ($1, $2, $3, $4, $5::vector, $6::jsonb, $7, $8, $9, now() + make_interval(hours => $10))`,
    [id, args.scope, args.question, normalizeQuestion(args.question), vec(args.qvec), JSON.stringify(args.answer), docs, chunks, args.model, ttl],
  );
  return id;
}

export async function recordHit(sql: Sql, id: string) {
  await sql.query("update answer_cache set hits = hits + 1, last_hit_at = now() where id = $1", [id]);
}

/** Invalidates every live cached answer that cited any of these documents. Returns how many. */
export async function invalidateForDocuments(sql: Sql, documentIds: string[], reason: string): Promise<number> {
  const rows = await sql.query(
    "update answer_cache set invalidated_at = now(), invalidated_reason = $2 where invalidated_at is null and source_docs && $1::text[] returning id",
    [documentIds, reason],
  );
  return rows.length;
}
