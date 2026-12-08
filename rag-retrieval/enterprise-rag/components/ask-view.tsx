"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronRight, CornerDownRight, ExternalLink, Loader2, Zap, RotateCcw, Lock, X } from "lucide-react";
import { ROLES, type Role } from "@/lib/access";
import type { AskResult, Stage } from "@/lib/rag";
import { AnswerText } from "./answer-text";
import { useRole } from "./shell";
import { AccessEdge, AccessTag, ACCESS_LABEL, Card, Eyebrow, Note, Pill, cx, ms, usd, TYPE_LABEL } from "./ui";

interface Group {
  category: string;
  label: string;
  blurb: string;
  questions: { id: string; question: string; role: Role }[];
}

export function AskView({ groups }: { groups: Group[] }) {
  const { role, setRole } = useRole();
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<AskResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [rerank, setRerank] = useState(true);
  const [cache, setCache] = useState(true);
  const [history, setHistory] = useState<AskResult[]>([]);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const run = async (q: string, as: Role = role) => {
    if (!q.trim() || loading) return;
    setQuestion(q);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q, role: as, rerank, cache }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Request failed");
      setResult(data);
      setHistory((h) => [data, ...h].slice(0, 8));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const pick = (q: { question: string; role: Role }) => {
    if (q.role !== role) setRole(q.role);
    run(q.question, q.role);
  };

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0">
        <header className="mb-7">
          <h1 className="max-w-[24ch] font-display text-[1.9rem] leading-[1.15] sm:text-[2.35rem]">
            One question, through every stage of a production RAG system.
          </h1>
          <p className="mt-3 max-w-[68ch] text-[15.5px] leading-[1.6] text-muted">
            {`Fernhill Outfitters' policies, handbook, annual reports, press releases, spreadsheets, contracts and board minutes, in PDF, Word, HTML, Markdown and CSV. Ask anything: the answer cites its sources, only uses documents ${ROLES[role].label === "Guest" ? "a public visitor" : `${ROLES[role].person.split(",")[0]}`} may read, and shows how it was made.`}
          </p>
          <AccessLine role={role} />
        </header>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(question);
          }}
          className="rounded-xl border border-line bg-card p-2 focus-within:border-faint"
        >
          <textarea
            ref={inputRef}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                run(question);
              }
            }}
            rows={2}
            maxLength={400}
            placeholder="How many PTO days do I get after five years?"
            className="w-full resize-none bg-transparent px-2.5 py-2 text-[15.5px] text-ink outline-none placeholder:text-faint"
          />
          <div className="flex items-center gap-2 px-1.5 pb-0.5">
            <Toggle on={rerank} set={setRerank} label="Rerank" hint="A small model re-scores the top 20 chunks" />
            <Toggle on={cache} set={setCache} label="Cache" hint="Exact and semantic answer cache" />
            <span className="ml-auto hidden text-[12px] text-faint sm:inline">Asking as {ROLES[role].label}</span>
            <button type="submit" disabled={loading || !question.trim()} aria-label="Ask" className="press ml-auto grid size-9 shrink-0 place-items-center rounded-[8px] bg-ink text-paper disabled:opacity-40 sm:ml-0">
              {loading ? <Loader2 size={16} className="animate-spin" /> : <ArrowUp size={16} />}
            </button>
          </div>
        </form>

        {error && (
          <div className="mt-5">
            <Note tone="bad">{error}</Note>
          </div>
        )}
        {loading && !result && <Pending />}
        {result && <ResultView key={result.id} r={result} loading={loading} onAgain={() => run(result.question, result.role)} />}
        {!result && !loading && !error && <Empty />}

        {history.length > 1 && (
          <div className="mt-10">
            <Eyebrow>Earlier in this session</Eyebrow>
            <div className="mt-3 divide-y divide-line rounded-xl border border-line bg-card">
              {history.slice(1).map((h) => (
                <button key={h.id} onClick={() => setResult(h)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-wash/60">
                  <CacheBadge r={h} compact />
                  <span className="min-w-0 flex-1 truncate text-[13.5px]">{h.question}</span>
                  <span className="text-[12px] text-faint">{ROLES[h.role].label}</span>
                  <span className="w-16 text-right text-[12px] tabular-nums text-faint">{ms(h.latencyMs)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <aside className="lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto lg:pr-1">
        <Eyebrow>Try these</Eyebrow>
        <p className="mt-1.5 mb-4 text-[13px] leading-relaxed text-muted">Each group tests one part of the system. Picking a question signs you in as the person it was written for.</p>
        <div className="space-y-5">
          {groups.map((g) => (
            <div key={g.category}>
              <div className="text-[13px] font-semibold text-ink">{g.label}</div>
              <div className="mt-0.5 mb-1.5 text-[12px] leading-snug text-faint">{g.blurb}</div>
              <div className="space-y-1">
                {g.questions.slice(0, 6).map((q) => (
                  <button key={q.id} onClick={() => pick(q)} disabled={loading} className="press group flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] leading-snug text-muted hover:bg-wash hover:text-ink">
                    <CornerDownRight size={13} className="mt-0.5 shrink-0 text-faint" />
                    <span className="flex-1">{q.question}</span>
                    <span className={cx("mt-px shrink-0 text-[11px]", q.role === role ? "text-faint" : "font-medium text-muted")}>{q.role === role ? ROLES[q.role].label : `as ${ROLES[q.role].label}`}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
          {!groups.length && <p className="text-[13px] text-faint">The example questions load from corpus/golden.json.</p>}
        </div>
      </aside>
    </div>
  );
}

function Toggle({ on, set, label, hint }: { on: boolean; set: (v: boolean) => void; label: string; hint: string }) {
  return (
    // A switch, not a tag: coloured tags in this app always mean an access group.
    <button type="button" role="switch" aria-checked={on} title={hint} onClick={() => set(!on)} className="press flex h-7 items-center gap-2 rounded-[6px] px-1.5 text-[12.5px] text-muted hover:text-ink">
      <span aria-hidden className={cx("relative h-[14px] w-[24px] rounded-full transition-colors", on ? "bg-ink" : "bg-line")}>
        <span className={cx("absolute top-[2px] size-[10px] rounded-full bg-card transition-[left]", on ? "left-[12px]" : "left-[2px]")} />
      </span>
      <span className={on ? "text-ink" : ""}>{label}</span>
    </button>
  );
}

function Empty() {
  return (
    <dl className="mt-9 grid gap-x-8 gap-y-5 border-t border-line pt-6 sm:grid-cols-3">
      {[
        ["Only what you may read", "Search only ever sees documents the person asking may read. Switch people at the top right."],
        ["Every statement cited", "Each sentence links to the chunk it came from, with its version and effective date."],
        ["Cached only when safe", "Reworded questions reuse an answer; questions that only look alike do not."],
      ].map(([t, d]) => (
        <div key={t}>
          <dt className="text-[14px] font-semibold text-ink">{t}</dt>
          <dd className="mt-1 text-[13.5px] leading-[1.55] text-muted">{d}</dd>
        </div>
      ))}
    </dl>
  );
}

function Pending() {
  return (
    <Card className="mt-6 p-5">
      <div className="flex items-center gap-2.5 text-[13.5px] text-muted">
        <Loader2 size={15} className="animate-spin" /> Checking the cache, searching, reranking and writing a cited answer…
      </div>
    </Card>
  );
}

function CacheBadge({ r, compact }: { r: AskResult; compact?: boolean }) {
  if (r.cache.status === "exact") return <Pill tone="accent"><Zap size={11} />{compact ? "Exact" : "From cache: identical question"}</Pill>;
  if (r.cache.status === "semantic") return <Pill tone="accent"><Zap size={11} />{compact ? "Similar" : `From cache: similar question (${r.cache.similarity?.toFixed(3)})`}</Pill>;
  return <Pill>{compact ? "Fresh" : "Answered fresh"}</Pill>;
}

function ResultView({ r, loading, onAgain }: { r: AskResult; loading: boolean; onAgain: () => void }) {
  const [active, setActive] = useState<number | null>(null);
  const [openStage, setOpenStage] = useState<number | null>(null);
  const total = Math.max(1, r.stages.reduce((n, s) => n + s.ms, 0));
  const fileLink = (id: string) => `/api/files/${encodeURIComponent(id)}?role=${r.role}`;
  return (
    <div className={cx("rise mt-6 space-y-6", loading && "opacity-60")}>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-5 py-3">
          <CacheBadge r={r} />
          {!r.answer.found && <Pill tone="warn">Not found in documents this person can read</Pill>}
          <span className="text-[12.5px] text-muted tabular-nums">{ms(r.latencyMs)}</span>
          <span className="text-[12.5px] text-muted tabular-nums">{usd(r.costUsd)}</span>
          {r.savedUsd ? <span className="text-[12.5px] text-accent tabular-nums">saved ≈ {usd(r.savedUsd)}</span> : null}
          <button onClick={onAgain} disabled={loading} className="press ml-auto flex items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] text-muted hover:bg-wash hover:text-ink" title="Ask the same question again: it should now come from the cache">
            <RotateCcw size={13} /> Ask again
          </button>
        </div>
        {r.cache.matchedQuestion && r.cache.status !== "exact" && (
          <div className="border-b border-line bg-accent-soft/50 px-5 py-2.5 text-[13px] text-accent-ink">
            Reused the answer to <q className="font-medium">{r.cache.matchedQuestion}</q>: similarity {r.cache.similarity?.toFixed(3)} ≥ {r.cache.threshold}, same key terms, and a fresh search found the same evidence.
          </div>
        )}
        <div className="px-5 py-5 text-[15.5px] leading-relaxed text-ink">
          <div className="mb-3 text-[13px] text-faint">{r.question}</div>
          <AnswerText
            text={r.answer.answer}
            cite={(n) => (
              <button
                onMouseEnter={() => setActive(n)}
                onMouseLeave={() => setActive(null)}
                onClick={() => document.getElementById(`src-${r.id}-${n}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" })}
                className={cx("mx-0.5 inline-grid h-[18px] min-w-[18px] place-items-center rounded px-1 align-[2px] text-[10.5px] font-semibold", active === n ? "bg-accent text-paper" : "bg-accent-soft text-accent-ink")}
              >
                {n}
              </button>
            )}
          />
          {r.warnings.map((w) => (
            <div key={w} className="mt-3">
              <Note tone="warn">{w}</Note>
            </div>
          ))}
        </div>
        {r.answer.sources.length > 0 && (
          <div className="border-t border-line px-5 py-4">
            <Eyebrow className="mb-2.5">Sources</Eyebrow>
            <div className="grid gap-2 sm:grid-cols-2">
              {r.answer.sources.map((s) => (
                <div
                  key={s.n}
                  id={`src-${r.id}-${s.n}`}
                  onMouseEnter={() => setActive(s.n)}
                  onMouseLeave={() => setActive(null)}
                  className={cx("relative flex gap-3 rounded-[8px] border py-2.5 pr-3 pl-4 transition-colors", active === s.n ? "border-accent/50 bg-accent-soft/40" : "border-line")}
                >
                  {s.access && <AccessEdge access={s.access} />}
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-[4px] bg-accent-soft text-[10.5px] font-semibold text-accent-ink">{s.n}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-medium">{s.title}</div>
                    <div className="truncate text-[12px] text-muted">{s.section || "Opening section"}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-faint">
                      {s.access?.filter((g) => g !== "public" || s.access!.length === 1).map((g) => <AccessTag key={g} group={g} />)}
                      <span>v{s.version}</span>
                      {s.effectiveDate && <span>effective {s.effectiveDate}</span>}
                      {s.page && <span>page {s.page}</span>}
                      <a href={fileLink(s.documentId)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-accent hover:underline">
                        original <ExternalLink size={10} />
                      </a>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4">
          <Eyebrow>How this answer was made</Eyebrow>
          <span className="text-[12px] text-faint">Open any step to see what it saw and produced</span>
        </div>
        <Card className="mt-3 divide-y divide-line">
          {r.stages.map((s, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setOpenStage(i)}
              aria-haspopup="dialog"
              className="group grid w-full grid-cols-[150px_minmax(0,1fr)_70px_16px] items-center gap-3 px-4 py-2.5 text-left transition-colors first:rounded-t-[10px] hover:bg-wash/70 sm:grid-cols-[170px_minmax(0,1fr)_140px_70px_16px]"
            >
              <div className="text-[13px] font-medium">{s.name}</div>
              <div className="min-w-0 text-[12.5px] leading-snug text-muted">{s.detail}</div>
              <div className="hidden h-1.5 overflow-hidden rounded-full bg-wash sm:block">
                <div className="h-full rounded-full bg-accent/70" style={{ width: `${Math.max(s.ms ? 2 : 0, (s.ms / total) * 100)}%` }} />
              </div>
              <div className="text-right text-[12px] tabular-nums text-faint">
                {s.ms ? ms(s.ms) : "—"}
                {s.costUsd ? <div className="text-[11px]">{usd(s.costUsd)}</div> : null}
              </div>
              <ChevronRight size={15} className="text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-ink" aria-hidden />
            </button>
          ))}
          <div className="flex flex-wrap gap-x-6 gap-y-1 px-4 py-2.5 text-[12.5px] text-muted">
            <span>Total <b className="font-medium text-ink tabular-nums">{ms(r.latencyMs)}</b></span>
            <span>Tokens <b className="font-medium text-ink tabular-nums">{r.inputTokens.toLocaleString()} in, {r.outputTokens.toLocaleString()} out</b></span>
            <span>Cost <b className="font-medium text-ink tabular-nums">{usd(r.costUsd)}</b></span>
          </div>
        </Card>
      </section>

      {r.retrieved.length > 0 && <Retrieved r={r} />}
      {openStage !== null && r.stages[openStage] && (
        <StageDialog
          stage={r.stages[openStage]}
          position={`Step ${openStage + 1} of ${r.stages.length}`}
          onClose={() => setOpenStage(null)}
          onStep={(d) => setOpenStage((i) => (i === null ? i : Math.min(r.stages.length - 1, Math.max(0, i + d))))}
        />
      )}
    </div>
  );
}

function Retrieved({ r }: { r: AskResult }) {
  const [open, setOpen] = useState(false);
  const rows = open ? r.retrieved : r.retrieved.slice(0, 6);
  return (
    <section>
      <div className="flex items-baseline justify-between">
        <Eyebrow>What search found</Eyebrow>
        <span className="text-[12px] text-faint">{r.retrieved.length} chunks from hybrid search; the reranker chose which went to the model</span>
      </div>
      <Card className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] text-[12.5px]">
          <thead>
            <tr className="border-b border-line text-left text-[11.5px] text-faint">
              <th className="px-4 py-2 font-medium">#</th>
              <th className="px-2 py-2 font-medium">Chunk</th>
              <th className="px-2 py-2 font-medium">Readable by</th>
              <th className="px-2 py-2 text-right font-medium">RRF</th>
              <th className="px-2 py-2 text-right font-medium">Rerank</th>
              <th className="px-4 py-2 font-medium">Used</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c, i) => (
              <tr key={c.id} className="border-b border-line last:border-0">
                <td className="px-4 py-2 tabular-nums text-faint">{i + 1}</td>
                <td className="max-w-[360px] px-2 py-2">
                  <div className="truncate font-medium text-ink">{c.title}</div>
                  <div className="truncate text-muted">{TYPE_LABEL[c.docType] ?? c.docType}, {c.section || "opening section"}</div>
                </td>
                <td className="px-2 py-2"><span className="flex flex-wrap gap-1">{c.access.filter((g) => g !== "public" || c.access.length === 1).map((g) => <AccessTag key={g} group={g} />)}</span></td>
                <td className="px-2 py-2 text-right tabular-nums text-muted">{c.score.toFixed(4)}</td>
                <td className="px-2 py-2 text-right tabular-nums text-muted">{c.rerankScore ?? "—"}</td>
                <td className="px-4 py-2">{c.cited ? <Pill tone="accent">cited</Pill> : c.inContext ? <Pill>in context</Pill> : <span className="text-faint">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {r.retrieved.length > 6 && (
          <button onClick={() => setOpen(!open)} className="w-full border-t border-line py-2 text-[12.5px] text-muted hover:bg-wash/60">
            {open ? "Show fewer" : `Show all ${r.retrieved.length}`}
          </button>
        )}
      </Card>
      <p className="mt-2 flex items-center gap-1.5 text-[12px] text-faint">
        <Lock size={11} /> Chunks from documents this person cannot read are filtered inside the database query and never appear here or in the prompt.
      </p>
    </section>
  );
}

/** Which file tabs this person can open, and which stay closed: the permission model at a glance. */
function AccessLine({ role }: { role: Role }) {
  const can = ROLES[role].groups as readonly string[];
  const cannot = Object.keys(ACCESS_LABEL).filter((g) => !can.includes(g));
  const who = role === "guest" ? "A visitor" : ROLES[role].person.split(",")[0];
  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 border-l-2 border-line pl-3.5 text-[13px] text-muted">
      <span className="text-ink">{who} can open</span>
      <span className="flex flex-wrap gap-1.5">{can.map((g) => <AccessTag key={g} group={g} />)}</span>
      {cannot.length > 0 && (
        <>
          <span>and cannot open</span>
          <span className="flex flex-wrap gap-1.5 opacity-55">{cannot.map((g) => <AccessTag key={g} group={g} />)}</span>
        </>
      )}
    </div>
  );
}

/** What each step is for, in one or two plain sentences, shown at the top of its dialog. */
const STEP_PURPOSE: Record<string, string> = {
  "Check input": "Cleans the question and decides who is asking. The person's groups decide every document they can see from here on.",
  "Exact cache": "The cheapest check: has someone with exactly the same access asked exactly this question? A hit returns the stored answer with no model call.",
  "Embed question": "Turns the question into a vector, so search can find chunks that mean the same thing even when the words differ.",
  "Hybrid search": "Runs vector search (meaning) and keyword search (exact words and codes) side by side, only over documents this person may read, and merges the two rankings.",
  "Semantic cache": "Looks for a stored answer to a question that means the same thing. Similarity alone is not enough: the key terms must match and the evidence must be the same.",
  Rerank: "A small model reads each candidate chunk next to the question and scores how well it answers it, so the best few go to the answer model.",
  "Build context": "Packs the best chunks into a labelled context within a token budget, so the model can cite them as [S1], [S2] and so on.",
  "Generate answer": "The answer model writes a cited answer using only the context. It is told to say when the documents do not contain the answer.",
  "Check citations": "Code, not the model, checks that every citation points to a source that was really in the context.",
  "Store in cache": "Saves the answer for the next person with the same access, and remembers which documents it cited so a change to any of them removes it.",
  Failed: "The request stopped here. What was already paid for is still counted against the limits.",
};

function StageDialog({ stage, position, onClose, onStep }: { stage: Stage; position: string; onClose: () => void; onStep: (d: number) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  const info = stage.info;
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") onStep(1);
        if (e.key === "ArrowLeft") onStep(-1);
      }}
      aria-labelledby="stage-title"
      className="m-auto max-h-[86dvh] w-[min(760px,calc(100vw-24px))] overflow-hidden rounded-[12px] border border-line bg-card p-0 text-ink shadow-[0_24px_60px_-20px_rgba(24,35,43,0.45)] backdrop:bg-[rgba(18,28,36,0.45)]"
    >
      <div className="flex max-h-[86dvh] flex-col">
        <header className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0 flex-1">
            <div className="text-[12px] text-faint">{position}</div>
            <h3 id="stage-title" className="font-display text-[1.35rem] leading-tight">{stage.name}</h3>
            <div className="mt-1 flex flex-wrap gap-x-4 text-[12.5px] text-muted">
              <span>{stage.ms ? ms(stage.ms) : "No measurable time"}</span>
              {stage.costUsd ? <span>{usd(stage.costUsd)}</span> : <span>No model cost</span>}
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => onStep(-1)} aria-label="Previous step" className="press grid size-8 place-items-center rounded-[8px] text-muted hover:bg-wash hover:text-ink">
              <ChevronRight size={16} className="rotate-180" />
            </button>
            <button type="button" onClick={() => onStep(1)} aria-label="Next step" className="press grid size-8 place-items-center rounded-[8px] text-muted hover:bg-wash hover:text-ink">
              <ChevronRight size={16} />
            </button>
            <button type="button" onClick={() => ref.current?.close()} aria-label="Close" className="press grid size-8 place-items-center rounded-[8px] text-muted hover:bg-wash hover:text-ink">
              <X size={16} />
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {STEP_PURPOSE[stage.name] && <p className="max-w-[68ch] text-[14px] leading-[1.6] text-muted">{STEP_PURPOSE[stage.name]}</p>}
          <p className="text-[13.5px] leading-relaxed text-ink">{stage.detail}</p>
          {info?.facts && info.facts.length > 0 && (
            <dl className="grid gap-x-5 gap-y-2.5 rounded-[8px] bg-wash/60 px-4 py-3 text-[13px] sm:grid-cols-[minmax(150px,auto)_minmax(0,1fr)]">
              {info.facts.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-faint">{k}</dt>
                  <dd className="min-w-0 break-words text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {info?.tables?.map((t) => {
            // Numbers line up on the right; text columns stay left-aligned.
            const numeric = t.columns.map((_, ci) => t.rows.every((r) => typeof r[ci] === "number" || /^[\d.,%$<—-]+$/.test(String(r[ci]))));
            return (
            <section key={t.title}>
              <h4 className="text-[13.5px] font-semibold">{t.title}</h4>
              {t.note && <p className="mt-0.5 text-[12.5px] text-muted">{t.note}</p>}
              <div className="mt-2 overflow-x-auto rounded-[8px] border border-line">
                <table className="w-full min-w-[520px] text-[12.5px]">
                  <thead>
                    <tr className="border-b border-line text-left text-[11.5px] text-faint">
                      {t.columns.map((c, i) => (
                        <th key={c} className={cx("px-3 py-2 font-medium whitespace-nowrap", numeric[i] && "text-right")}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {t.rows.map((row, ri) => (
                      <tr key={ri} className="border-b border-line last:border-0">
                        {row.map((cell, ci) => (
                          <td key={ci} className={cx("px-3 py-1.5", ci === 1 ? "max-w-[340px] truncate text-ink" : "whitespace-nowrap tabular-nums text-muted", numeric[ci] && "text-right", cell === "yes" && "font-medium text-ink")} title={ci === 1 ? String(cell) : undefined}>
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            );
          })}
          {info?.blocks?.map((b) => (
            <section key={b.title}>
              <h4 className="text-[13.5px] font-semibold">{b.title}</h4>
              <pre className={cx("mt-2 max-h-[320px] overflow-auto rounded-[8px] border border-line bg-wash/50 px-3.5 py-3 text-[12.5px] leading-relaxed whitespace-pre-wrap", b.code ? "font-mono text-[12px]" : "font-sans")}>{b.text}</pre>
            </section>
          ))}
          {!info && <p className="text-[13px] text-faint">This step was recorded before step details were added, so only its summary is available.</p>}
        </div>
      </div>
    </dialog>
  );
}
