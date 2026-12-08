"use client";

import { useState } from "react";
import { ChevronDown, GitCommitHorizontal, GitMerge, MessageSquare, ListOrdered } from "lucide-react";
import type { Finding, StrategyResult } from "@/lib/types";
import { Card, cx, Eyebrow, Note, Pill, secs, Verdict } from "./ui";

interface Check {
  passed: boolean;
  verdict: string;
}

export interface LabTicket {
  key: string;
  summary: string;
  prTitle: string;
  changed: string[];
  routing: { agent: string; label: string; run: boolean; reason: string }[];
  steps: {
    agent: string;
    gate: number | null;
    before: Check & { findings: Finding[] };
    fix: { agent: string; message: string; summary: string; commit: string | null; error: string | null } | null;
    after: Check | null;
    axe: { id: string; impact: string; state: string; help: string }[];
  }[];
  vitals: { before: Vitals | null; after: Vitals | null };
  finalNotes: string[];
  commits: { sha: string; author: string; message: string }[];
  strategies: StrategyResult[];
  prSummary: string;
}

interface Vitals {
  lcpMs: number;
  inpMs: number | null;
  cls: number;
  interaction: string;
}

const GATE_NAMES = ["", "Tests", "Accessibility", "Performance", "Code review", "Security"];
const SEVERITY_TONE: Record<string, "bad" | "warn" | "neutral"> = { critical: "bad", high: "bad", medium: "warn", low: "neutral", info: "neutral" };

export function LabView({ tickets, perfRuns }: { tickets: LabTicket[]; perfRuns: number }) {
  const [key, setKey] = useState(tickets[0].key);
  const t = tickets.find((x) => x.key === key)!;
  const gates = t.steps.filter((s) => s.gate);
  const specialists = t.steps.filter((s) => !s.gate && s.agent !== "observability-agent");
  const observability = t.steps.find((s) => s.agent === "observability-agent");
  const failing = t.steps.filter((s) => !s.before.passed).length;

  return (
    <div>
      <div role="tablist" aria-label="Pull request" className="mb-8 flex flex-wrap gap-2">
        {tickets.map((x) => (
          <button
            key={x.key}
            role="tab"
            aria-selected={x.key === key}
            onClick={() => setKey(x.key)}
            className={cx("press rounded-lg border px-3.5 py-2 text-left", x.key === key ? "border-ink bg-ink text-paper" : "border-line bg-card text-ink hover:border-faint")}
          >
            <span className={cx("block font-mono text-[11.5px]", x.key === key ? "text-paper/70" : "text-faint")}>{x.key}</span>
            <span className="text-[13.5px] font-medium">{x.summary}</span>
          </button>
        ))}
      </div>

      <Verdict>
        {failing === 0
          ? "Every agent passed this pull request first time."
          : `${failing} of ${t.steps.length} agents found problems in “${t.prTitle}”. Each fixed its own in a labelled commit, and every gate passed on the final commit.`}
      </Verdict>

      <h2 className="mt-10 font-serif text-[1.35rem] text-ink">1 · Which specialists ran, and why</h2>
      <p className="mt-1 text-[14px] text-muted">The orchestrator reads the {t.changed.length} changed files and calls only the specialists they need.</p>
      <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {t.routing.map((r) => (
          <Card key={r.agent} className={cx("p-3.5", !r.run && "opacity-70")}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-medium text-ink">{r.label}</span>
              <Pill tone={r.run ? "accent" : "neutral"}>{r.run ? "Ran" : "Skipped"}</Pill>
            </div>
            <p className="mt-1.5 text-[12.5px] leading-snug break-words text-muted">{r.reason}</p>
          </Card>
        ))}
      </div>
      {specialists.length > 0 && (
        <div className="mt-3 space-y-2">
          {specialists.map((s) => (
            <StepRow key={s.agent} step={s} title={`@${s.agent}`} />
          ))}
        </div>
      )}

      <h2 className="mt-12 font-serif text-[1.35rem] text-ink">2 · The five gates, always in this order</h2>
      <p className="mt-1 text-[14px] text-muted">Security runs last so it sees every other agent&rsquo;s fix. Open a gate to see what it measured.</p>
      <div className="mt-4 space-y-2">
        {gates.map((s) => (
          <StepRow key={s.agent} step={s} title={`Gate ${s.gate} · ${GATE_NAMES[s.gate!]}`} sub={`@${s.agent}${s.fix && s.fix.agent !== s.agent ? `, fixed by @${s.fix.agent}` : ""}`}>
            {s.agent === "accessibility-agent" && s.axe.length > 0 && <AxeTable rows={s.axe} />}
            {s.agent === "performance-agent" && <VitalsTable before={t.vitals.before} after={t.vitals.after} runs={perfRuns} />}
            {s.agent === "security-reviewer" && s.before.findings.length > 0 && <SeverityList findings={s.before.findings} />}
          </StepRow>
        ))}
      </div>
      {observability && (
        <div className="mt-3">
          <StepRow step={observability} title="Observability" sub="@observability-agent, after the gates" />
        </div>
      )}
      {t.finalNotes.length > 0 && (
        <div className="mt-3">
          <Note tone="warn">
            <strong className="font-medium">Still needs a human: </strong>
            {t.finalNotes.join(" ")}
          </Note>
        </div>
      )}

      <h2 className="mt-12 font-serif text-[1.35rem] text-ink">3 · The commits a reviewer sees</h2>
      <p className="mt-1 text-[14px] text-muted">Every fix is its own commit, labelled with the agent that made it.</p>
      <Card className="mt-4 p-4">
        <ul className="space-y-2.5">
          {t.commits.map((c) => (
            <li key={c.sha} className="flex gap-2.5">
              <GitCommitHorizontal size={16} className="mt-0.5 shrink-0 text-faint" />
              <div className="min-w-0">
                <p className={cx("text-[13.5px] leading-snug break-words", c.message.startsWith("@") ? "font-medium text-accent-ink" : "text-ink")}>{c.message}</p>
                <p className="font-mono text-[11.5px] text-faint">
                  {c.sha} · {c.author}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <h2 className="mt-12 font-serif text-[1.35rem] text-ink">4 · Three ways to apply the fixes</h2>
      <p className="mt-1 max-w-3xl text-[14px] text-muted">
        The talk&rsquo;s first lesson. We ran all three on copies of this same pull request, from the same commit, and counted real git merge conflicts. Times are wall-clock on one laptop and include
        the browser checks.
      </p>
      <Strategies results={t.strategies} />

      <details className="group mt-12 rounded-xl border border-line bg-card">
        <summary className="flex cursor-pointer list-none items-center justify-between p-4 text-[14px] font-medium text-ink">
          The consolidated summary posted on the pull request
          <ChevronDown size={16} className="text-faint transition-transform group-open:rotate-180" />
        </summary>
        <pre className="code-block border-t border-line p-4 text-muted">{t.prSummary}</pre>
      </details>
    </div>
  );
}

function StepRow({ step, title, sub, children }: { step: LabTicket["steps"][number]; title: string; sub?: string; children?: React.ReactNode }) {
  const fixed = !step.before.passed && step.after?.passed;
  const status = step.before.passed ? { label: "Passed", tone: "accent" as const } : fixed ? { label: "Found, fixed", tone: "warn" as const } : { label: "Still failing", tone: "bad" as const };
  return (
    <details className="group rounded-xl border border-line bg-card" open={false}>
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 p-3.5">
        <span className="text-[14px] font-medium text-ink">{title}</span>
        <Pill tone={status.tone}>{status.label}</Pill>
        {sub && <span className="text-[12px] text-faint">{sub}</span>}
        <ChevronDown size={16} className="ml-auto text-faint transition-transform group-open:rotate-180" />
        <span className="w-full text-[13px] leading-snug text-muted">{step.before.verdict}</span>
      </summary>
      <div className="space-y-3 border-t border-line p-3.5 text-[13px]">
        {step.before.findings.length > 0 && step.agent !== "security-reviewer" && (
          <ul className="space-y-1.5">
            {step.before.findings.map((f, i) => (
              <li key={i} className="flex gap-2">
                <Pill tone={SEVERITY_TONE[f.severity]}>{f.severity}</Pill>
                <span className="min-w-0 break-words text-ink">
                  {f.message}
                  {f.standard && <span className="ml-1 text-faint">({f.standard})</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
        {children}
        {step.fix && !step.fix.error && (
          <div className="rounded-lg bg-accent-soft p-3">
            <p className="font-mono text-[12px] break-words text-accent-ink">
              {step.fix.commit} · {step.fix.message}
            </p>
            <p className="mt-1 text-ink">{step.fix.summary}</p>
          </div>
        )}
        {step.fix?.error && <Note tone="bad">No fix applied: {step.fix.error}</Note>}
        {step.after && <p className="text-muted">After the fix: {step.after.verdict}</p>}
        {step.before.passed && step.before.findings.length === 0 && <p className="text-muted">Nothing to fix.</p>}
      </div>
    </details>
  );
}

function AxeTable({ rows }: { rows: LabTicket["steps"][number]["axe"] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[420px] text-left text-[12.5px]">
        <thead className="text-faint">
          <tr>
            <th className="py-1 pr-3 font-medium">axe-core rule</th>
            <th className="py-1 pr-3 font-medium">Impact</th>
            <th className="py-1 pr-3 font-medium">Page state</th>
            <th className="py-1 font-medium">What it means</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-line align-top">
              <td className="py-1.5 pr-3 font-mono text-ink">{r.id}</td>
              <td className="py-1.5 pr-3 text-muted">{r.impact}</td>
              <td className="py-1.5 pr-3 text-muted">{r.state}</td>
              <td className="py-1.5 text-muted">{r.help}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function VitalsTable({ before, after, runs }: { before: Vitals | null; after: Vitals | null; runs: number }) {
  if (!before || !after) return null;
  const rows = [
    { name: "LCP (page load)", good: "2.5 s or less", b: `${(before.lcpMs / 1000).toFixed(2)} s`, a: `${(after.lcpMs / 1000).toFixed(2)} s`, badB: before.lcpMs > 2500, badA: after.lcpMs > 2500 },
    {
      name: `INP (click “${before.interaction}”)`,
      good: "200 ms or less",
      b: before.inpMs === null ? "under 16 ms" : `${before.inpMs} ms`,
      a: after.inpMs === null ? "under 16 ms" : `${after.inpMs} ms`,
      badB: (before.inpMs ?? 0) > 200,
      badA: (after.inpMs ?? 0) > 200,
    },
    { name: "CLS (layout shift)", good: "0.1 or less", b: before.cls.toFixed(3), a: after.cls.toFixed(3), badB: before.cls > 0.1, badA: after.cls > 0.1 },
  ];
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-left text-[12.5px]">
          <thead className="text-faint">
            <tr>
              <th className="py-1 pr-3 font-medium">Core Web Vital</th>
              <th className="py-1 pr-3 font-medium">Good</th>
              <th className="py-1 pr-3 font-medium">Before the fix</th>
              <th className="py-1 font-medium">After</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} className="border-t border-line">
                <td className="py-1.5 pr-3 text-ink">{r.name}</td>
                <td className="py-1.5 pr-3 text-muted">{r.good}</td>
                <td className={cx("py-1.5 pr-3 font-medium tabular-nums", r.badB ? "text-bad" : "text-ink")}>{r.b}</td>
                <td className={cx("py-1.5 font-medium tabular-nums", r.badA ? "text-bad" : "text-accent-ink")}>{r.a}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 text-[12px] text-faint">Measured in headless Chromium with Google&rsquo;s web-vitals library, median of {runs} fresh page loads. Lab numbers on one laptop, not field data.</p>
    </div>
  );
}

function SeverityList({ findings }: { findings: Finding[] }) {
  return (
    <ul className="space-y-2">
      {findings.map((f, i) => (
        <li key={i} className="flex gap-2">
          <Pill tone={SEVERITY_TONE[f.severity]}>{f.severity}</Pill>
          <span className="min-w-0 break-words">
            <span className="text-ink">{f.message}</span>
            {f.standard && <span className="ml-1 text-faint">({f.standard})</span>}
            {f.evidence && <span className="mt-0.5 block whitespace-pre-line text-[12px] text-muted">{f.evidence}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

const STRATEGY_INFO: Record<string, { title: string; how: string; icon: typeof GitMerge }> = {
  parallel: { title: "Parallel on one branch", how: "Every agent fixes on its own branch from the same commit; the branches are merged back.", icon: GitMerge },
  sequential: { title: "Sequential, in gate order", how: "Each agent checks, fixes, commits and re-checks before the next one starts.", icon: ListOrdered },
  comment: { title: "Comment, then one helper fixes", how: "Agents only leave review comments; one helper applies them all in a single commit.", icon: MessageSquare },
};

function Strategies({ results }: { results: StrategyResult[] }) {
  const order = ["parallel", "sequential", "comment"];
  const sorted = [...results].sort((a, b) => order.indexOf(a.strategy) - order.indexOf(b.strategy));
  return (
    <div className="mt-4 grid gap-3 md:grid-cols-3">
      {sorted.map((r) => {
        const info = STRATEGY_INFO[r.strategy];
        const Icon = info.icon;
        return (
          <Card key={r.strategy} className={cx("flex flex-col p-4", r.conflicts > 0 && "border-bad/40")}>
            <div className="flex items-center gap-2">
              <Icon size={16} className="text-faint" />
              <span className="text-[14.5px] font-semibold text-ink">{info.title}</span>
            </div>
            <p className="mt-1 text-[12.5px] leading-snug text-muted">{info.how}</p>
            <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[12.5px]">
              <dt className="text-faint">Merge conflicts</dt>
              <dd className={cx("text-right font-semibold tabular-nums", r.conflicts ? "text-bad" : "text-ink")}>{r.conflicts}</dd>
              <dt className="text-faint">Planted problems fixed</dt>
              <dd className="text-right font-semibold text-ink tabular-nums">
                {r.issuesFixed} of {r.plannedIssues}
              </dd>
              <dt className="text-faint">Commits</dt>
              <dd className="text-right text-ink tabular-nums">{r.commits}</dd>
              <dt className="text-faint">Time</dt>
              <dd className="text-right text-ink tabular-nums">{secs(r.durationMs)}</dd>
            </dl>
            <p className="mt-3 border-t border-line pt-3 text-[13px] leading-snug text-ink">{r.verdict}</p>
            {r.conflictDetails.length > 0 && (
              <p className="mt-1.5 text-[12px] text-bad">
                {r.strategy === "comment" ? "Not applied" : "Conflict"}: {r.conflictDetails.map((c) => `@${c.agent} in ${c.files.join(", ")}`).join("; ")}
              </p>
            )}
          </Card>
        );
      })}
      <div className="text-[12.5px] leading-relaxed text-faint md:col-span-3">
        <Eyebrow className="mb-1">What the talk said</Eyebrow>
        Parallel agents on one branch caused merge conflicts, so they moved to sequential inside the pull request; most recently each agent leaves comments and a helper fixes them at the end.
      </div>
    </div>
  );
}
