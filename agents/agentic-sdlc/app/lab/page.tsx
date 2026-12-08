import { LabView, type LabTicket } from "@/components/lab-view";
import { PageHeader } from "@/components/ui";
import { loadResults } from "@/lib/app-data";
import type { VitalsReport } from "@/lib/gates/performance";

export default function LabPage() {
  const results = loadResults();
  const tickets: LabTicket[] = results.tickets.map((t) => ({
    key: t.ticket.key,
    summary: t.ticket.summary,
    prTitle: t.ticket.prTitle,
    changed: t.routing.changed,
    routing: t.routing.decisions.map(({ agent, label, run, reason }) => ({ agent, label, run, reason })),
    steps: t.steps.map((s) => ({
      agent: s.agent,
      gate: s.gate,
      before: { passed: s.check.passed, verdict: s.check.verdict, findings: s.check.findings },
      fix: s.fix ? { agent: s.fix.agent, message: s.fix.message, summary: s.fix.summary, commit: s.fix.commit, error: s.fix.error ?? null } : null,
      after: s.recheck ? { passed: s.recheck.passed, verdict: s.recheck.verdict } : null,
      axe: (s.agent === "accessibility-agent" ? ((s.check.measurements?.axeViolations as { id: string; impact: string; state: string; help: string }[]) ?? []) : []).map(({ id, impact, state, help }) => ({ id, impact, state, help })),
    })),
    vitals: {
      before: t.vitals.before ? pick(t.vitals.before) : null,
      after: t.vitals.after ? pick(t.vitals.after) : null,
    },
    finalNotes: t.final.flatMap((c) => c.findings.filter((f) => f.severity === "info").map((f) => f.message)),
    commits: t.commits.map((c) => ({ sha: c.sha, author: c.author, message: c.message })),
    strategies: t.strategies,
    prSummary: t.prSummary,
  }));
  return (
    <>
      <PageHeader eyebrow="PR review lab" title="What the agents do to one pull request">
        <p>
          Each ticket&rsquo;s pull request was built with problems planted in it. Pick one to see which specialists the orchestrator chose and why, what each gate measured in a real browser,
          the labelled commits that fixed it, and how three ways of applying fixes compare on the same pull request.
        </p>
      </PageHeader>
      <LabView tickets={tickets} perfRuns={results.environment.perfRuns} />
    </>
  );
}

function pick(v: VitalsReport) {
  return { lcpMs: v.lcpMs, inpMs: v.inpMs, cls: v.cls, interaction: v.interaction };
}
