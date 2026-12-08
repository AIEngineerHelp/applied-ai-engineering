"use client";

import { useState } from "react";
import { Loader2, Search } from "lucide-react";
import { ROLES, type Role } from "@/lib/access";
import { useRole } from "./shell";
import { AccessEdge, Card, Eyebrow, Note, PageHeader, Pill, cx, ms, TYPE_LABEL } from "./ui";

interface Hit { id: string; rank: number; score: number; title: string; section: string; docType: string; access?: string[]; status: string; snippet: string; inTruth: boolean }
interface MethodOut { ms: number; note?: string; recall: number; hits: Hit[] }
interface Result { query: string; role: Role; k: number; efSearch: number; chunks: { total: number; visible: number }; embedding: { model: string; paid: boolean }; methods: Record<string, MethodOut> }

const METHODS: { key: string; name: string; what: string }[] = [
  { key: "exact", name: "Exact vector", what: "Compares the question with every visible chunk. The true nearest neighbours: the yardstick." },
  { key: "hnsw-strict", name: "HNSW, strict filter", what: "Walks the graph, then applies the permission and type filter. Selective filters can leave too few results." },
  { key: "hnsw", name: "HNSW, iterative scan", what: "pgvector 0.8 keeps walking until enough rows pass the filter. What the app uses." },
  { key: "bm25", name: "Keyword (BM25)", what: "Scores chunks that share word stems with the question, weighting rare words more." },
  { key: "hybrid", name: "Hybrid (RRF)", what: "Fuses the HNSW and BM25 rankings: chunks ranked well by either rise." },
];

const TYPES = ["policy", "handbook", "annual-report", "press-release", "customer-page", "product-spec", "spreadsheet", "runbook", "faq", "contract", "minutes", "procedure", "playbook", "announcement"];

export function CompareView({ examples }: { examples: { question: string; role: Role; category: string }[] }) {
  const { role, setRole } = useRole();
  const [query, setQuery] = useState("");
  const [ef, setEf] = useState(40);
  const [types, setTypes] = useState<string[]>([]);
  const [old, setOld] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const run = async (q = query, as: Role = role, efs = ef, ts = types) => {
    if (!q.trim()) return;
    setLoading(true);
    setErr(null);
    try {
      const r = await fetch("/api/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: q, role: as, efSearch: efs, types: ts, includeSuperseded: old, k: 10 }) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error);
      setRes(data);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const filterDemo = () => {
    const q = "What happens if I lose my company laptop?";
    setQuery(q);
    setEf(10);
    setTypes(["faq"]);
    run(q, role, 10, ["faq"]);
  };

  return (
    <div>
      <PageHeader eyebrow="Compare search" title="Five ways to find the right chunk, on the same question.">
        Every method below searches the same {res ? res.chunks.total.toLocaleString() : ""} chunks with the same permission filter. Exact search is the yardstick: the other columns show how many of its top 10 they recover, and what they find that it does not.
      </PageHeader>

      <Card className="p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run();
          }}
          className="flex gap-2"
        >
          <div className="flex flex-1 items-center gap-2 rounded-lg border border-line bg-paper px-3 focus-within:border-faint">
            <Search size={15} className="text-faint" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} maxLength={400} placeholder="Search the documents…" className="h-10 w-full bg-transparent text-[15px] outline-none placeholder:text-faint" />
          </div>
          <button type="submit" disabled={loading || !query.trim()} className="press h-10 rounded-lg bg-ink px-4 text-[13.5px] font-medium text-paper disabled:opacity-40">
            {loading ? <Loader2 size={15} className="animate-spin" /> : "Compare"}
          </button>
        </form>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {examples.map((x) => (
            <button
              key={x.question}
              onClick={() => {
                setQuery(x.question);
                if (x.role !== role) setRole(x.role);
                run(x.question, x.role);
              }}
              className="press rounded-full border border-line px-2.5 py-1 text-[12px] text-muted hover:border-faint hover:text-ink"
            >
              <span className="mr-1 text-faint">{x.category === "keyword" ? "code" : x.category === "paraphrase" ? "reworded" : "table"}</span>
              {x.question}
            </button>
          ))}
          <button onClick={filterDemo} className="press rounded-full border border-accent/40 bg-accent-soft px-2.5 py-1 text-[12px] text-accent-ink">
            Show the filter problem
          </button>
        </div>
        <div className="mt-4 grid gap-4 border-t border-line pt-4 md:grid-cols-[260px_minmax(0,1fr)_auto]">
          <label className="block">
            <div className="flex justify-between text-[12.5px]">
              <span className="font-medium">HNSW candidates (ef_search)</span>
              <span className="tabular-nums text-muted">{ef}</span>
            </div>
            <input type="range" min={1} max={200} value={ef} onChange={(e) => setEf(Number(e.target.value))} onMouseUp={() => run()} onTouchEnd={() => run()} onKeyUp={() => run()} className="mt-2 w-full accent-[var(--accent)]" />
            <div className="text-[11.5px] text-faint">Lower is faster and less accurate. pgvector&apos;s default is 40.</div>
          </label>
          <div>
            <div className="text-[12.5px] font-medium">Only these document types</div>
            <div className="mt-2 flex flex-wrap gap-1">
              {TYPES.map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    const next = types.includes(t) ? types.filter((x) => x !== t) : [...types, t];
                    setTypes(next);
                    run(query, role, ef, next);
                  }}
                  className={cx("press rounded-md border px-2 py-0.5 text-[11.5px]", types.includes(t) ? "border-accent/40 bg-accent-soft text-accent-ink" : "border-line text-muted hover:text-ink")}
                >
                  {TYPE_LABEL[t] ?? t}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-start gap-2 text-[12.5px]">
            <input type="checkbox" checked={old} onChange={(e) => setOld(e.target.checked)} className="mt-0.5 accent-[var(--accent)]" />
            <span>
              <span className="font-medium">Include old versions</span>
              <span className="block text-[11.5px] text-faint">Superseded policies and reports</span>
            </span>
          </label>
        </div>
      </Card>

      {err && (
        <div className="mt-5">
          <Note tone="bad">{err}</Note>
        </div>
      )}
      {res && <Verdict r={res} />}
      {res && (
        <div className={cx("mt-5 grid gap-3 overflow-x-auto pb-2 md:grid-cols-2 xl:grid-cols-5", loading && "opacity-60")}>
          {METHODS.map((m) => (
            <Column key={m.key} m={m} out={res.methods[m.key]} k={res.k} />
          ))}
        </div>
      )}
      {!res && !loading && (
        <div className="mt-6 grid gap-3 md:grid-cols-5">
          {METHODS.map((m) => (
            <Card key={m.key} className="p-4">
              <div className="text-[13.5px] font-semibold">{m.name}</div>
              <div className="mt-1 text-[12.5px] leading-relaxed text-muted">{m.what}</div>
            </Card>
          ))}
        </div>
      )}
      <Explainer />
    </div>
  );
}

function Verdict({ r }: { r: Result }) {
  const e = r.methods.exact;
  const h = r.methods.hnsw;
  const s = r.methods["hnsw-strict"];
  const b = r.methods.bm25;
  const y = r.methods.hybrid;
  const parts: string[] = [];
  parts.push(`HNSW found ${Math.round(h.recall * e.hits.length)} of exact search's ${e.hits.length} results in ${ms(h.ms)} (exact: ${ms(e.ms)}).`);
  if (s.hits.length < Math.min(r.k, e.hits.length)) parts.push(`With the filter applied after the graph walk, the strict scan returned only ${s.hits.length}; the iterative scan returned ${h.hits.length}.`);
  const bTop = b.hits[0];
  const eTop = e.hits[0];
  if (bTop && eTop && bTop.id !== eTop.id) parts.push(`Keyword and vector search disagree on the best chunk: BM25 picks “${bTop.title} — ${bTop.section || "start"}”, vectors pick “${eTop.title} — ${eTop.section || "start"}”.`);
  else if (bTop && eTop) parts.push("Keyword and vector search agree on the best chunk.");
  if (!b.hits.length) parts.push("BM25 found nothing: no word in the question appears in a visible chunk.");
  parts.push(`Hybrid keeps ${Math.round(y.recall * e.hits.length)} of the exact top ${e.hits.length} and adds ${y.hits.filter((x) => !x.inTruth).length} keyword matches.`);
  return (
    <div className="rise mt-5 rounded-xl border border-line bg-card px-5 py-4">
      <div className="text-[14.5px] leading-relaxed">{parts.join(" ")}</div>
      <div className="mt-2 text-[12px] text-faint">
        As {ROLES[r.role].label}: {r.chunks.visible.toLocaleString()} of {r.chunks.total.toLocaleString()} chunks visible, ef_search {r.efSearch}, question vector {r.embedding.paid ? "embedded now" : "reused from storage"}, latencies are the median of 5 runs on this server
      </div>
    </div>
  );
}

function Column({ m, out, k }: { m: { key: string; name: string; what: string }; out: MethodOut; k: number }) {
  const isTruth = m.key === "exact";
  return (
    <Card className="flex min-w-0 flex-col">
      <div className="border-b border-line px-3.5 py-3">
        <div className="text-[13.5px] font-semibold">{m.name}</div>
        <div className="mt-0.5 text-[11.5px] leading-snug text-faint">{m.what}</div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <Pill>{ms(out.ms)}</Pill>
          {!isTruth && <Pill tone={out.recall >= 0.9 ? "accent" : out.recall >= 0.6 ? "warn" : "bad"}>{Math.round(out.recall * 100)}% of exact top {k}</Pill>}
          {out.hits.length < k && <Pill tone="warn">{out.hits.length} results</Pill>}
        </div>
        {out.note && <div className="mt-2 text-[11.5px] leading-snug text-warn">{out.note}</div>}
      </div>
      <ol className="flex-1 divide-y divide-line">
        {out.hits.map((h) => (
          <li key={h.id} className="group relative py-2 pr-3.5 pl-4" title={h.snippet}>
            {h.access && <AccessEdge access={h.access} />}
            <div className="flex items-start gap-2">
              <span className="w-4 shrink-0 pt-px text-right text-[11px] tabular-nums text-faint">{h.rank}</span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  {!isTruth && <span className={cx("size-1.5 shrink-0 rounded-full", h.inTruth ? "bg-accent" : "bg-warn")} title={h.inTruth ? "Also in exact top 10" : "Not in exact top 10"} />}
                  <span className="truncate text-[12.5px] font-medium">{h.title}</span>
                </div>
                <div className="truncate text-[11.5px] text-muted">{h.section || "Opening section"}</div>
                <div className="mt-0.5 flex gap-2 text-[10.5px] text-faint">
                  <span>{TYPE_LABEL[h.docType] ?? h.docType}</span>
                  <span className="tabular-nums">{m.key === "bm25" ? h.score.toFixed(2) : h.score.toFixed(3)}</span>
                  {h.status === "superseded" && <span className="text-warn">old version</span>}
                </div>
              </div>
            </div>
          </li>
        ))}
        {!out.hits.length && <li className="px-3.5 py-6 text-center text-[12.5px] text-faint">No results</li>}
      </ol>
    </Card>
  );
}

function Explainer() {
  return (
    <section className="mt-14 grid gap-8 md:grid-cols-2">
      <div>
        <Eyebrow>Why approximate search</Eyebrow>
        <p className="mt-2 text-[14px] leading-relaxed text-muted">
          Exact search compares the question with every chunk, so its cost grows linearly with the collection. At a few thousand chunks that takes milliseconds; at fifty million it takes seconds. HNSW (Hierarchical Navigable Small World) builds a graph in which each chunk links to its near neighbours, with sparse upper layers for long jumps. A search enters at the top, greedily walks towards the question, and drops a layer each time it cannot get closer. It visits a few hundred chunks instead of all of them, and occasionally misses a true neighbour: that is the recall you trade for speed, tuned with <code className="font-mono text-[12.5px]">ef_search</code>.
        </p>
      </div>
      <div>
        <Eyebrow>Why filters break it, and the fix</Eyebrow>
        <p className="mt-2 text-[14px] leading-relaxed text-muted">
          Permissions, versions and document types are filters. pgvector walks the graph first and applies the WHERE clause afterwards. If only 2% of chunks pass the filter and the walk kept 40 candidates, you expect fewer than one survivor, and a strict scan returns almost nothing. pgvector 0.8 added iterative index scans: the walk continues until enough rows pass. Other remedies are a partial index per tenant or type, or a vector database that filters during the walk.
        </p>
      </div>
    </section>
  );
}
