import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Card, Eyebrow, Note, PageHeader, Pill, Stat, cx, pct, usd } from "@/components/ui";
import { CATEGORY } from "@/lib/golden";

export const metadata = { title: "Evaluation — Fernhill Knowledge" };
export const dynamic = "force-dynamic";

interface Summary { method: string; recallAt5: number; hitAt5: number; mrr: number; medianMs: number; leaks: number; stale: number; byCategory: Record<string, { n: number; recallAt5: number; mrr: number }> }
interface Sweep { threshold: number; similarity: { reused: number; wrong: number }; keyTerms: { reused: number; wrong: number }; guarded: { reused: number; wrong: number } }
interface AnswerItem { id: string; category: string; role: string; question: string; reference: string; answer: string; verdict: string; reason: string; citesRelevant: boolean | null; citesForbidden: string[] }
interface Eval {
  generatedAt: string;
  config: { embedModel: string; answerModel: string; rerankModel: string; k: number; efSearch: number };
  corpus: { documents: number; chunks: number };
  questions: { total: number; scored: number; byCategory: Record<string, number> };
  summary: Summary[];
  cache: { pairs: number; sweep: Sweep[] };
  answers?: { judge: string; correct: number; partial: number; incorrect: number; total: number; citedRelevant: number; withRelevant: number; forbiddenCitations: number; medianLatencyMs: number; meanCostUsd: number; items: AnswerItem[] };
  costUsd: number;
}

const NAMES: Record<string, string> = { exact: "Exact vector", hnsw: "HNSW (iterative)", "hnsw-strict": "HNSW (strict filter)", bm25: "Keyword (BM25)", hybrid: "Hybrid (RRF)", "hybrid+rerank": "Hybrid + rerank" };

export default function Page() {
  const file = join(/*turbopackIgnore: true*/ process.cwd(), "results", "eval.json");
  if (!existsSync(file)) {
    return (
      <div>
        <PageHeader eyebrow="Evaluation" title="No evaluation has been run yet." />
        <Note>Run <code className="font-mono">npm run eval</code> after ingesting the corpus; results are written to results/eval.json.</Note>
      </div>
    );
  }
  const e = JSON.parse(readFileSync(file, "utf8")) as Eval;
  const cats = Object.keys(e.questions.byCategory);
  const best = (f: (s: Summary) => number) => Math.max(...e.summary.map(f));
  return (
    <div>
      <PageHeader eyebrow="Evaluation" title="Measured on a golden set, not on impressions.">
        {e.questions.total} questions written together with the documents, each labelled with the documents that answer it and a reference answer. Retrieval is scored at the document level in the top {e.config.k} results. Run on {new Date(e.generatedAt).toISOString().slice(0, 10)} over {e.corpus.documents} documents and {e.corpus.chunks.toLocaleString()} chunks with {e.config.embedModel}.
      </PageHeader>

      <Card className="grid grid-cols-2 gap-5 p-5 md:grid-cols-4">
        <Stat label="Best recall@5" value={pct(best((s) => s.recallAt5))} hint={NAMES[e.summary.find((s) => s.recallAt5 === best((x) => x.recallAt5))!.method]} />
        <Stat label="Best MRR" value={best((s) => s.mrr).toFixed(3)} hint="1 = relevant document ranked first" />
        <Stat label="Permission leaks" value={e.summary.reduce((n, s) => n + s.leaks, 0)} hint={`invariant check: every method filters by access inside the query, so this must be 0 (${e.questions.total} questions)`} />
        <Stat label="Superseded results" value={e.summary.reduce((n, s) => n + s.stale, 0)} hint="invariant check: default search excludes old versions inside the query, so this must be 0" />
      </Card>

      <section className="mt-10">
        <Eyebrow>Retrieval by method</Eyebrow>
        <Card className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13px]">
            <thead>
              <tr className="border-b border-line text-left text-[11.5px] text-faint">
                <th className="px-4 py-2.5 font-medium">Method</th>
                <th className="px-2 py-2.5 text-right font-medium">Recall@5</th>
                <th className="px-2 py-2.5 text-right font-medium">Hit@5</th>
                <th className="px-2 py-2.5 text-right font-medium">MRR</th>
                <th className="px-2 py-2.5 text-right font-medium">Median latency</th>
                <th className="px-4 py-2.5 text-right font-medium">Leaks</th>
              </tr>
            </thead>
            <tbody>
              {e.summary.map((s) => (
                <tr key={s.method} className="border-b border-line last:border-0">
                  <td className="px-4 py-2.5 font-medium">{NAMES[s.method] ?? s.method}</td>
                  <td className={cx("px-2 py-2.5 text-right tabular-nums", s.recallAt5 === best((x) => x.recallAt5) && "font-semibold text-accent")}>{s.recallAt5.toFixed(3)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{s.hitAt5.toFixed(3)}</td>
                  <td className={cx("px-2 py-2.5 text-right tabular-nums", s.mrr === best((x) => x.mrr) && "font-semibold text-accent")}>{s.mrr.toFixed(3)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{s.medianMs.toFixed(1)} ms</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{s.leaks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </section>

      <section className="mt-10">
        <Eyebrow>Recall@5 by question type</Eyebrow>
        <p className="mt-2 max-w-3xl text-[13.5px] leading-relaxed text-muted">Each question type stresses a different part of retrieval. The shading compares methods within a column.</p>
        <Card className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] text-[12.5px]">
            <thead>
              <tr className="border-b border-line text-left text-[11.5px] text-faint">
                <th className="px-4 py-2.5 font-medium">Method</th>
                {cats.map((c) => (
                  <th key={c} className="px-2 py-2.5 text-right font-medium">{CATEGORY[c]?.label ?? c}<div className="font-normal">n = {e.questions.byCategory[c]}</div></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {e.summary.map((s) => (
                <tr key={s.method} className="border-b border-line last:border-0">
                  <td className="px-4 py-2 font-medium">{NAMES[s.method] ?? s.method}</td>
                  {cats.map((c) => {
                    const v = s.byCategory[c]?.recallAt5 ?? NaN;
                    const top = Math.max(...e.summary.map((x) => x.byCategory[c]?.recallAt5 ?? 0));
                    return (
                      <td key={c} className="px-2 py-2 text-right tabular-nums">
                        <span className={cx("inline-block min-w-[46px] rounded px-1.5 py-0.5", v === top ? "bg-accent-soft font-semibold text-accent-ink" : v < top - 0.2 ? "text-bad" : "")}>{Number.isNaN(v) ? "—" : v.toFixed(2)}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </section>

      {e.cache.sweep.length > 0 && (
        <section className="mt-10">
          <Eyebrow>Semantic cache on {e.cache.pairs} question pairs</Eyebrow>
          <p className="mt-2 max-w-3xl text-[13.5px] leading-relaxed text-muted">For each threshold: reworded pairs correctly reused, and different-answer pairs wrongly reused, under the naive cache and with each guard added. The default threshold was chosen with these same pairs in view, so its row is an in-sample result. The interactive version is on the Semantic cache page.</p>
          <Card className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[620px] text-[12.5px]">
              <thead>
                <tr className="border-b border-line text-left text-[11.5px] text-faint">
                  <th className="px-4 py-2.5 font-medium">Threshold</th>
                  <th className="px-2 py-2.5 font-medium">Similarity only</th>
                  <th className="px-2 py-2.5 font-medium">+ key terms</th>
                  <th className="px-4 py-2.5 font-medium">+ same evidence</th>
                </tr>
              </thead>
              <tbody>
                {e.cache.sweep.map((s) => (
                  <tr key={s.threshold} className="border-b border-line last:border-0">
                    <td className="px-4 py-2 tabular-nums">{s.threshold.toFixed(2)}</td>
                    {(["similarity", "keyTerms", "guarded"] as const).map((k) => (
                      <td key={k} className="px-2 py-2 tabular-nums">
                        {s[k].reused} reused, <span className={s[k].wrong ? "font-medium text-bad" : "text-muted"}>{s[k].wrong} wrong</span>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </section>
      )}

      {e.answers ? (
        <section className="mt-10">
          <Eyebrow>Answers, graded against the reference</Eyebrow>
          <Card className="mt-3 grid grid-cols-2 gap-5 p-5 md:grid-cols-5">
            <Stat label="Correct" value={`${e.answers.correct}/${e.answers.total}`} hint={`${e.answers.partial} partial, ${e.answers.incorrect} incorrect`} />
            <Stat label="Cites a relevant document" value={`${e.answers.citedRelevant}/${e.answers.withRelevant}`} />
            <Stat label="Citations to forbidden documents" value={e.answers.forbiddenCitations} />
            <Stat label="Median latency" value={`${(e.answers.medianLatencyMs / 1000).toFixed(1)} s`} hint="no cache" />
            <Stat label="Mean cost per answer" value={usd(e.answers.meanCostUsd)} />
          </Card>
          <p className="mt-2 text-[12px] text-faint">Judge: {e.answers.judge}, given the question, the reference answer and the system&apos;s answer. LLM judges make mistakes; every verdict and its reason is listed below.</p>
          <div className="mt-4 space-y-2">
            {e.answers.items.map((a) => (
              <details key={a.id} className="group rounded-xl border border-line bg-card">
                <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-2.5">
                  <Pill tone={a.verdict === "correct" ? "accent" : a.verdict === "partial" ? "warn" : "bad"}>{a.verdict}</Pill>
                  <span className="min-w-0 flex-1 truncate text-[13.5px]">{a.question}</span>
                  <span className="hidden text-[11.5px] text-faint sm:block">{CATEGORY[a.category]?.label ?? a.category}, asked as {a.role}</span>
                </summary>
                <div className="grid gap-3 border-t border-line px-4 py-3 text-[13px] leading-relaxed md:grid-cols-2">
                  <div><div className="text-[11.5px] text-faint">Reference</div>{a.reference}</div>
                  <div><div className="text-[11.5px] text-faint">System&apos;s answer</div><div className="whitespace-pre-wrap">{a.answer}</div></div>
                  <div className="text-muted md:col-span-2"><span className="text-[11.5px] text-faint">Judge&apos;s reason: </span>{a.reason}</div>
                </div>
              </details>
            ))}
          </div>
        </section>
      ) : (
        <div className="mt-10">
          <Note>Answer quality has not been graded in this run. <code className="font-mono">npm run eval -- --answers</code> generates and grades every answer (paid).</Note>
        </div>
      )}
    </div>
  );
}
