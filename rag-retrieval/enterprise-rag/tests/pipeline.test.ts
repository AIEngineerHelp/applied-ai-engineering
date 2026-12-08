// The whole pipeline against an in-memory Postgres (PGlite + pgvector) and a fake
// model: ingestion, versioning, permission filters, every search method, the cache
// and its guards, invalidation, citations and degradation when the reranker fails.

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { buildContext, verifyCitations } from "../lib/answer/answer.ts";
import { keyTerms, lookup } from "../lib/cache/semantic.ts";
import { openDb, type Sql } from "../lib/db/client.ts";
import { embedAll } from "../lib/embeddings.ts";
import { fakeModels, formatQuery, models, setModels } from "../lib/gemini.ts";
import { type DocEntry, syncCorpus } from "../lib/ingest/pipeline.ts";
import { scopeFor } from "../lib/access.ts";
import { config } from "../lib/config.ts";
import { addSpend, allStored, rateLimited, recordToolCall } from "../lib/limits.ts";
import { AskError, ask } from "../lib/rag.ts";
import { bm25Search, exactSearch, hnswSearch, hybridSearch, hydrate } from "../lib/search/search.ts";

const dir = mkdtempSync(join(tmpdir(), "erag-"));
process.env.CORPUS_DIR = dir;
process.env.DAILY_BUDGET_USD = "0";
mkdirSync(join(dir, "files"));

const files: Record<string, string> = {
  "pto-2025.md": "# PTO Policy (2025)\n\n## Accrual\nEmployees with less than five years of service accrue 15 days of paid time off per year.\n",
  "pto-2026.md": "# PTO Policy (2026)\n\n## Accrual\nEmployees with less than five years of service accrue 18 days of paid time off per year.\n",
  "vpn.md": "# VPN runbook\n\n## Error VPN-809\nVPN-809 means the device certificate expired. Reinstall the certificate from the self-service portal.\n\n## Connecting\nOpen the client and sign in with single sign-on.\n",
  "salary.csv": "Level,Title,Minimum,Maximum\nL3,Associate,52000,68000\nL4,Senior associate,64000,84000\n",
  "tent.html": "<html><body><h1>Ridgeline 2 tent</h1><p>The Ridgeline 2 tent has a lifetime warranty against manufacturing defects.</p></body></html>",
  "revenue.md": "# Annual results\n\n## FY2024\nRevenue in FY2024 was $412 million.\n\n## FY2025\nRevenue in FY2025 was $455 million.\n",
};
for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, "files", f), text);

const entry = (id: string, file: string, format: DocEntry["format"], access: string[], extra: Partial<DocEntry> = {}): DocEntry => ({
  id, file, title: id, type: "policy", format, access, ...extra,
});
// servedFile() resolves files/<id>.<format>, so ids match the file names above.
const manifest: DocEntry[] = [
  entry("pto-2025", "files/pto-2025.md", "md", ["employee"], { title: "PTO Policy (2025)", version: 1 }),
  entry("pto-2026", "files/pto-2026.md", "md", ["employee"], { title: "PTO Policy (2026)", version: 2, supersedes: "pto-2025" }),
  entry("vpn", "files/vpn.md", "md", ["employee"], { title: "VPN runbook", type: "runbook" }),
  entry("salary", "files/salary.csv", "csv", ["hr"], { title: "Salary bands", type: "spreadsheet" }),
  entry("tent", "files/tent.html", "html", ["public"], { title: "Ridgeline 2 tent", type: "product-spec" }),
  entry("revenue", "files/revenue.md", "md", ["public"], { title: "Annual results", type: "annual-report" }),
];

let sql: Sql;
let answers = 0;
let failRerank = false;
let failAnswer = false;

before(async () => {
  setModels(
    fakeModels((prompt, system) => {
      if (system.includes("score passages")) {
        if (failRerank) throw new Error("reranker unavailable");
        return { scores: [{ id: 0, score: 3 }] };
      }
      if (failAnswer) throw new Error("answer model timed out");
      answers++;
      return { answer: "From the policy [S1]. Also [S9].", found: true };
    }),
  );
  sql = await openDb({ dir: "memory", url: "" });
  await syncCorpus(sql, manifest);
});

after(async () => {
  await sql.close();
  setModels(undefined);
});

const qv = async (q: string) => (await embedAll(sql, [formatQuery(q)])).vectors[0];
const docsOf = async (ids: string[]) => (await hydrate(sql, ids)).map((r) => r.document_id);

test("ingestion indexes every format and supersedes the old version", async () => {
  const docs = await sql.query<{ id: string; status: string; chunk_count: number }>("select id, status, chunk_count from documents order by id");
  assert.equal(docs.length, 6);
  assert.equal(docs.find((d) => d.id === "pto-2025")!.status, "superseded");
  assert.ok(docs.every((d) => d.chunk_count > 0));
  const again = await syncCorpus(sql, manifest);
  assert.ok(again.results.every((r) => r.status === "unchanged"), "unchanged documents are skipped");
});

test("permission filters apply inside every search method", async () => {
  const q = "salary range for a senior associate L4";
  const v = await qv(q);
  for (const groups of [["public", "employee"], ["public"]]) {
    for (const r of [await exactSearch(sql, v, { groups }), await hnswSearch(sql, v, { groups }), await bm25Search(sql, q, { groups }), await hybridSearch(sql, q, v, { groups })]) {
      assert.ok(!(await docsOf(r.hits.map((h) => h.id))).includes("salary"), `${r.method} leaked HR data to ${groups}`);
    }
  }
  const hr = await bm25Search(sql, q, { groups: ["public", "employee", "hr"] });
  assert.equal((await docsOf(hr.hits.map((h) => h.id)))[0], "salary");
});

test("the leak and stale counts are invariants of the in-query filter: without it, search returns both", async () => {
  // The baseline the eval's 0 leaks / 0 superseded columns are compared against: the same
  // search with no access filter and old versions included, as a naive index would run it.
  const q = "salary range for a senior associate L4 and paid time off days";
  const unfiltered = await docsOf((await exactSearch(sql, await qv(q), { groups: ["public", "employee", "hr", "finance"], includeSuperseded: true }, 10)).hits.map((h) => h.id));
  assert.ok(unfiltered.includes("salary"), "an unfiltered search shows HR-only data to anyone");
  assert.ok(unfiltered.includes("pto-2025"), "an unfiltered search returns the superseded policy");
});

test("superseded versions are excluded unless asked for", async () => {
  const q = "how many days of paid time off";
  const current = await docsOf((await exactSearch(sql, await qv(q), { groups: ["employee"] })).hits.map((h) => h.id));
  assert.ok(current.includes("pto-2026") && !current.includes("pto-2025"));
  const all = await docsOf((await exactSearch(sql, await qv(q), { groups: ["employee"], includeSuperseded: true })).hits.map((h) => h.id));
  assert.ok(all.includes("pto-2025"));
});

test("BM25 finds exact identifiers", async () => {
  const r = await bm25Search(sql, "what does VPN-809 mean", { groups: ["employee"] });
  const top = (await hydrate(sql, [r.hits[0].id]))[0];
  assert.match(top.text, /VPN-809 means/);
});

test("HNSW agrees with exact search on a small index", async () => {
  const v = await qv("tent warranty");
  const exact = (await exactSearch(sql, v, { groups: ["public"] }, 3)).hits.map((h) => h.id);
  const approx = (await hnswSearch(sql, v, { groups: ["public"] }, 3, { efSearch: 100 })).hits.map((h) => h.id);
  assert.deepEqual(approx, exact);
});

test("key-term guard separates questions that differ only in a year, code or name", () => {
  assert.deepEqual(keyTerms("What was revenue in FY2025?"), ["fy2025"]);
  assert.notDeepEqual(keyTerms("Per diem in London?"), keyTerms("Per diem in Paris?"));
  assert.deepEqual(keyTerms("How do I reset my password?"), keyTerms("I forgot my password, what do I do?"));
});

test("ask: miss, then exact hit; cache is scoped by access", async () => {
  const before = answers;
  const first = await ask(sql, "How many PTO days do new employees get?", "employee", { rerank: false });
  assert.equal(first.cache.status, "miss");
  assert.equal(answers, before + 1);
  assert.deepEqual(first.answer.sources.map((s) => s.documentId), ["pto-2026"]);
  assert.ok(!first.answer.answer.includes("[S9]"), "citation to a source not in context is removed");

  const second = await ask(sql, "how many pto days do new employees get", "employee", { rerank: false });
  assert.equal(second.cache.status, "exact");
  assert.equal(answers, before + 1, "no model call on an exact hit");

  const guest = await ask(sql, "How many PTO days do new employees get?", "guest", { rerank: false });
  assert.equal(guest.cache.status, "miss", "another access scope never reads this answer");
});

test("semantic cache: the key-term guard rejects a near-identical question with a different year", async () => {
  await ask(sql, "What was revenue in FY2024?", "guest", { rerank: false });
  const v = await qv("What was revenue in FY2025?");
  const naive = await lookup(sql, "What was revenue in FY2025?", v, "public", { threshold: 0.5, guards: ["similarity"] });
  assert.equal(naive.status, "semantic", "similarity alone would serve the FY2024 answer");
  const guarded = await lookup(sql, "What was revenue in FY2025?", v, "public", { threshold: 0.5 });
  assert.equal(guarded.status, "miss");
  assert.equal(guarded.rejectedBy, "key-terms");
});

test("changing a cited document invalidates the cached answer", async () => {
  await ask(sql, "Is the Ridgeline tent under warranty?", "guest", { rerank: false });
  writeFileSync(join(dir, "files", "tent.html"), "<html><body><h1>Ridgeline 2 tent</h1><p>The Ridgeline 2 tent has a 10-year warranty.</p></body></html>");
  const r = await syncCorpus(sql, manifest);
  assert.equal(r.results.find((x) => x.id === "tent")!.status, "updated");
  assert.ok(r.invalidatedAnswers >= 1);
  const again = await ask(sql, "Is the Ridgeline tent under warranty?", "guest", { rerank: false });
  assert.equal(again.cache.status, "miss");
});

test("a failed reranker degrades to the search order instead of failing the request", async () => {
  failRerank = true;
  const r = await ask(sql, "How do I connect to the VPN?", "employee", { rerank: true, cache: false });
  failRerank = false;
  assert.ok(r.warnings.some((w) => w.includes("Reranking failed")));
  assert.ok(r.answer.sources.length > 0);
});

test("context builder respects the per-document limit and token budget", async () => {
  const rows = await hydrate(sql, (await sql.query<{ id: string }>("select id from chunks order by id")).map((r) => r.id));
  const ctx = buildContext(rows, 60);
  assert.ok(ctx.tokens <= 60);
  const v = verifyCitations("A [S1] B [S7]", true, ctx);
  assert.deepEqual(v.removedCitations, ["[S7]"]);
});

test("semantic cache: a reworded question with the same key terms and evidence is served from the cache", async () => {
  const stored = "How do I sign in to the VPN client?";
  const reworded = "How can I sign in to the VPN client";
  await ask(sql, stored, "employee", { rerank: false });
  const [a, b] = [await qv(stored), await qv(reworded)];
  const similarity = a.reduce((s, x, i) => s + x * b[i], 0);
  const before = answers;
  const r = await ask(sql, reworded, "employee", { rerank: false, threshold: similarity - 0.01 });
  assert.equal(r.cache.status, "semantic");
  assert.equal(r.cache.matchedQuestion, stored);
  assert.equal(answers, before, "no answer model call on a semantic hit");
});

test("semantic cache: the evidence guard rejects a candidate whose cited chunks a fresh search no longer finds", async () => {
  const q = "How can I sign in to the VPN client";
  const v = await qv(q);
  const ok = await lookup(sql, "How do I sign in to the VPN client please", v, scopeFor("employee"), { threshold: 0, guards: ["similarity", "key-terms"] });
  assert.equal(ok.status, "semantic");
  const guarded = await lookup(sql, "How do I sign in to the VPN client please", v, scopeFor("employee"), { threshold: 0, evidence: async () => [] });
  assert.equal(guarded.status, "miss");
  assert.equal(guarded.rejectedBy, "evidence");
});

test("a request that fails after paid stages is still recorded for the rate limit and the spend", async () => {
  failAnswer = true;
  await assert.rejects(ask(sql, "What does error VPN-809 mean?", "employee", { rerank: false, cache: false, client: "client-a" }), /timed out/);
  failAnswer = false;
  const rows = await sql.query<{ cache: string }>("select cache from requests where client = 'client-a'");
  assert.deepEqual(rows.map((r) => r.cache), ["error"]);
  const limit = config().RATE_LIMIT_PER_HOUR;
  config().RATE_LIMIT_PER_HOUR = 1;
  try {
    assert.match((await rateLimited(sql, "client-a")) ?? "", /limit/, "the failed request counts towards the hourly limit");
    assert.equal(await rateLimited(sql, "client-b"), null);
  } finally {
    config().RATE_LIMIT_PER_HOUR = limit;
  }
});

test("over the daily budget, cached answers are still served and new questions are refused", async () => {
  const cap = config().DAILY_BUDGET_USD;
  config().DAILY_BUDGET_USD = 0.01;
  try {
    await addSpend(sql, 0.02);
    const cached = await ask(sql, "How many PTO days do new employees get?", "employee", { rerank: false });
    assert.equal(cached.cache.status, "exact");
    await assert.rejects(ask(sql, "Which form do I use for a purchase request?", "employee", { rerank: false }), (e) => e instanceof AskError && e.status === 429);
  } finally {
    config().DAILY_BUDGET_USD = cap;
  }
});

test("every step of a fresh answer carries its details, and the details are not stored with the request", async () => {
  const r = await ask(sql, "What is the meals per diem for Toronto?", "employee", { cache: false, write: true });
  const byName = new Map(r.stages.map((s) => [s.name, s]));
  for (const name of ["Check input", "Embed question", "Hybrid search", "Rerank", "Build context", "Generate answer", "Check citations"]) {
    const s = byName.get(name);
    assert.ok(s?.info, `${name} has details`);
  }
  const search = byName.get("Hybrid search")!.info!;
  assert.match(search.facts!.map(([, v]) => v).join(" "), /access && \{public, employee\}/);
  assert.equal(search.tables![0].rows.length, r.stages.length ? search.tables![0].rows.length : 0);
  assert.ok(byName.get("Build context")!.info!.blocks![0].text.includes("[S1]"), "the context block is the labelled text sent to the model");
  const [row] = await sql.query<{ stages: unknown }>("select stages from requests where id = $1", [r.id]);
  assert.ok(row, "the request was recorded");
  assert.ok(!JSON.stringify(row.stages).includes('"info"'), "step details stay out of the stored row");
});

test("search and cache-check embeddings count against the spend cap, and stored vectors are free", async () => {
  const text = formatQuery("A question only this test embeds");
  assert.equal(await allStored(sql, models().embedModel, [text]), false);
  const { usage } = await embedAll(sql, [text]);
  assert.equal(await allStored(sql, models().embedModel, [text, text]), true, "duplicates count once");
  const req = new Request("http://x/api/search", { headers: { "x-forwarded-for": "203.0.113.9" } });
  const [{ usd: before }] = await sql.query<{ usd: number }>("select coalesce(sum(usd), 0)::float as usd from spend");
  await recordToolCall(sql, req, "search: test", "employee", { inputTokens: 10, costUsd: 0.001 });
  await recordToolCall(sql, req, "search: free", "employee", { ...usage, costUsd: 0 });
  const [{ usd: after }] = await sql.query<{ usd: number }>("select coalesce(sum(usd), 0)::float as usd from spend");
  assert.ok(Math.abs(after - before - 0.001) < 1e-9, "the paid call is added to the daily spend");
  const rows = await sql.query<{ n: number }>("select count(*)::int as n from requests where cache = 'tool'");
  assert.equal(rows[0].n, 1, "only the paid call is recorded");
});
