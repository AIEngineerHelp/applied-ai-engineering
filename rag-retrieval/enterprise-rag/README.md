# Enterprise RAG, end to end: a company's documents, permission-aware search and a semantic cache

> *"A company has policies, an employee handbook, annual reports, spreadsheets and contracts. How would you design a RAG system over them, with semantic caching?"*

This is a common AI-engineering interview question. This example answers it with working software rather than a whiteboard. **Fernhill Knowledge** is a production-shaped question-answering app over 45 documents of a fictional outdoor-gear company, Fernhill Outfitters. The documents come in five formats:

- policies in Word;
- a handbook, annual reports and board minutes in PDF;
- press releases and product pages in HTML;
- runbooks and FAQs in Markdown;
- budgets, salary bands and rate tables in CSV.

Every stage of a real system is implemented and visible:

| Stage | What it does here |
| --- | --- |
| Parse | Five formats become one block structure. In PDFs, headings are recovered from font size and tables from column positions. |
| Chunk | Chunks follow the author's sections. Tables stay whole and repeat their header. FAQs get one question per chunk. The title and section path are prepended before embedding. |
| Enrich | Every chunk carries its document type, department, access groups, version and effective date. |
| Index | Postgres with pgvector holds the HNSW vector index, a full-text index, BM25 statistics, and the access and version columns, all in one database. |
| Search | Exact vector search, HNSW (strict and iterative scans), BM25 and hybrid (RRF), all filtered by the user's permissions inside the SQL query. |
| Rerank | A small model scores the top 20 chunks and keeps the 8 most useful. |
| Answer | A labelled context goes to the model. It cites `[S#]` inline, code checks every citation, and each citation links to the original file. |
| Cache | Two layers: exact match, then semantic. The semantic layer works within the same access scope only and requires the key terms to match and the evidence to be the same. Cached answers are invalidated when a cited document changes. |
| Versions | New policy versions supersede old ones, and updating a document invalidates the answers that cited it. |
| Operate | Per-request traces, token and cost accounting, rate limits, a daily spend cap, bounded retries and graceful degradation. |
| Evaluate | An 80-question golden set covers identifiers, paraphrases, tables, versions, permissions, cross-document questions and cache pairs. |

**Status (2026-11-19):** built, tested and measured with real Gemini embeddings and answers (see [What we measured](#what-we-measured)). Live demo: **https://enterprise-rag-woad.vercel.app** (Vercel and Neon Postgres). Every document is fictional and the role picker is a demo switch, not sign-in (see [Limitations](#limitations)).

## The app

Run it locally (see [Run it](#run-it)) and open http://127.0.0.1:4332. A picker at the top right lets you act as one of six people (a stand-in for sign-in, not real authentication): a guest, a store associate, someone in HR, finance, sales, or the COO. Each can read different documents, and everything in the app follows those permissions.

| Page | What you learn |
| --- | --- |
| **Ask** | One question through every stage. You see the answer with citations, the cache decision, a timed trace of every stage with its cost, and the 20 chunks search found, marked by whether they went to the model and were cited. Example questions are grouped by the failure they test. |
| **Compare search** | One query through five search methods side by side. Each column shows how many of exact search's top 10 it recovers and its median latency. An `ef_search` slider and document-type filters reproduce how strict HNSW scans lose results under selective filters. |
| **Semantic cache** | Type two questions and see whether the cache would reuse the answer: similarity, key terms, and shared evidence. Labelled question pairs come with a threshold slider. The page also shows the live cache for your access scope, with a document-update demo that invalidates dependent answers. |
| **Documents** | Every document you may read, and for each one the chunks it became: section path, kind, tokens, page, and the exact text that was embedded. |
| **Evaluation** | The golden-set results: recall@5 and MRR by method and question type, permission leaks, superseded results, the cache threshold sweep, and graded answers when that evaluation has been run. |
| **Design** | The written answer to the interview question: requirements, both pipelines, handling per document type, the decisions and why, and what changes at scale. |

## How it works

```
INDEXING (when a document is added or changes)
  file ─► parse by format ─► chunk by structure ─► enrich (type, access, version, date)
       ─► embed "title | section | text" (stored by hash) ─► Postgres: HNSW + full text + BM25 stats
  unchanged documents are skipped by content hash; a new version supersedes the old one and
  invalidates every cached answer that cited it

ANSWERING (every question)
  user + access groups ─► exact cache ─(miss)─► embed question ─► hybrid search (HNSW + BM25 → RRF,
  filtered by access and version) ─► semantic cache (similar + same key terms + same evidence)
  ─(miss)─► rerank top 20 → 8 ─► build context (≤3 chunks per document, ~3,500 tokens)
  ─► generate with [S#] citations ─► check citations ─► store in cache (per access scope) ─► trace
```

### Parsing: each format loses something different

| Format | What survives | What this code does |
| --- | --- | --- |
| Markdown | Headings, lists, tables | Read directly with `marked`. Front matter becomes metadata. |
| HTML | Headings, tables | Parsed with `node-html-parser`. Navigation, scripts and styles are dropped. Pages are served back to readers as text, never as HTML. |
| DOCX | Heading styles, tables | Converted to HTML with `mammoth`, then the HTML path runs. |
| PDF | Nothing but positioned text | Lines are rebuilt from text positions with `unpdf` (pdf.js). The most common font size, by characters, on single-column lines is taken as body text. Clearly larger lines become headings at three levels. A line with wide gaps starts a table, whose column positions come from that line. Later lines are assigned to columns by x position. A small vertical gap means a wrapped cell; a slightly larger one means a new row. The letterhead and running footers are removed. |
| CSV | One table | Parsed with `csv-parse`. |

The PDF heuristics are tuned on the PDFs this example renders (`scripts/render.ts`). Real-world PDFs vary far more: scanned pages, multi-column layouts, tables with ruled cells. For those, production systems use layout models such as Docling, Unstructured or a cloud document AI service. The principle is the same: recover structure before chunking.

The PDFs and DOCX files are real binary files rendered from Markdown sources, so parsing is tested against actual formats. `npm run corpus:build` rebuilds them.

### Chunking: follow the author's structure

`lib/ingest/chunk.ts` applies one set of rules to every format:

1. A chunk never crosses a section heading.
2. Within a section, text is packed up to ~380 tokens (600 at most), cut between blocks, or between sentences when a block is too long.
3. A table is its own chunk. Long tables are split into row groups of up to ~380 tokens, and each group repeats the header row. Without its header, "85" in a per-diem table is meaningless.
4. Small neighbouring sections under one parent are merged. FAQ entries never are, because each entry is a complete answer.
5. The document title, effective date and section path are prepended to the embedded text, for example `Paid Time Off Policy (2026) (effective 2026-01-01) › 4. PTO accrual › 4.2 Accrual tiers`.

The 45 documents produce **293 chunks** (286 current). The two update revisions add 17 more.

### One database

Postgres with pgvector holds documents, chunks, vectors, the full-text index, BM25 term statistics, permissions, versions, the answer cache, request traces and spend counters. A document and its chunks are replaced in one transaction, so a search never sees half a document. Locally the database is **PGlite** (Postgres 18 compiled to WebAssembly, with pgvector 0.8.7), so no Docker or server is needed. In production it is any Postgres with pgvector 0.8 or later; the hosted setup targets Neon.

### Four ways to search, one permission filter

All in plain SQL in `lib/search/search.ts`:

- **Exact:** sequential scan, ordered by cosine distance. This gives the true nearest neighbours and is the yardstick.
- **HNSW:** pgvector's graph index (`m = 16`, `ef_construction = 64`), with `hnsw.ef_search` set per query.
  - *Strict*: filters are applied after the graph walk.
  - *Iterative* (pgvector 0.8, `hnsw.iterative_scan = relaxed_order`): the walk continues until enough rows pass the filter.
- **BM25:** Postgres's full-text index finds candidate chunks, then BM25 (k1 = 1.2, b = 0.75) is computed in SQL from the document frequencies that ingestion stores in `term_stats`. Postgres's own `ts_rank` has no IDF component. For a production keyword engine, look at ParadeDB `pg_search` or Timescale `pg_textsearch`.
- **Hybrid:** HNSW and BM25, top 40 each, fused with Reciprocal Rank Fusion (k = 60).

Every method filters on `access && user_groups` and `status = 'current'` inside the query, before ranking. Text a user may not read never reaches the prompt, the cache or the retrieved-chunk list. The document list hides restricted titles too, because a title like "Project Kestrel acquisition memo" can itself be confidential.

**A planner trap found while building this:** with a selective filter, Postgres skipped the HNSW index entirely. It used the GIN permissions index plus a sort, which is an exact search in disguise. That is fast at 300 chunks and slow at millions, and it hid the strict-scan problem. `hnswSearch` therefore disables bitmap scans so the measured method really is HNSW. Check `EXPLAIN` on your own filtered vector queries.

### The semantic cache

`lib/cache/semantic.ts`. A cache hit skips the reranker and the answer model, which account for most of the cost and seconds of latency.

1. **Exact layer.** The same normalized question from someone with the same access groups gets the stored answer, with no model call at all.
2. **Semantic layer.** The nearest stored question within the same access scope is found by HNSW over question embeddings. It is reused only if all three checks pass:
   - its similarity is at least `CACHE_SIMILARITY` (default 0.90);
   - the **key terms** match: numbers, years, identifiers like `FY2025` or `VPN-809`, and capitalised names. "Revenue in FY2024" and "revenue in FY2025" are nearly identical to an embedding model and have different answers;
   - a fresh search for the new question finds **the same evidence**: at least one chunk the cached answer cited must be in its top 5.
3. **Invalidation.** Each entry stores the documents and chunks it cited. Changing, superseding or deleting a document invalidates every dependent answer in the same step. Entries also expire after `CACHE_TTL_HOURS`. "Not found" answers expire after one hour.

The scope rule matters more than the threshold. An answer built from HR-only salary bands is stored under the HR scope and can never be served to an employee, however similar the question.

### Answers and citations

The context builder (`lib/answer/answer.ts`) keeps at most three chunks per document within ~3,500 tokens. It labels each chunk `[S1]`, `[S2]`, ... with its title, section, version, effective date and page. The model, `gemini-3.8-flash` with structured JSON output, must:

- cite every statement;
- prefer the latest version when sources conflict;
- say plainly when the sources do not contain the answer.

It is never told that other documents exist, so a refusal cannot reveal that a restricted document does. Code then removes citations to labels that were not in the context, and marks an answer without citations as unsupported.

### Operating it

- **Trace:** every request stores its stages, timings, tokens and cost in `requests`. The Ask page shows them.
- **Limits:** questions per client per hour (the client is a salted hash of the IP address); a daily USD budget checked before any paid call (cached answers still work after it is spent); and a cap on question length. A request that fails after paid calls (say the answer model times out after the embedding and reranking were paid for) is still recorded, with `cache = 'error'`, so its cost reaches the daily spend and it counts towards the hourly limit. The budget is check-then-spend: requests that start together can all pass the check, so the cap can be overshot by a few requests.
- **Cross-site requests:** every POST route (`/api/ask`, `/api/search`, `/api/cache/test`, `/api/admin`) requires a JSON body and refuses a cross-site `Origin` or `Sec-Fetch-Site` (`guardPost` in `lib/http.ts`). Without it, any web page a developer visits could post to the local app, where admin actions are open, and re-ingest documents or send paid questions.
- **Failures:** model calls have timeouts and up to 4 attempts with exponential backoff and jitter, on HTTP 429, 5xx and timeouts only. A failed reranker degrades to the search order instead of failing the request.
- **Embeddings are bought once:** vectors are stored by `(model, sha256(text))`. Re-ingesting unchanged text, or asking a question asked before, costs nothing. `data/embeddings/<model>.bin` (float16) is committed, so anyone can rebuild the index without an API key.

## The document collection

Every document is original and written for this example; Fernhill Outfitters is fictional. See [`corpus/README.md`](corpus/README.md) for the full list, the access model and the traps built into the documents:

| Trap | Examples |
| --- | --- |
| Superseded versions | PTO policy 2025 vs 2026; London office address; restated Q3 operating income |
| Exact identifiers | `VPN-809`, `T-114`, `FH-TR-220`, `POL-HR-030`, form `GH-1` |
| Vocabulary mismatch | "time off when my baby arrives", "work from Lisbon for a month", "laptop in a taxi" |
| Facts only in tables | segment revenue, per-diem rates, plan deductibles, salary bands |
| Restricted facts | salary bands (HR), acquisition codename (leadership), discount authority (sales), department budgets (finance) |
| Cache pairs | 8 pairs that look alike with different answers, and 8 rewordings with the same answer |

`corpus/golden.json` holds 80 questions. Each records the asking role, its category, the relevant documents and a reference answer checked against the documents.

## Run it

Requirements: Node.js 22.12 or later. Run everything from this directory, `rag-retrieval/enterprise-rag/`.

```bash
npm ci
cp .env.example .env            # add GEMINI_API_KEY to ingest new text and generate answers
npm test                        # 27 tests: parsers, chunker, every search method, permissions, cache, invalidation, limits, cross-site guard (offline)
npm run check && npm run lint
npm run ingest                  # builds the index in .data/pglite (uses stored vectors when present)
npm run dev                     # http://127.0.0.1:4332
```

**Without an API key**, `OFFLINE_MODELS=1 EMBED_MODEL=fake-hash npm run ingest` and then `OFFLINE_MODELS=1 EMBED_MODEL=fake-hash npm run dev` run the whole app with a deterministic fake model. Search, permissions, the cache and the UI all work. The vectors only capture shared words, though, and every answer is a placeholder, so never read results from this mode.

Other commands:

| Command | What it does |
| --- | --- |
| `npm run corpus:build` | Re-renders `corpus/files/` from `corpus/source/` (PDF and DOCX from Markdown). |
| `npm run ingest -- --updates` | Applies the two document updates (travel policy v4, corrected Q3 release) and invalidates dependent cached answers. `--reset` restores the originals. The Semantic cache page has the same buttons when run locally. |
| `npm run eval` | Retrieval for every method, permission and freshness checks, and cache-pair analysis. Writes `results/eval.json` and `results/cache-pairs.json`. Embeds only golden questions not stored yet. |
| `npm run eval -- --rerank` | Adds hybrid + rerank (paid, about $0.21 measured). |
| `npm run eval -- --answers` | Generates and grades every golden answer with an LLM judge (paid; with `--rerank`, about $0.60 measured). |
| `npm run build && npm start` | Production build on port 4332. |

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | (none) | Embedding new text and questions, reranking, answering |
| `DATABASE_URL` | (none: PGlite) | Any Postgres with pgvector ≥ 0.8 |
| `EMBED_MODEL` | `gemini-embedding-2` | 768 dimensions; task prefixes in the text, as the model requires |
| `ANSWER_MODEL` | `gemini-3.8-flash` | Answers and the evaluation judge |
| `RERANK_MODEL` | `gemini-3.5-flash-lite` | Reranking |
| `CACHE_SIMILARITY` | `0.90` | Minimum cosine similarity for a semantic candidate |
| `CACHE_TTL_HOURS` | `168` | Expiry for cached answers |
| `RATE_LIMIT_PER_HOUR` | `30` | Paid requests (questions, and searches or cache checks that need a new embedding) per client per hour |
| `DAILY_BUDGET_USD` | `2` | Spend cap across all users and pages |
| `RATE_LIMIT_SALT` | `enterprise-rag` | Salt for the hashed client IP; set a random value in a deployment |
| `MAX_QUESTION_CHARS` | `400` | Question length cap |
| `ADMIN_TOKEN` | (none) | Enables document-update and cache admin actions in a deployment; locally they are on without it |

### Deploy

The live demo runs on Vercel with a Neon Postgres database (pgvector is built in). From this directory:

```bash
vercel link --project enterprise-rag
vercel integration add neon --name enterprise-rag-db --no-env-pull   # sets DATABASE_URL
vercel env add GEMINI_API_KEY production --sensitive
vercel env add RATE_LIMIT_SALT production --sensitive              # any random string
# Load the corpus into the new database from the committed vectors (no model calls):
DATABASE_URL='<the Neon URL>' GEMINI_API_KEY=invalid npm run migrate
DATABASE_URL='<the Neon URL>' GEMINI_API_KEY=invalid npm run ingest
vercel deploy --prod
```

Leave `ADMIN_TOKEN` unset, so the document-update and cache-reset actions stay off. Every new question a visitor asks is a paid Gemini call, about half a cent; the hourly limit per visitor and the daily cap bound the total. Cached answers keep working after the cap is reached.

### Models and costs

Standard Gemini API prices, checked on 2026-11-10:

| Model | Input | Output (incl. thinking) |
| --- | --- | --- |
| gemini-embedding-2 | $0.20 / 1M tokens | — |
| gemini-3.8-flash | $0.75 / 1M tokens (until 2026-12-31) | $3.75 / 1M tokens |
| gemini-3.5-flash-lite | $0.30 / 1M tokens | $2.50 / 1M tokens |

Embedding the whole corpus cost $0.013, paid once. A fresh answer (rerank plus generation) cost $0.0043 on average across the 80 golden questions. Cached answers cost nothing. The trace on the Ask page shows the measured cost of each request.

## What we measured

Measured on 2026-11-14 with `gemini-embedding-2` (768 dimensions), `gemini-3.5-flash-lite` for reranking and `gemini-3.8-flash` for answers and judging, over 45 documents (286 current chunks), before the document updates were applied. The full results are in `results/eval.json` and on the app's Evaluation page. Total spend for these runs, including one discarded grading run: $1.41.

**Retrieval.** 80 golden questions (74 with a relevant document); recall@5 and MRR are scored at the document level.

| Method | Recall@5 | Hit@5 | MRR | Median latency | Permission leaks (invariant) | Superseded results (invariant) |
| --- | --- | --- | --- | --- | --- | --- |
| Exact vector | 0.944 | 0.986 | 0.938 | 1.9 ms | 0 | 0 |
| HNSW (iterative) | 0.944 | 0.986 | 0.938 | 1.4 ms | 0 | 0 |
| HNSW (strict) | 0.944 | 0.986 | 0.938 | 1.0 ms | 0 | 0 |
| Keyword (BM25) | 0.851 | 0.932 | 0.852 | 8.5 ms | 0 | 0 |
| Hybrid (RRF) | 0.928 | 0.986 | 0.892 | 8.3 ms | 0 | 0 |
| Hybrid + rerank | **0.975** | **1.000** | **0.950** | 1.8 s | 0 | 0 |

By question type, the methods fail differently:
- **Exact identifiers** (`VPN-809`, form `PR-9`): BM25 1.00, vectors 0.88.
- **Reworded questions** ("laptop in a taxi"): vectors 1.00, BM25 0.29.
- **Hybrid** keeps BM25's identifiers (1.00) but loses some rewordings (0.69), because RRF lets keyword noise push down the right chunk.
- **The reranker** recovers both (1.00 and 1.00), at the cost of about 1.8 s and most of the per-answer cost.

The two zero columns are invariants checked, not performance measured. Every method filters on access and status inside the query, so a leak or a superseded chunk would mean a bug in the filter, and the eval confirms there is none. To see what the filter prevents, the test suite runs the same search without it and gets the HR-only salary bands and the superseded PTO policy back (`tests/pipeline.test.ts`).

HNSW matches exact search at this size, and strict and iterative scans score the same, because no golden question uses a selective filter at `ef_search = 40`. The strict-scan problem appears only with selective filters; the Compare page reproduces it, and the golden eval does not measure it.

**Answers.** All 80 golden questions were generated with no cache and graded by an LLM judge against the reference answer.

- 76 correct, 4 partial, 0 incorrect.
- 74 of 74 answers with a relevant document cite one; 0 citations to a document the asker may not read.
- Median 4.7 s per fresh answer; mean $0.0043.

The four partial answers each leave out one detail of the reference: the approvers for form PR-9, emailing security as well as calling, the approval band of a contract, and a 5-day replacement time. The first grading run flagged two permission answers as wrong. Both turned out to be mistakes in our reference answers, not leaks: the public annual report states the PTO tiers, and employees may see the separate 60-day whistleblower target. We corrected those references, and split three reference answers that described the corpus both before and after the update demo, before the run above.

**Semantic cache.** 16 labelled pairs: 8 that look alike but have different answers, 8 rewordings with the same answer.

| Threshold | Similarity only | + key terms | + same evidence |
| --- | --- | --- | --- |
| 0.80 | 7 reused, 8 wrong | 7 reused, 1 wrong | 7 reused, 1 wrong |
| 0.88 | 5 reused, 8 wrong | 5 reused, 1 wrong | 5 reused, 1 wrong |
| **0.90 (default)** | **2 reused, 5 wrong** | **2 reused, 0 wrong** | **2 reused, 0 wrong** |
| 0.94 | 1 reused, 2 wrong | 1 reused, 0 wrong | 1 reused, 0 wrong |

What the numbers say:
- Similarity alone cannot separate the two kinds of pair. "Gross margin in Q2 FY2026" vs "Q3 FY2026" scores 0.950 and "revenue in FY2024" vs "FY2025" 0.937. A true rewording, "How do I request a new laptop?" vs "Where do I order a replacement computer?", scores only 0.825. A similarity-only cache at any useful threshold serves wrong answers.
- The key-term guard catches 7 of the 8 look-alike pairs.
- The eighth, "warranty on tents" vs "warranty on footwear", has no key terms, and both questions are answered from the same warranty document, so the evidence guard passes it too. Only the threshold stops it (it scores 0.897). That is why the default stays at 0.90 although 0.88 would reuse three more rewordings.
- The evidence guard changed no decision in this sweep: at every threshold it reuses and rejects the same pairs as the key-term guard. It is tested (`tests/pipeline.test.ts`), but these 16 pairs do not show it earning its place.
- The default of 0.90 was chosen with these same 16 pairs in view, 0.003 above the one look-alike pair the guards miss. "0 wrong at 0.90" is therefore an in-sample result, not a held-out one: new look-alike pairs that differ in a lower-case noun ("tents" vs "footwear") could score above 0.90 and be served the wrong answer.
- The guards also cost reuse: "401(k) match" vs "U.S. retirement plan" is a correct rewording that the key-term guard refuses.

Verified offline as well: 27 tests (parsers, chunk boundaries, permission filters in every search method and the unfiltered baseline, superseded versions, BM25 on identifiers, the cache layers including a semantic hit and an evidence-guard rejection, invalidation, citation checking, reranker fallback, the rate limit and daily budget, failed requests counted towards both, and the cross-site guard). All 45 documents parse, and the PDF tables checked by hand match their sources row for row. `EXPLAIN` exposed the planner trap described above; with the index forced, `ef_search = 10` and an FAQ-only filter, the strict scan returned fewer than 10 rows while the iterative scan returned 10.

## Limitations

- **Scale:** 293 chunks. At this size exact search takes milliseconds, so the latency differences between methods are small. The compare page shows recall and filter behaviour, not speed at scale.
- **The corpus is synthetic.** It was written to contain specific traps. Real document collections are messier: scanned PDFs, duplicates, contradictory drafts, and no golden set.
- **The PDF parser is heuristic** and tuned to the PDFs rendered here (see Parsing).
- **Key-term guard:** it only catches differences in numbers, identifiers and capitalised names. "Tents" versus "footwear" passes it, and passes the evidence guard too because one warranty document answers both; only the similarity threshold stops that pair (see [What we measured](#what-we-measured)).
- **Evidence guard in the pair analysis:** `npm run eval` approximates the cached answer's citations by the earlier question's top-3 search results. The live cache uses the actual citations.
- **No real sign-in:** the role picker stands in for single sign-on. In a deployment, groups must come from the identity provider, never from the browser.
- **Generated answers vary** between runs. Grade them with `--answers`, and read the judge's reasons, because LLM judges make mistakes.
- **The public demo lets anyone pick any role.** That is the point of the demo, and it is safe only because every document is fictional. With real documents the role must come from sign-in; anything the browser sends can be forged.
- **The demo stores the questions visitors ask** (with a salted hash of their IP address, for the hourly limit) in the request log. Do not type personal information into it.

## Sources

- pgvector: HNSW indexes, filtering and iterative index scans (0.8.0+). https://github.com/pgvector/pgvector
- Gemini API: embeddings (`gemini-embedding-2`, task prefixes, output dimensionality), models, structured output, thinking levels and pricing. https://ai.google.dev/gemini-api/docs
- PGlite and its pgvector extension. https://pglite.dev
- Y. Malkov, D. Yashunin, *Efficient and robust approximate nearest neighbor search using Hierarchical Navigable Small World graphs* (2018). https://arxiv.org/abs/1603.09320
- S. Robertson, H. Zaragoza, *The Probabilistic Relevance Framework: BM25 and Beyond* (2009).
- G. Cormack, C. Clarke, S. Büttcher, *Reciprocal Rank Fusion outperforms Condorcet and individual rank learning methods* (SIGIR 2009).
- Related examples in this repository: [chunking strategies](../chunking-strategies/), [biomedical hybrid search and reranking](../biomedical-search/), [context compression](../context-compression/), [prompt caching](../../production-deployment/prompt-caching/).

Community discussion: [RAG & Retrieval on AI Engineer Help](https://aiengineer.help/c/rag-retrieval/6).
