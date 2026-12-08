"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Loader2, X, Zap } from "lucide-react";
import { ROLES } from "@/lib/access";
import { useRole } from "./shell";
import { Button, Card, Eyebrow, Note, PageHeader, Pill, Stat, cx, ms, usd } from "./ui";

export interface PairRow {
  a: string;
  b: string;
  role: string;
  sameAnswer: boolean;
  similarity: number;
  keyTermsMatch: boolean;
  evidenceMatch: boolean;
  note?: string;
}

interface TestResult {
  similarity: number;
  threshold: number;
  keyTerms: { a: string[]; b: string[]; match: boolean };
  evidence: { a: string[]; b: string[]; shared: string[]; match: boolean };
  decisions: { similarity: string; keyTerms: string; guarded: string };
}

const POLICIES = [
  { key: "similarity", label: "Similarity only", hint: "The naive semantic cache" },
  { key: "keyTerms", label: "+ key terms", hint: "Numbers, years, codes and names must match" },
  { key: "guarded", label: "+ same evidence", hint: "A fresh search must find a chunk the cached answer cited" },
] as const;

function decide(p: PairRow, t: number, policy: (typeof POLICIES)[number]["key"]) {
  const sim = p.similarity >= t;
  if (policy === "similarity") return sim;
  if (policy === "keyTerms") return sim && p.keyTermsMatch;
  return sim && p.keyTermsMatch && p.evidenceMatch;
}

export function CacheView({ pairs, defaultThreshold, admin }: { pairs: PairRow[]; defaultThreshold: number; admin: boolean }) {
  const [t, setT] = useState(defaultThreshold);
  return (
    <div>
      <PageHeader eyebrow="Semantic cache" title="Reuse an answer when the question means the same thing. Only then.">
        Most questions to a company assistant are repeats: “how do I reset my password” arrives in fifty wordings. A semantic cache embeds each question and reuses a stored answer when a new question is close enough. Skipping the reranker and the answer model saves most of the cost and seconds of latency. The danger is questions that look alike and have different answers. This page measures that danger and the guards that stop it.
      </PageHeader>
      <TryPair threshold={t} />
      {pairs.length > 0 && <Pairs pairs={pairs} t={t} setT={setT} />}
      <Live admin={admin} />
      <Rules />
    </div>
  );
}

function TryPair({ threshold }: { threshold: number }) {
  const { role } = useRole();
  const [a, setA] = useState("What was Fernhill's revenue in FY2024?");
  const [b, setB] = useState("What was Fernhill's revenue in FY2025?");
  const [res, setRes] = useState<TestResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const run = async () => {
    setLoading(true);
    setErr(null);
    try {
      const r = await fetch("/api/cache/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ a, b, role, threshold }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setRes(d);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  const presets: [string, string][] = [
    ["What was Fernhill's revenue in FY2024?", "What was Fernhill's revenue in FY2025?"],
    ["How do I reset my password?", "I forgot my password, what do I do?"],
    ["What is the meal per diem in London?", "What is the meal per diem in Paris?"],
  ];
  return (
    <section>
      <Eyebrow>Would the cache reuse the answer?</Eyebrow>
      <Card className="mt-3 p-4">
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block">
            <span className="text-[12px] text-faint">Asked earlier (answer stored)</span>
            <input value={a} onChange={(e) => setA(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line bg-paper px-3 text-[14px] outline-none focus:border-faint" />
          </label>
          <label className="block">
            <span className="text-[12px] text-faint">Asked now</span>
            <input value={b} onChange={(e) => setB(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-line bg-paper px-3 text-[14px] outline-none focus:border-faint" />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {presets.map(([x, y]) => (
            <button key={y} onClick={() => { setA(x); setB(y); }} className="press rounded-full border border-line px-2.5 py-1 text-[12px] text-muted hover:text-ink">
              {y.replace(/\?$/, "")}
            </button>
          ))}
          <Button className="ml-auto" onClick={run} disabled={loading || !a.trim() || !b.trim()}>
            {loading ? <Loader2 size={14} className="animate-spin" /> : null} Check
          </Button>
        </div>
        {err && <div className="mt-3"><Note tone="bad">{err}</Note></div>}
        {res && (
          <div className="rise mt-4 grid gap-3 border-t border-line pt-4 md:grid-cols-3">
            <Check3 title="Similarity" pass={res.similarity >= res.threshold}>
              <div className="font-display text-[1.6rem] tabular-nums">{res.similarity.toFixed(3)}</div>
              <div className="relative mt-2 h-1.5 rounded-full bg-wash">
                <div className="absolute inset-y-0 left-0 rounded-full bg-accent/70" style={{ width: `${Math.max(0, Math.min(1, (res.similarity - 0.5) / 0.5)) * 100}%` }} />
                <div className="absolute -top-1 h-3.5 w-px bg-ink" style={{ left: `${((res.threshold - 0.5) / 0.5) * 100}%` }} />
              </div>
              <div className="mt-1.5 text-[11.5px] text-faint">threshold {res.threshold.toFixed(2)} (scale 0.5 → 1.0)</div>
            </Check3>
            <Check3 title="Key terms" pass={res.keyTerms.match}>
              <div className="space-y-1 text-[12.5px]">
                <div><span className="text-faint">earlier </span>{res.keyTerms.a.length ? res.keyTerms.a.map((k) => <code key={k} className="mr-1 rounded bg-wash px-1 font-mono text-[11.5px]">{k}</code>) : <span className="text-faint">none</span>}</div>
                <div><span className="text-faint">now </span>{res.keyTerms.b.length ? res.keyTerms.b.map((k) => <code key={k} className="mr-1 rounded bg-wash px-1 font-mono text-[11.5px]">{k}</code>) : <span className="text-faint">none</span>}</div>
              </div>
            </Check3>
            <Check3 title="Same evidence" pass={res.evidence.match}>
              <div className="text-[12.5px] leading-snug text-muted">
                {res.evidence.match ? <>Both searches find <b className="font-medium text-ink">{res.evidence.shared[0]}</b></> : <>Earlier: <b className="font-medium text-ink">{res.evidence.a[0]}</b>. Now: <b className="font-medium text-ink">{res.evidence.b[0]}</b>.</>}
              </div>
            </Check3>
            <div className="md:col-span-3">
              <div className="flex flex-wrap gap-2">
                {POLICIES.map((p) => (
                  <div key={p.key} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-[12.5px]">
                    <span className="text-muted">{p.label}</span>
                    {res.decisions[p.key] === "hit" ? <Pill tone="accent"><Zap size={11} />reuse</Pill> : <Pill>answer fresh</Pill>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Card>
    </section>
  );
}

function Check3({ title, pass, children }: { title: string; pass: boolean; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="mb-2 flex items-center justify-between text-[12.5px] font-medium">
        {title}
        {pass ? <span className="flex items-center gap-1 text-accent"><Check size={13} /> pass</span> : <span className="flex items-center gap-1 text-bad"><X size={13} /> fail</span>}
      </div>
      {children}
    </div>
  );
}

function Pairs({ pairs, t, setT }: { pairs: PairRow[]; t: number; setT: (n: number) => void }) {
  const stats = useMemo(
    () =>
      POLICIES.map((p) => {
        const safe = pairs.filter((x) => x.sameAnswer);
        const unsafe = pairs.filter((x) => !x.sameAnswer);
        return { ...p, reused: safe.filter((x) => decide(x, t, p.key)).length, safe: safe.length, wrong: unsafe.filter((x) => decide(x, t, p.key)).length, unsafe: unsafe.length };
      }),
    [pairs, t],
  );
  return (
    <section className="mt-12">
      <Eyebrow>Measured on {pairs.length} question pairs from the golden set</Eyebrow>
      <p className="mt-2 max-w-3xl text-[14px] leading-relaxed text-muted">
        Half of these pairs are the same question reworded (reusing the answer is right). The other half look alike and have different answers (reusing is a wrong answer served with full confidence). Move the threshold and watch both numbers.
      </p>
      <Card className="mt-4 p-4">
        <label className="block max-w-md">
          <div className="flex justify-between text-[12.5px]">
            <span className="font-medium">Similarity threshold</span>
            <span className="tabular-nums text-muted">{t.toFixed(2)}</span>
          </div>
          <input type="range" min={0.7} max={1} step={0.01} value={t} onChange={(e) => setT(Number(e.target.value))} className="mt-2 w-full accent-[var(--accent)]" />
        </label>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {stats.map((s) => (
            <div key={s.key} className="rounded-lg border border-line p-3.5">
              <div className="text-[13px] font-semibold">{s.label}</div>
              <div className="text-[11.5px] text-faint">{s.hint}</div>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <Stat label="Rewordings reused" value={`${s.reused}/${s.safe}`} />
                <Stat label="Wrong answers served" value={<span className={s.wrong ? "text-bad" : ""}>{`${s.wrong}/${s.unsafe}`}</span>} />
              </div>
            </div>
          ))}
        </div>
      </Card>
      <Card className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[760px] text-[12.5px]">
          <thead>
            <tr className="border-b border-line text-left text-[11.5px] text-faint">
              <th className="px-4 py-2 font-medium">Stored question → new question</th>
              <th className="px-2 py-2 font-medium">Same answer?</th>
              <th className="px-2 py-2 text-right font-medium">Similarity</th>
              <th className="px-2 py-2 font-medium">Key terms</th>
              <th className="px-2 py-2 font-medium">Evidence</th>
              {POLICIES.map((p) => (
                <th key={p.key} className="px-2 py-2 font-medium">{p.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...pairs].sort((x, y) => y.similarity - x.similarity).map((p) => (
              <tr key={p.a + p.b} className="border-b border-line align-top last:border-0">
                <td className="max-w-[340px] px-4 py-2">
                  <div className="text-muted">{p.a}</div>
                  <div className="text-ink">{p.b}</div>
                </td>
                <td className="px-2 py-2">{p.sameAnswer ? <Pill tone="accent">same</Pill> : <Pill tone="warn">different</Pill>}</td>
                <td className="px-2 py-2 text-right tabular-nums">{p.similarity.toFixed(3)}</td>
                <td className="px-2 py-2">{p.keyTermsMatch ? "match" : <span className="text-bad">differ</span>}</td>
                <td className="px-2 py-2">{p.evidenceMatch ? "shared" : <span className="text-bad">different</span>}</td>
                {POLICIES.map((pol) => {
                  const hit = decide(p, t, pol.key);
                  const right = hit === p.sameAnswer;
                  return (
                    <td key={pol.key} className="px-2 py-2">
                      <span className={cx("inline-flex items-center gap-1", right ? "text-muted" : "font-medium text-bad")}>
                        {hit ? "reuse" : "fresh"} {right ? <Check size={12} className="text-accent" /> : <X size={12} />}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </section>
  );
}

interface Entry { id: string; question: string; hits: number; created_at: string; invalidated_at: string | null; invalidated_reason: string | null; found: boolean; sources: string[] }
interface LiveData { scope: string; entries: Entry[]; stats: { requests: number; exact: number; semantic: number; miss: number; miss_ms: number; hit_ms: number; cost_usd: number; miss_cost: number } }

function Live({ admin }: { admin: boolean }) {
  const { role } = useRole();
  const [data, setData] = useState<LiveData | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch(`/api/cache?role=${role}`);
    if (r.ok) setData(await r.json());
  }, [role]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading data for the selected role
    load();
  }, [load]);
  const act = async (action: string) => {
    setBusy(action);
    setMsg(null);
    try {
      const r = await fetch("/api/admin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setMsg(
        action === "apply-updates"
          ? `Applied ${d.applied.length} updated documents (${d.applied.map((x: { title: string }) => x.title).join("; ")}). ${d.invalidatedAnswers} cached answer(s) invalidated.`
          : action === "reset"
            ? `Restored the original documents. ${d.invalidatedAnswers} cached answer(s) invalidated.`
            : `Cleared ${d.cleared} cached answers.`,
      );
      load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const s = data?.stats;
  const live = data?.entries.filter((e) => !e.invalidated_at) ?? [];
  const dead = data?.entries.filter((e) => e.invalidated_at) ?? [];
  return (
    <section className="mt-12">
      <Eyebrow>The live cache for {ROLES[role].label}</Eyebrow>
      <p className="mt-2 max-w-3xl text-[14px] leading-relaxed text-muted">
        Entries are partitioned by access scope ({data?.scope ?? "…"}): an answer built from HR documents can never be served to someone without HR access, however similar the question. When a document changes, every answer that cited it is invalidated in the same step.
      </p>
      {s && (
        <Card className="mt-4 grid grid-cols-2 gap-5 p-4 md:grid-cols-5">
          <Stat label="Questions asked" value={s.requests} hint="all users" />
          <Stat label="Served from cache" value={s.requests ? `${Math.round(((s.exact + s.semantic) / s.requests) * 100)}%` : "—"} hint={`${s.exact} identical, ${s.semantic} similar`} />
          <Stat label="Latency, fresh" value={s.miss_ms ? ms(s.miss_ms) : "—"} />
          <Stat label="Latency, cached" value={s.hit_ms ? ms(s.hit_ms) : "—"} />
          <Stat label="Cost per fresh answer" value={s.miss_cost ? usd(s.miss_cost) : "—"} hint="a cached one costs $0" />
        </Card>
      )}
      {admin && (
        <Card className="mt-3 flex flex-wrap items-center gap-2 p-3">
          <span className="mr-auto text-[12.5px] text-muted">Document update demo: publish a revised travel policy and a corrected Q3 press release, then see the answers that cited them invalidated.</span>
          <Button variant="outline" onClick={() => act("apply-updates")} disabled={!!busy}>{busy === "apply-updates" && <Loader2 size={13} className="animate-spin" />}Publish updates</Button>
          <Button variant="ghost" onClick={() => act("reset")} disabled={!!busy}>Restore originals</Button>
          <Button variant="ghost" onClick={() => act("clear-cache")} disabled={!!busy}>Clear cache</Button>
        </Card>
      )}
      {msg && <div className="mt-3"><Note tone="accent">{msg}</Note></div>}
      <Card className="mt-3 divide-y divide-line">
        {!live.length && <div className="px-4 py-6 text-center text-[13px] text-faint">No cached answers for this access scope yet. Ask something on the Ask page.</div>}
        {live.map((e) => (
          <div key={e.id} className="flex items-start gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px]">{e.question}</div>
              <div className="truncate text-[12px] text-faint">{e.found ? `cites ${e.sources.join("; ")}` : "not found (kept for 1 hour)"}</div>
            </div>
            <Pill tone={e.hits ? "accent" : "neutral"}>{e.hits} hit{e.hits === 1 ? "" : "s"}</Pill>
          </div>
        ))}
        {dead.map((e) => (
          <div key={e.id} className="flex items-start gap-3 px-4 py-2.5 opacity-75">
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] line-through decoration-faint">{e.question}</div>
              <div className="text-[12px] text-warn">Invalidated: {e.invalidated_reason}</div>
            </div>
            <Pill tone="warn">invalidated</Pill>
          </div>
        ))}
      </Card>
    </section>
  );
}

function Rules() {
  const rules = [
    ["Scope before similarity", "The cache key includes the asker's access groups. Similarity is compared only within one scope."],
    ["Cheap checks first", "Exact match costs one indexed lookup and no model call. The semantic check needs the question's embedding, which the request needs anyway."],
    ["Guard what embeddings blur", "Years, numbers, codes and names barely move an embedding and completely change an answer. Compare them literally."],
    ["Same evidence, same answer", "Reuse only if a fresh search still finds what the cached answer cited. This also catches a newer document that should now answer instead."],
    ["Invalidate by source", "Each entry lists the documents it cited. Changing, superseding or deleting one invalidates every dependent answer at once, with a TTL as a backstop."],
    ["Cache “not found” briefly", "A missing answer may be added tomorrow; a one-hour TTL keeps a refusal from outliving the gap."],
  ];
  return (
    <section className="mt-12">
      <Eyebrow>Design rules this cache follows</Eyebrow>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {rules.map(([t, d]) => (
          <Card key={t} className="p-4">
            <div className="text-[13.5px] font-semibold">{t}</div>
            <div className="mt-1 text-[13px] leading-relaxed text-muted">{d}</div>
          </Card>
        ))}
      </div>
    </section>
  );
}
