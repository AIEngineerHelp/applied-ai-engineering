import Link from "next/link";
import { PipelineDiagram } from "@/components/pipeline-diagram";
import { Card, Eyebrow, PageHeader } from "@/components/ui";

export const metadata = { title: "Design — Fernhill Knowledge" };

const DOC_TYPES: [string, string, string, string][] = [
  ["Policies", "DOCX, PDF", "One chunk per numbered section; tables whole. Policy number, version, effective date and owner as metadata.", "Two versions in force at once. Index both, mark the old one superseded, search current only."],
  ["Employee handbook", "PDF", "Sections recovered from font size; long sections packed to ~380 tokens at paragraph boundaries.", "Repeats numbers from policies. If they disagree, the policy is the source of truth: say so in the prompt and prefer the policy."],
  ["Annual and quarterly reports", "PDF, HTML", "Financial tables kept whole with their header; narrative by section. Fiscal year as metadata.", "FY2024 and FY2025 read alike to an embedding model. Year filters and key-term checks matter."],
  ["Spreadsheets", "CSV", "Row groups of up to ~380 tokens that repeat the header row, plus the sheet title.", "A cell without its column header (“85”) is meaningless to search and to the model."],
  ["Contracts", "DOCX", "One chunk per clause; parties and dates as metadata.", "Clause cross-references (“subject to 7.2”). Keep clause numbers in the text."],
  ["Board minutes, playbooks", "Markdown, PDF", "One chunk per agenda item or section.", "Restricted. Access is enforced in the query, and even titles are hidden from people without access."],
  ["Runbooks, FAQs", "Markdown", "FAQ: one question per chunk. Runbooks: one chunk per procedure or error.", "Error codes and form names: keyword search finds them, embeddings blur them."],
  ["Customer pages, product specs", "HTML", "Navigation and scripts dropped; spec tables whole.", "SKUs and model names again favour keyword search."],
];

const DECISIONS: [string, string][] = [
  ["One database", "Postgres holds documents, chunks, vectors (pgvector HNSW), the full-text index, BM25 statistics, permissions, the cache and traces. One transaction updates a document and its chunks together; one backup covers everything. A separate vector database earns its place at tens of millions of vectors, or when filtered search must stay fast under very selective filters."],
  ["Structure-aware chunking", "Chunks follow the author's sections and never mix a table with prose. The title, section path and effective date are prepended to the embedded text, so a chunk that says “20 days” still matches a question about paid time off."],
  ["Hybrid search", "Vectors find paraphrases (“time off when my baby arrives”); BM25 finds identifiers (“VPN-809”, “FH-TR-220”). Reciprocal Rank Fusion merges the two rankings without calibrating their scores against each other."],
  ["Reranking", "Search ranks by similarity to the question; a reranker ranks by usefulness for answering it. A small model scores the top 20 and the best 8 go to the answer model. If it fails, the request continues with the search order."],
  ["Permissions in the query", "Each chunk carries its document's access groups. Every search method filters on them inside SQL, before ranking. Text a user may not read never reaches the prompt, the cache, or the list of retrieved chunks. Post-filtering an answer is too late."],
  ["Versions, not overwrites", "A new version is a new document that supersedes the old one. The old one stays for audit and “what changed” questions, but is excluded from default search. Every cached answer citing it is invalidated in the same step."],
  ["Semantic cache with guards", "Exact match first, then embedding similarity within the asker's access scope. A candidate must also match on key terms (years, numbers, codes, names) and be backed by the same evidence in a fresh search. Measured on labelled pairs, not tuned by feel."],
  ["Citations that are checked", "The model cites [S#] labels; code removes labels that were not in the context and marks an answer with no citation as unsupported. Each citation links to the original file, section, page and version."],
  ["Evaluation from day one", "A golden set written with the documents covers each failure type: identifiers, paraphrases, tables, versions, permissions, cross-document questions and cache pairs. Every method and every change is measured on it."],
  ["Limits and degradation", "Per-client rate limits, a daily spend cap checked before any paid call, bounded retries with backoff on rate limits and timeouts, and question length caps. Cached answers keep working when the budget is spent."],
];

export default function Page() {
  return (
    <div>
      <PageHeader eyebrow="System design" title="How would you design RAG for a company's policies, reports and documents, with semantic caching?">
        This is a common AI-engineering interview question, and this app is a working answer to it. The diagram shows both pipelines. Each stage is implemented in this repository, and the pages linked below let you watch it run.
      </PageHeader>

      <Card className="overflow-x-auto p-4">
        <PipelineDiagram />
      </Card>

      <section className="mt-12 grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div>
          <Eyebrow>Start with requirements</Eyebrow>
          <div className="mt-3 space-y-3 text-[14.5px] leading-relaxed text-muted">
            <p><b className="font-medium text-ink">Functional.</b> Employees and customers ask questions in plain language and get answers grounded in the company&apos;s documents, with citations they can open. The documents are mixed: policies in Word, a handbook and annual reports in PDF, press releases and product pages in HTML, runbooks and FAQs in Markdown, budgets and rate tables in spreadsheets, and contracts.</p>
            <p><b className="font-medium text-ink">Non-functional.</b> Nobody may see an answer built from a document they cannot open. Answers reflect the current version of a policy within minutes of publication. A typical answer arrives in a few seconds and costs under a cent. Every answer can be traced to its sources and inputs.</p>
            <p><b className="font-medium text-ink">Scale assumed here.</b> Hundreds to tens of thousands of documents, a few thousand questions a day, with many repeats. That points to one Postgres database rather than a separate vector store, and to a cache.</p>
          </div>
        </div>
        <Card className="h-fit p-4">
          <Eyebrow>See it running</Eyebrow>
          <ul className="mt-2 space-y-2 text-[13.5px]">
            <li><Link className="text-accent hover:underline" href="/">Ask</Link> <span className="text-muted">— every stage traced for one question</span></li>
            <li><Link className="text-accent hover:underline" href="/compare">Compare search</Link> <span className="text-muted">— exact, HNSW, BM25, hybrid</span></li>
            <li><Link className="text-accent hover:underline" href="/cache">Semantic cache</Link> <span className="text-muted">— guards, invalidation</span></li>
            <li><Link className="text-accent hover:underline" href="/documents">Documents</Link> <span className="text-muted">— every chunk of every file</span></li>
            <li><Link className="text-accent hover:underline" href="/eval">Evaluation</Link> <span className="text-muted">— the golden set results</span></li>
          </ul>
        </Card>
      </section>

      <section className="mt-12">
        <Eyebrow>Each document type needs its own handling</Eyebrow>
        <Card className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[820px] text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-[11.5px] text-faint">
                <th className="px-4 py-2.5 font-medium">Document</th>
                <th className="px-2 py-2.5 font-medium">Format here</th>
                <th className="px-2 py-2.5 font-medium">Parse and chunk</th>
                <th className="px-4 py-2.5 font-medium">What goes wrong if you don&apos;t</th>
              </tr>
            </thead>
            <tbody>
              {DOC_TYPES.map(([d, f, how, risk]) => (
                <tr key={d} className="border-b border-line align-top last:border-0">
                  <td className="px-4 py-2.5 font-medium">{d}</td>
                  <td className="px-2 py-2.5 text-muted">{f}</td>
                  <td className="px-2 py-2.5 leading-relaxed text-muted">{how}</td>
                  <td className="px-4 py-2.5 leading-relaxed text-muted">{risk}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </section>

      <section className="mt-12">
        <Eyebrow>The decisions, and why</Eyebrow>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {DECISIONS.map(([t, d]) => (
            <Card key={t} className="p-4">
              <div className="text-[14px] font-semibold">{t}</div>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{d}</p>
            </Card>
          ))}
        </div>
      </section>

      <section className="mt-12 grid gap-8 md:grid-cols-2">
        <div>
          <Eyebrow>When it grows</Eyebrow>
          <ul className="mt-3 list-disc space-y-2 pl-5 text-[14px] leading-relaxed text-muted">
            <li>Ingestion moves to a queue fed by change events from each source (SharePoint, Google Drive, Confluence, the CMS), with the Batch API for embeddings at half price.</li>
            <li>Access groups sync from the identity provider. Document ACLs are re-read when they change, not only when the content does.</li>
            <li>Past ~10 million chunks: half-precision or binary-quantized vectors, partitioning by tenant or department, or a dedicated vector database that filters during the graph walk.</li>
            <li>Many tenants: a partition (or index) per tenant, so one tenant&apos;s filter is never selective inside another&apos;s graph.</li>
            <li>Online evaluation: sample production questions for an LLM judge and human review, and track answer quality next to latency and cost.</li>
          </ul>
        </div>
        <div>
          <Eyebrow>The answer in sixty seconds</Eyebrow>
          <p className="mt-3 text-[14px] leading-relaxed text-muted">
            Parse each format with what it preserves. Chunk along the author&apos;s structure, keep tables whole, and prepend title and section before embedding. Attach type, version, effective date and access groups to every chunk. Search with vectors and BM25 together, filtered by the user&apos;s groups and the current version inside the query, and rerank the top results. Build a labelled context, make the model cite it, and check the citations in code. Put a two-layer cache in front: exact, then semantic within the same access scope, with key-term and evidence guards, invalidated whenever a cited document changes. Measure all of it on a golden set that includes the hard cases, and trace every request.
          </p>
        </div>
      </section>
    </div>
  );
}
