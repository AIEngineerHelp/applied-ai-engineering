// One question, end to end. Each stage is timed and recorded, so every answer in the
// app comes with the trace that produced it:
//
//   check input -> exact cache -> embed question -> semantic cache
//   -> hybrid search (permission-filtered) -> rerank -> build context
//   -> generate -> check citations -> store in cache
//
// A cache hit stops the pipeline early. The trace and cost go to the requests table.

import { randomUUID } from "node:crypto";
import { ROLES, type Role, groupsFor, scopeFor } from "./access";
import { ANSWER_SYSTEM, CONTEXT_BUDGET, buildContext, generateAnswer } from "./answer/answer";
import { type CacheDecision, type CachedAnswer, type Guard, keyTerms, lookup, normalizeQuestion, recordHit, store } from "./cache/semantic";
import { config, costUsd } from "./config";
import type { Sql } from "./db/client";
import { embedAll } from "./embeddings";
import { formatQuery, models, type Usage } from "./gemini";
import { RERANK_RUBRIC, rerank } from "./search/rerank";
import { type ChunkRow, hybridSearch, hydrate } from "./search/search";
import { addSpend, overBudget } from "./limits";

export interface Stage {
  name: string;
  ms: number;
  detail: string;
  costUsd?: number;
  /** What the step actually saw and produced, for the "open this step" dialog. Not stored with the request. */
  info?: StageInfo;
}

/** A step's details: labelled facts, ranked tables and the exact text sent to or returned by a model. */
export interface StageInfo {
  facts?: [string, string][];
  tables?: { title: string; note?: string; columns: string[]; rows: (string | number)[][] }[];
  blocks?: { title: string; text: string; code?: boolean }[];
}

const money = (n: number) => (n === 0 ? "$0" : n < 0.0001 ? "<$0.0001" : `$${n.toFixed(5)}`);

export interface Retrieved {
  id: string;
  title: string;
  section: string;
  documentId: string;
  docType: string;
  /** The groups allowed to read the source document (shown as its file-tab colour). */
  access: string[];
  effectiveDate: string | null;
  version: string;
  score: number;
  rerankScore?: number;
  inContext: boolean;
  cited: boolean;
}

export interface AskOptions {
  rerank?: boolean;
  cache?: boolean;
  guards?: Guard[];
  threshold?: number;
  /** Store the answer in the cache (off for evaluations that must not change state). */
  write?: boolean;
  client?: string;
}

export interface AskResult {
  id: string;
  question: string;
  role: Role;
  answer: CachedAnswer;
  cache: { status: CacheDecision["status"]; similarity?: number; matchedQuestion?: string; rejectedBy?: Guard; threshold: number; nearest?: { question: string; similarity: number } };
  stages: Stage[];
  retrieved: Retrieved[];
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** Estimated cost of the answer the cache replaced (on a hit). */
  savedUsd?: number;
  latencyMs: number;
  warnings: string[];
}

export class AskError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function ask(sql: Sql, question: string, role: Role, o: AskOptions = {}): Promise<AskResult> {
  const t0 = performance.now();
  const id = randomUUID();
  const stages: Stage[] = [];
  const usages: Usage[] = [];
  const warnings: string[] = [];
  const useCache = o.cache ?? true;
  const write = o.write ?? true;
  const scope = scopeFor(role);
  const groups = groupsFor(role);
  const timed = async <T>(name: string, fn: () => Promise<T>, detail: (r: T) => string, usage?: (r: T) => Usage | undefined, info?: (r: T) => StageInfo): Promise<T> => {
    const s = performance.now();
    const r = await fn();
    const u = usage?.(r);
    if (u) usages.push(u);
    stages.push({ name, ms: Math.round(performance.now() - s), detail: detail(r), costUsd: u?.costUsd, info: info?.(r) });
    return r;
  };
  const usageFacts = (u: Usage | undefined): [string, string][] =>
    u ? [["Tokens", `${u.inputTokens.toLocaleString()} in, ${u.outputTokens.toLocaleString()} out`], ["Cost", money(u.costUsd)]] : [];

  const q = question.replace(/\s+/g, " ").trim();
  if (!q) throw new AskError("Ask a question first.", 400);
  if (q.length > config().MAX_QUESTION_CHARS) throw new AskError(`Questions are limited to ${config().MAX_QUESTION_CHARS} characters.`, 400);
  stages.push({
    name: "Check input",
    ms: 0,
    detail: `${q.length} characters, asked as ${role}`,
    info: {
      facts: [
        ["Question as typed", question],
        ["After cleaning", q],
        ["Length", `${q.length} of ${config().MAX_QUESTION_CHARS} characters allowed`],
        ["Asked as", `${ROLES[role].label} (${ROLES[role].person})`],
        ["Groups this person can read", groups.join(", ")],
        ["Cache scope", scope],
      ],
    },
  });

  const finish = async (answer: CachedAnswer, cache: AskResult["cache"], retrieved: Retrieved[], savedUsd?: number): Promise<AskResult> => {
    const inputTokens = usages.reduce((n, u) => n + u.inputTokens, 0);
    const outputTokens = usages.reduce((n, u) => n + u.outputTokens, 0);
    const cost = usages.reduce((n, u) => n + u.costUsd, 0);
    const result: AskResult = { id, question: q, role, answer, cache, stages, retrieved, inputTokens, outputTokens, costUsd: cost, savedUsd, latencyMs: Math.round(performance.now() - t0), warnings };
    if (write) await record(cache.status, JSON.stringify(answer.sources), answer.answer, inputTokens, outputTokens, cost, result.latencyMs);
    return result;
  };
  // Writes the request row (counted by the hourly rate limit) and adds its cost to the daily spend.
  // Step details (context text, prompts) stay out of the stored row.
  const record = async (status: string, sources: string, answer: string | null, inputTokens: number, outputTokens: number, cost: number, latencyMs: number) => {
    await sql.query(
      `insert into requests (id, question, role, cache, stages, sources, answer, input_tokens, output_tokens, cost_usd, latency_ms, client)
       values ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12)`,
      [id, q, role, status, JSON.stringify(stages, (key, value) => (key === "info" ? undefined : value)), sources, answer, inputTokens, outputTokens, cost, latencyMs, o.client ?? null],
    );
    if (cost > 0) await addSpend(sql, cost);
  };
  // A request that fails after paid calls (the answer model times out after embedding and
  // reranking were paid for) still counts towards the rate limit and the daily spend.
  const recordFailure = async (err: unknown) => {
    if (!write) return;
    try {
      const sum = (f: (u: Usage) => number) => usages.reduce((n, u) => n + f(u), 0);
      stages.push({ name: "Failed", ms: 0, detail: (err as Error)?.message ?? String(err) });
      await record("error", "[]", null, sum((u) => u.inputTokens), sum((u) => u.outputTokens), sum((u) => u.costUsd), Math.round(performance.now() - t0));
    } catch (e) {
      console.error("[ask] could not record a failed request", e);
    }
  };

  // 1. Exact cache: no model call at all.
  if (useCache) {
    const exact = await timed(
      "Exact cache",
      () => lookup(sql, q, null, scope, { guards: o.guards, threshold: o.threshold }),
      (d) => (d.status === "exact" ? "Same question asked before by someone with the same access" : "No identical question stored"),
      undefined,
      (d) => ({
        facts: [
          ["Looked up", `"${normalizeQuestion(q)}" (lower-cased, punctuation and extra spaces removed)`],
          ["Within scope", scope],
          ["Result", d.status === "exact" ? `Hit: "${d.entry?.question}"` : "Miss: nobody with this access has asked exactly this"],
          ["Model calls", "None. A hit returns the stored answer immediately."],
        ],
      }),
    );
    if (exact.status === "exact" && exact.entry) {
      if (write) await recordHit(sql, exact.entry.id);
      return finish(exact.entry.answer, { status: "exact", similarity: 1, matchedQuestion: exact.entry.question, threshold: exact.threshold }, [], estimateAnswerCost());
    }
  }

  if (await overBudget(sql)) throw new AskError("The demo's daily spending limit has been reached. Cached answers still work; new questions will be answered again tomorrow (UTC).", 429);

  try {

    // 2. Embed the question (a stored vector is reused when the same text was embedded before).
    const embedded = await timed(
      "Embed question",
      () => embedAll(sql, [formatQuery(q)]),
      (r) => (r.fromCache ? `Reused a stored vector (${models().embedModel})` : `${models().embedModel}, 768 dimensions`),
      (r) => r.usage,
      (r) => ({
        facts: [
          ["Model", models().embedModel],
          ["Vector size", "768 numbers"],
          ["Stored vector reused", r.fromCache ? "Yes: this exact text was embedded before, so no call was made" : "No: embedded now and stored for next time"],
          ...usageFacts(r.fromCache ? undefined : r.usage),
          ["First numbers of the vector", r.vectors[0].slice(0, 6).map((x) => x.toFixed(4)).join(", ") + ", …"],
        ],
        blocks: [{ title: "Text sent to the embedding model (with its task prefix)", text: formatQuery(q), code: true }],
      }),
    );
    const qvec = embedded.vectors[0];

    // 3. Hybrid search, filtered by the asker's access. It runs before the semantic cache
    //    because the cache's evidence guard compares a candidate's cited chunks with these results.
    //    Search is milliseconds; the model calls a cache hit avoids are seconds.
    const found = await timed(
      "Hybrid search",
      () => hybridSearch(sql, q, qvec, { groups }, 20, { efSearch: 64 }),
      (r) => `${r.hits.length} chunks: HNSW (${r.parts[0].hits.length}) + BM25 (${r.parts[1].hits.length}), fused with RRF, filtered to ${groups.join(", ")}`,
    );
    const foundRows = await hydrate(sql, found.hits.map((h) => h.id));
    {
      const rankIn = (part: number) => new Map(found.parts[part].hits.map((h) => [h.id, h.rank]));
      const dense = rankIn(0);
      const sparse = rankIn(1);
      const byId = new Map(foundRows.map((c) => [c.id, c]));
      stages[stages.length - 1].info = {
        facts: [
          ["Filter, applied inside the SQL", `access && {${groups.join(", ")}} and status = 'current'`],
          ["Vector search", `HNSW over chunk embeddings, top ${found.parts[0].hits.length}, ef_search 64`],
          ["Keyword search", `BM25 over the full-text index, top ${found.parts[1].hits.length}`],
          ["Fusion", "Reciprocal Rank Fusion: score = Σ 1 / (60 + rank) over both lists"],
          ["Kept", `${found.hits.length} chunks for the next step`],
        ],
        tables: [
          {
            title: "Fused results",
            note: "A dash means the chunk was not in that list's top 40. Chunks found by both lists rise.",
            columns: ["#", "Chunk", "Vector rank", "Keyword rank", "RRF score"],
            rows: found.hits.map((h, i) => {
              const c = byId.get(h.id);
              return [i + 1, c ? `${c.title}: ${c.section || "opening section"}` : h.id, dense.get(h.id) ?? "—", sparse.get(h.id) ?? "—", h.score.toFixed(4)];
            }),
          },
        ],
      };
    }

    // 4. Semantic cache.
    let decision: CacheDecision | undefined;
    if (useCache) {
      decision = await timed(
        "Semantic cache",
        () => lookup(sql, q, qvec, scope, { guards: o.guards, threshold: o.threshold, evidence: async () => found.hits.slice(0, 5).map((h) => h.id) }),
        (d) =>
          d.status === "semantic"
            ? `Hit: "${d.entry!.question}" (similarity ${d.entry!.similarity.toFixed(3)})`
            : d.nearest
              ? `Nearest stored question "${d.nearest.question}" (similarity ${d.nearest.similarity.toFixed(3)})${d.rejectedBy && d.rejectedBy !== "similarity" ? `, rejected by the ${d.rejectedBy} guard` : ", below the threshold"}`
              : "Cache is empty for this access scope",
        undefined,
        (d) => {
          const other = d.entry?.question ?? d.nearest?.question;
          const sim = d.entry?.similarity ?? d.nearest?.similarity;
          const guards = o.guards ?? ["similarity", "keyTerms", "evidence"];
          return {
            facts: [
              ["Scope searched", `${scope} (answers stored for exactly these groups)`],
              ["Nearest stored question", other ? `"${other}"` : "None: nothing is stored for this scope yet"],
              ["Similarity", sim !== undefined ? `${sim.toFixed(3)} (threshold ${d.threshold.toFixed(2)})` : "—"],
              ["Key terms in this question", keyTerms(q).join(", ") || "none"],
              ["Key terms in the stored one", other ? keyTerms(other).join(", ") || "none" : "—"],
              ["Guards", guards.join(", ")],
              ["Decision", d.status === "semantic" ? "Reuse the stored answer" : d.rejectedBy ? `Answer fresh: rejected by the ${d.rejectedBy} guard` : other ? "Answer fresh: below the threshold" : "Answer fresh"],
            ],
          };
        },
      );
      if (decision.status === "semantic" && decision.entry) {
        if (write) await recordHit(sql, decision.entry.id);
        return finish(decision.entry.answer, { status: "semantic", similarity: decision.entry.similarity, matchedQuestion: decision.entry.question, threshold: decision.threshold, nearest: decision.nearest }, [], estimateAnswerCost());
      }
    }

    let chunks: ChunkRow[] = foundRows;
    const fused = new Map(found.hits.map((h) => [h.id, h.score]));
    const rerankScores = new Map<string, number>();

    // 5. Rerank the top 20 down to the 8 most useful.
    if ((o.rerank ?? true) && chunks.length > 1) {
      try {
        const before = chunks;
        const r = await timed(
          "Rerank",
          () => rerank(q, chunks, 8),
          (r) => `${config().RERANK_MODEL} scored ${chunks.length} chunks, kept ${r.order.length}`,
          (r) => r.usage,
          (r) => {
            const kept = new Set(r.order.map((c) => c.id));
            return {
              facts: [["Model", `${config().RERANK_MODEL} (minimal thinking)`], ["Kept", `${r.order.length} of ${before.length}, best first`], ...usageFacts(r.usage)],
              tables: [
                {
                  title: "Scores, in search order",
                  note: "3 states the answer, 2 contains part of it, 1 is on the topic, 0 is unrelated.",
                  columns: ["Search rank", "Chunk", "Score", "Kept"],
                  rows: before.map((c, i) => [i + 1, `${c.title}: ${c.section || "opening section"}`, r.all[i], kept.has(c.id) ? "yes" : "no"]),
                },
              ],
              blocks: [{ title: "Scoring instructions given to the model", text: RERANK_RUBRIC }],
            };
          },
        );
        r.order.forEach((c, i) => rerankScores.set(c.id, r.scores[i]));
        chunks = r.order;
      } catch (err) {
        // A failed reranker degrades quality, not availability: fall back to the fused order.
        warnings.push(`Reranking failed (${(err as Error).message}); used the search order instead.`);
        chunks = chunks.slice(0, 8);
      }
    } else chunks = chunks.slice(0, 8);

    // 6. Build the context.
    const ctx = buildContext(chunks);
    stages.push({
      name: "Build context",
      ms: 0,
      detail: `${ctx.sources.length} sources, about ${ctx.tokens} tokens${ctx.dropped ? `, ${ctx.dropped} left out by the per-document or token limit` : ""}`,
      info: {
        facts: [
          ["Budget", `about ${CONTEXT_BUDGET.toLocaleString()} tokens, at most 3 chunks per document`],
          ["Used", `about ${ctx.tokens.toLocaleString()} tokens in ${ctx.sources.length} sources`],
          ["Left out", ctx.dropped ? `${ctx.dropped} chunk(s), by the per-document or token limit` : "nothing"],
        ],
        tables: [{ title: "Sources, as labelled for the model", columns: ["Label", "Document", "Section", "Version"], rows: ctx.sources.map((c) => [`S${c.n}`, c.title, c.section || "opening section", `v${c.version}${c.effective_date ? `, ${c.effective_date}` : ""}`]) }],
        blocks: [{ title: "Context sent to the model", text: ctx.text || "(no sources)", code: true }],
      },
    });

    // 7. Generate and check citations.
    const gen = await timed(
      "Generate answer",
      () => generateAnswer(q, ctx),
      (g) => `${config().ANSWER_MODEL}: ${g.usage.inputTokens} tokens in, ${g.usage.outputTokens} out`,
      (g) => g.usage,
      (g) => ({
        facts: [["Model", `${config().ANSWER_MODEL} (low thinking, JSON output)`], ...usageFacts(g.usage), ["Model said it found the answer", g.raw?.found ? "yes" : "no"]],
        blocks: [
          { title: "Instructions given to the model", text: ANSWER_SYSTEM },
          { title: "The model's reply, before the citation check", text: g.raw?.answer ?? g.answer.answer },
        ],
      }),
    );
    stages.push({
      name: "Check citations",
      ms: 0,
      detail: gen.removedCitations.length
        ? `Removed ${gen.removedCitations.length} citation(s) to sources that were not in the context`
        : gen.unsupported
          ? "The answer cites no source; marked unsupported"
          : `${gen.answer.sources.length} source(s) cited, all present in the context`,
      info: {
        facts: [
          ["Labels cited", gen.answer.sources.map((s) => `S${s.n}`).join(", ") || "none"],
          ["Removed", gen.removedCitations.length ? `${gen.removedCitations.join(" ")}: these labels were not in the context` : "nothing"],
          ["Rule", "Every [S#] must point to a source that was in the context; an answer with no citation is marked as not found."],
        ],
        tables: gen.answer.sources.length ? [{ title: "Cited sources", columns: ["Label", "Document", "Section"], rows: gen.answer.sources.map((s) => [`S${s.n}`, s.title, s.section || "opening section"]) }] : undefined,
      },
    });
    if (gen.unsupported) warnings.push("The model answered without citing a source, so the answer is marked as not found in the documents.");

    // 8. Store for next time (scoped to this access level).
    if (useCache && write) {
      await timed(
        "Store in cache",
        () => store(sql, { question: q, qvec, scope, answer: gen.answer, model: config().ANSWER_MODEL }),
        () => `Saved for users with access: ${scope}`,
        undefined,
        () => ({
          facts: [
            ["Stored for", `${scope}: only people who can read exactly these groups can be served it`],
            ["Expires", gen.answer.found ? `after ${config().CACHE_TTL_HOURS} hours, or sooner if a cited document changes` : "after 1 hour (a \"not found\" answer may stop being true soon)"],
            ["Invalidated when these documents change", [...new Set(gen.answer.sources.map((s) => s.documentId))].join(", ") || "none cited"],
          ],
        }),
      );
    }

    const cited = new Set(gen.answer.sources.map((s) => s.chunkId));
    const inCtx = new Set(ctx.sources.map((s) => s.id));
    const allRows = await hydrate(sql, found.hits.map((h) => h.id));
    const retrieved: Retrieved[] = allRows.map((c) => ({
      id: c.id,
      title: c.title,
      section: c.section,
      documentId: c.document_id,
      docType: c.doc_type,
      access: c.access,
      effectiveDate: c.effective_date,
      version: c.version,
      score: fused.get(c.id) ?? 0,
      rerankScore: rerankScores.get(c.id),
      inContext: inCtx.has(c.id),
      cited: cited.has(c.id),
    }));
    return finish(
      gen.answer,
      { status: "miss", threshold: decision?.threshold ?? config().CACHE_SIMILARITY, nearest: decision?.nearest, rejectedBy: decision?.rejectedBy, similarity: decision?.nearest?.similarity },
      retrieved,
    );
  } catch (err) {
    await recordFailure(err);
    throw err;
  }
}

/** What a typical uncached answer costs (3,500 context tokens in, ~250 out, plus reranking), shown as "saved" on a cache hit. */
export function estimateAnswerCost(): number {
  return costUsd(config().ANSWER_MODEL, 3900, 600) + costUsd(config().RERANK_MODEL, 6000, 300);
}
