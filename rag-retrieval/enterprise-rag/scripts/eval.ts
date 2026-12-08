// Evaluates the system on corpus/golden.json and writes results/.
//
//   npm run eval                 retrieval for every method, permission and freshness checks,
//                                cache-pair analysis. Embeds only golden questions not yet
//                                stored (a fraction of a cent, once).
//   npm run eval -- --rerank     also measures hybrid + rerank (about $0.15 with Gemini).
//   npm run eval -- --answers    also generates every answer and grades it with an LLM judge
//                                against the reference answer (about $1 with Gemini).
//
// Retrieval is scored at the document level: a question's relevant documents come from
// the golden set, and a chunk counts as relevant when it belongs to one of them.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROLES, groupsFor, type Role } from "../lib/access.ts";
import { keyTerms, sameKeyTerms } from "../lib/cache/semantic.ts";
import { config } from "../lib/config.ts";
import { openDb, type Sql } from "../lib/db/client.ts";
import { embedAll, exportEmbeddings, importEmbeddings } from "../lib/embeddings.ts";
import { formatQuery, models } from "../lib/gemini.ts";
import { loadGolden, type Golden } from "../lib/golden.ts";
import { ask } from "../lib/rag.ts";
import { rerank } from "../lib/search/rerank.ts";
import { type MethodResult, bm25Search, exactSearch, hnswSearch, hybridSearch, hydrate } from "../lib/search/search.ts";

const args = new Set(process.argv.slice(2));
const K = 5;
const sql = await openDb();
await importEmbeddings(sql, config().EMBED_MODEL);
const golden = loadGolden();
if (!golden.length) throw new Error("corpus/golden.json is missing or empty");

const docOf = new Map((await sql.query<{ id: string; document_id: string }>("select id, document_id from chunks")).map((r) => [r.id, r.document_id]));
const docMeta = new Map((await sql.query<{ id: string; access: string[]; status: string }>("select id, access, status from documents")).map((r) => [r.id, r]));

const { vectors, usage: embedUsage } = await embedAll(sql, golden.map((g) => formatQuery(g.question)));
const vecOf = new Map(golden.map((g, i) => [g.id, vectors[i]]));
let spent = embedUsage.costUsd;

type Method = { name: string; run: (g: Golden, v: number[]) => Promise<MethodResult> };
const methods: Method[] = [
  { name: "exact", run: (g, v) => exactSearch(sql, v, { groups: groupsFor(g.role) }, 20) },
  { name: "hnsw", run: (g, v) => hnswSearch(sql, v, { groups: groupsFor(g.role) }, 20, { efSearch: 40 }) },
  { name: "hnsw-strict", run: (g, v) => hnswSearch(sql, v, { groups: groupsFor(g.role) }, 20, { efSearch: 40, iterative: "off" }) },
  { name: "bm25", run: (g) => bm25Search(sql, g.question, { groups: groupsFor(g.role) }, 20) },
  { name: "hybrid", run: (g, v) => hybridSearch(sql, g.question, v, { groups: groupsFor(g.role) }, 20, { efSearch: 64 }) },
];
if (args.has("--rerank")) {
  methods.push({
    name: "hybrid+rerank",
    run: async (g, v) => {
      const h = await hybridSearch(sql, g.question, v, { groups: groupsFor(g.role) }, 20, { efSearch: 64 });
      const t0 = performance.now();
      const r = await rerank(g.question, await hydrate(sql, h.hits.map((x) => x.id)), 8);
      spent += r.usage.costUsd;
      return { method: "hybrid+rerank", hits: r.order.map((c, i) => ({ id: c.id, score: r.scores[i], rank: i + 1 })), ms: h.ms + performance.now() - t0 };
    },
  });
}

interface QResult { id: string; category: string; method: string; recall: number; hit: number; mrr: number; ms: number; leaks: number; stale: number; topDocs: string[] }
const rows: QResult[] = [];
const scored = golden.filter((g) => g.relevantDocs.length);
for (const m of methods) {
  for (const g of golden) {
    const r = await m.run(g, vecOf.get(g.id)!);
    const docs = r.hits.map((h) => docOf.get(h.id)!);
    const groups = groupsFor(g.role);
    const leaks = docs.filter((d) => !docMeta.get(d)!.access.some((a) => groups.includes(a))).length;
    const stale = docs.filter((d) => docMeta.get(d)!.status !== "current").length;
    const top = [...new Set(docs.slice(0, K))];
    const rel = new Set(g.relevantDocs);
    const firstRel = docs.findIndex((d) => rel.has(d));
    rows.push({
      id: g.id,
      category: g.category,
      method: m.name,
      recall: rel.size ? g.relevantDocs.filter((d) => top.includes(d)).length / rel.size : NaN,
      hit: rel.size ? (top.some((d) => rel.has(d)) ? 1 : 0) : NaN,
      mrr: rel.size ? (firstRel >= 0 ? 1 / (firstRel + 1) : 0) : NaN,
      ms: r.ms,
      leaks,
      stale,
      topDocs: top,
    });
  }
  process.stdout.write(`${m.name} done\n`);
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? NaN;
const categories = [...new Set(scored.map((g) => g.category))];
const summary = methods.map((m) => {
  const mine = rows.filter((r) => r.method === m.name);
  const s = mine.filter((r) => !Number.isNaN(r.recall));
  return {
    method: m.name,
    recallAt5: mean(s.map((r) => r.recall)),
    hitAt5: mean(s.map((r) => r.hit)),
    mrr: mean(s.map((r) => r.mrr)),
    medianMs: median(mine.map((r) => r.ms)),
    leaks: mine.reduce((n, r) => n + r.leaks, 0),
    stale: mine.reduce((n, r) => n + r.stale, 0),
    byCategory: Object.fromEntries(categories.map((c) => [c, { n: s.filter((r) => r.category === c).length, recallAt5: mean(s.filter((r) => r.category === c).map((r) => r.recall)), mrr: mean(s.filter((r) => r.category === c).map((r) => r.mrr)) }])),
  };
});

// Cache pairs: golden questions linked with pairWith, labelled same or different answer.
const byId = new Map(golden.map((g) => [g.id, g]));
const pairs: { a: string; b: string; role: string; sameAnswer: boolean; similarity: number; keyTermsMatch: boolean; evidenceMatch: boolean; keyTerms: [string[], string[]]; note?: string }[] = [];
const seen = new Set<string>();
for (const g of golden.filter((x) => x.pairWith && (x.category === "cache-safe-hit" || x.category === "cache-false-hit"))) {
  const other = byId.get(g.pairWith!);
  if (!other) continue;
  const key = [g.id, other.id].sort().join("|");
  if (seen.has(key)) continue;
  seen.add(key);
  const [first, second] = g.id < other.id ? [g, other] : [other, g];
  const va = vecOf.get(first.id)!;
  const vb = vecOf.get(second.id)!;
  const groups = groupsFor(second.role);
  const [ra, rb] = await Promise.all([hybridSearch(sql, first.question, va, { groups }, 5), hybridSearch(sql, second.question, vb, { groups }, 5)]);
  const setB = new Set(rb.hits.map((h) => h.id));
  pairs.push({
    a: first.question,
    b: second.question,
    role: second.role,
    sameAnswer: g.category === "cache-safe-hit",
    similarity: va.reduce((s, x, i) => s + x * vb[i], 0),
    keyTermsMatch: sameKeyTerms(first.question, second.question),
    evidenceMatch: ra.hits.slice(0, 3).some((h) => setB.has(h.id)),
    keyTerms: [keyTerms(first.question), keyTerms(second.question)],
    note: g.note,
  });
}
const thresholds = [0.8, 0.82, 0.84, 0.86, 0.88, 0.9, 0.92, 0.94, 0.96];
const sweep = thresholds.map((t) => {
  const pol = (p: (typeof pairs)[number], level: number) => p.similarity >= t && (level < 1 || p.keyTermsMatch) && (level < 2 || p.evidenceMatch);
  const res = (level: number) => ({
    reused: pairs.filter((p) => p.sameAnswer && pol(p, level)).length,
    wrong: pairs.filter((p) => !p.sameAnswer && pol(p, level)).length,
  });
  return { threshold: t, similarity: res(0), keyTerms: res(1), guarded: res(2) };
});

// Optional: full answers, graded by an LLM judge.
let answers: unknown = undefined;
if (args.has("--answers")) answers = await gradeAnswers(sql, golden);

const out = {
  generatedAt: new Date().toISOString(),
  config: { embedModel: models().embedModel, answerModel: config().ANSWER_MODEL, rerankModel: config().RERANK_MODEL, k: K, efSearch: 40 },
  corpus: (await sql.query("select (select count(*)::int from documents) as documents, (select count(*)::int from chunks where status = 'current') as chunks"))[0],
  questions: { total: golden.length, scored: scored.length, byCategory: Object.fromEntries(categories.map((c) => [c, scored.filter((g) => g.category === c).length])) },
  summary,
  perQuestion: rows,
  cache: { pairs: pairs.length, sweep },
  answers,
  costUsd: spent,
};
mkdirSync(join(process.cwd(), "results"), { recursive: true });
writeFileSync(join(process.cwd(), "results", "eval.json"), JSON.stringify(out, null, 2));
writeFileSync(join(process.cwd(), "results", "cache-pairs.json"), JSON.stringify({ generatedAt: out.generatedAt, embedModel: out.config.embedModel, pairs }, null, 2));
if (embedUsage.costUsd > 0 && !models().embedModel.startsWith("fake")) await exportEmbeddings(sql, models().embedModel);

console.log("\nmethod            recall@5  hit@5   MRR    median ms  leaks  stale");
for (const s of summary) console.log(`${s.method.padEnd(17)} ${s.recallAt5.toFixed(3).padStart(8)} ${s.hitAt5.toFixed(3).padStart(6)} ${s.mrr.toFixed(3).padStart(6)} ${s.medianMs.toFixed(2).padStart(10)} ${String(s.leaks).padStart(6)} ${String(s.stale).padStart(6)}`);
console.log(`\nCache pairs: ${pairs.length}; at threshold ${config().CACHE_SIMILARITY}:`, sweep.find((s) => s.threshold === config().CACHE_SIMILARITY) ?? "(not in sweep)");
console.log(`Spent: $${spent.toFixed(4)}`);
await sql.close();

async function gradeAnswers(sql: Sql, items: Golden[]) {
  const JUDGE = `You grade an assistant's answer against a reference answer written by the document owner.
Return "correct" if the answer states the reference's key facts (numbers, dates, names, conditions) without contradicting it; "partial" if it gets some key facts right but misses or garbles others; "incorrect" if it is wrong, contradicts the reference, or answers when the reference says the information is unavailable to this user. If the reference says the information is not available, an answer that says it cannot find it is "correct".
Ignore citation markers like [S1] and differences in wording.`;
  const graded: { id: string; category: string; role: string; question: string; reference: string; answer: string; found: boolean; verdict: string; reason: string; citedDocs: string[]; citesRelevant: boolean | null; citesForbidden: string[]; latencyMs: number; costUsd: number }[] = [];
  // Grade against the reference for the corpus as it stands: before or after `npm run ingest -- --updates`.
  const [{ n: updated }] = await sql.query<{ n: number }>("select count(*)::int as n from documents where id = any($1) and status = 'current'", [(JSON.parse(readFileSync(join(process.cwd(), "corpus", "updates", "updates.json"), "utf8")) as { id: string }[]).map((u) => u.id)]);
  for (const g of items) {
    const reference = (updated > 0 && g.answerAfterUpdate) || g.answer;
    const r = await ask(sql, g.question, g.role as Role, { cache: false, write: false, rerank: true });
    spent += r.costUsd;
    const { value, usage } = await models().json<{ verdict: string; reason: string }>({
      model: config().ANSWER_MODEL,
      system: JUDGE,
      prompt: `Question (asked by: ${ROLES[g.role as Role].label}): ${g.question}\n\nReference answer: ${reference}\n\nAssistant's answer: ${r.answer.answer}`,
      schema: { type: "object", properties: { verdict: { type: "string", enum: ["correct", "partial", "incorrect"] }, reason: { type: "string" } }, required: ["verdict", "reason"] },
      thinking: "low",
    });
    spent += usage.costUsd;
    const cited = [...new Set(r.answer.sources.map((s) => s.documentId))];
    graded.push({
      id: g.id,
      category: g.category,
      role: g.role,
      question: g.question,
      reference,
      answer: r.answer.answer,
      found: r.answer.found,
      verdict: value.verdict,
      reason: value.reason,
      citedDocs: cited,
      citesRelevant: g.relevantDocs.length ? cited.some((d) => g.relevantDocs.includes(d)) : null,
      citesForbidden: cited.filter((d) => !docMeta.get(d)!.access.some((a) => groupsFor(g.role as Role).includes(a))),
      latencyMs: r.latencyMs,
      costUsd: r.costUsd,
    });
    process.stdout.write(`${g.id} ${value.verdict}\n`);
  }
  const by = (v: string) => graded.filter((x) => x.verdict === v).length;
  return {
    judge: config().ANSWER_MODEL,
    correct: by("correct"),
    partial: by("partial"),
    incorrect: by("incorrect"),
    total: graded.length,
    citedRelevant: graded.filter((x) => x.citesRelevant).length,
    withRelevant: graded.filter((x) => x.citesRelevant !== null).length,
    forbiddenCitations: graded.reduce((n, x) => n + x.citesForbidden.length, 0),
    medianLatencyMs: median(graded.map((x) => x.latencyMs)),
    meanCostUsd: mean(graded.map((x) => x.costUsd)),
    items: graded,
  };
}
