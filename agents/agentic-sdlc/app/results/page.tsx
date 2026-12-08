import { Check, X } from "lucide-react";
import { ReportedNumbers } from "@/components/reported-numbers";
import { Card, cx, Note, PageHeader, Pill, Section, secs, Stat, usd, Verdict } from "@/components/ui";
import { loadResults } from "@/lib/app-data";

const STAGE_LABEL: Record<string, string> = {
  plan: "Product planner",
  requirements: "Requirements agent",
  spec: "Spec agent",
  "implementation-plan": "Implementation planner",
  build: "Build (recorded)",
  review: "Specialists, gates and observability (sequential)",
  "strategy-comparison": "Parallel and comment-then-fix runs",
  production: "Production loop",
};

const GROUPS = [
  { label: "Gate 1 · Tests", agents: ["qa-testrunner"] },
  { label: "Gate 2 · Accessibility", agents: ["accessibility-agent"] },
  { label: "Gate 3 · Performance", agents: ["performance-agent"] },
  { label: "Gate 4 · Code review", agents: ["code-reviewer"] },
  { label: "Gate 5 · Security", agents: ["security-reviewer"] },
  { label: "Specialist · Database", agents: ["database-agent"] },
  { label: "Specialist · API contract", agents: ["api-contract-agent"] },
  { label: "Observability", agents: ["observability-agent"] },
];

export default function ResultsPage() {
  const r = loadResults();
  const items = r.tickets.flatMap((t) => t.score.items.map((i) => ({ ...i, ticket: t.ticket.key })));
  const strategies = ["parallel", "sequential", "comment"].map((s) => {
    const all = r.tickets.map((t) => t.strategies.find((x) => x.strategy === s)!).filter(Boolean);
    return {
      strategy: s,
      conflicts: all.reduce((n, x) => n + x.conflicts, 0),
      fixed: all.reduce((n, x) => n + x.issuesFixed, 0),
      planted: all.reduce((n, x) => n + x.plannedIssues, 0),
      commits: all.reduce((n, x) => n + x.commits, 0),
      ms: all.reduce((n, x) => n + x.durationMs, 0),
    };
  });
  const stages = Object.keys(STAGE_LABEL)
    .map((stage) => ({ stage, ms: r.tickets.reduce((n, t) => n + (t.stageTimes.find((s) => s.stage === stage)?.ms ?? 0), 0) / r.tickets.length }))
    .filter((s) => s.ms > 0);
  const maxStage = Math.max(...stages.map((s) => s.ms));
  const date = new Date(r.generatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

  return (
    <>
      <PageHeader eyebrow="Results" title="What we measured">
        <p>
          One offline run over the three tickets, recorded on {date}. The agents were offline stand-ins applying prepared fixes; the git history, tests, browser checks and Web Vitals were real.
          Re-run it with <code className="rounded bg-wash px-1">npm run results</code>.
        </p>
      </PageHeader>

      <div className="mb-12">
        <Verdict>
          The gates caught {r.totals.caught} of {r.totals.planted} planted problems and the agents fixed {r.totals.fixed}
          {r.totals.rotationPending ? `; ${r.totals.rotationPending} leaked key was removed from the code but stays in the pushed history until a person rotates it, so it is not counted as fixed` : ""}. On the unchanged app, the same checks reported{" "}
          {r.totals.controlFalseAlarms === 0 ? "nothing" : `${r.totals.controlFalseAlarms} problems`}.
        </Verdict>
        <Card className="mt-5 grid grid-cols-2 gap-5 p-5 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Planted problems" value={r.totals.planted} hint="across 3 pull requests" />
          <Stat label="Caught by the right agent" value={r.totals.caught} />
          <Stat label="Fixed and re-verified" value={r.totals.fixed} hint={r.totals.rotationPending ? `+${r.totals.rotationPending} key rotation left to a person` : undefined} />
          <Stat label="False alarms" value={r.totals.falseAlarms + r.totals.controlFalseAlarms} hint="on the PRs and the clean app" />
          <Stat label="Model cost" value={usd(r.totals.usd)} hint="offline: no model calls" />
          <Stat label="Total run time" value={secs(r.totals.durationMs)} hint="one laptop, all three tickets" />
        </Card>
      </div>

      <Section title="Every planted problem, and who caught it" lede="Each pull request fixture has a written ground truth (fixtures/prs/<ticket>/ground-truth.json). “Fixed” means the agent's commit made the check pass again on the final commit. A hard-coded key that was pushed is not fixed until a person rotates it.">
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-[13px]">
            <thead className="text-[12px] text-faint">
              <tr>
                <th className="p-3 font-medium">PR</th>
                <th className="p-3 font-medium">Planted problem</th>
                <th className="p-3 font-medium">Expected agent</th>
                <th className="p-3 font-medium">Caught</th>
                <th className="p-3 font-medium">Fixed</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id} className="border-t border-line align-top">
                  <td className="p-3 font-mono text-[12px] text-faint">{i.ticket}</td>
                  <td className="p-3">
                    <span className="font-medium text-ink">{i.kind}</span>
                    <span className="block text-[12.5px] text-muted">{i.description}</span>
                  </td>
                  <td className="p-3 font-mono text-[12px] text-muted">@{i.agent}</td>
                  <td className="p-3">{i.caught ? <Check size={16} className="text-accent" aria-label="yes" /> : <X size={16} className="text-bad" aria-label="no" />}</td>
                  <td className="p-3">
                    {i.fixed ? (
                      <Check size={16} className="text-accent" aria-label="yes" />
                    ) : i.rotationPending ? (
                      <span className="text-[12.5px] text-muted">Removed from code; rotation pending</span>
                    ) : (
                      <X size={16} className="text-bad" aria-label="no" />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </Section>

      <Section title="By gate" lede="How many planted problems each gate or specialist was responsible for, and how many it caught.">
        <div className="grid gap-2 sm:grid-cols-2">
          {GROUPS.map((g) => {
            const mine = items.filter((i) => g.agents.includes(i.agent));
            const caught = mine.filter((i) => i.caught).length;
            return (
              <Card key={g.label} className="flex items-center justify-between p-3.5">
                <span className="text-[14px] text-ink">{g.label}</span>
                <span className="text-[13.5px] tabular-nums text-muted">
                  <span className="font-semibold text-ink">{caught}</span> of {mine.length} caught
                </span>
              </Card>
            );
          })}
        </div>
      </Section>

      <Section title="Three fix strategies, across all three pull requests" lede="Same commits, same agents, same fixes; only how the fixes reach the branch changes.">
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-[13px]">
            <thead className="text-[12px] text-faint">
              <tr>
                <th className="p-3 font-medium">Strategy</th>
                <th className="p-3 text-right font-medium">Merge conflicts</th>
                <th className="p-3 text-right font-medium">Problems fixed</th>
                <th className="p-3 text-right font-medium">Commits</th>
                <th className="p-3 text-right font-medium">Time</th>
              </tr>
            </thead>
            <tbody>
              {strategies.map((s) => (
                <tr key={s.strategy} className="border-t border-line">
                  <td className="p-3 text-ink">{{ parallel: "Parallel on one branch", sequential: "Sequential, in gate order", comment: "Comment, then one helper fixes" }[s.strategy]}</td>
                  <td className={cx("p-3 text-right font-semibold tabular-nums", s.conflicts ? "text-bad" : "text-ink")}>{s.conflicts}</td>
                  <td className="p-3 text-right tabular-nums text-ink">
                    {s.fixed} of {s.planted}
                  </td>
                  <td className="p-3 text-right tabular-nums text-muted">{s.commits}</td>
                  <td className="p-3 text-right tabular-nums text-muted">{secs(s.ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <p className="mt-3 text-[13px] leading-relaxed text-muted">
          Parallel branches conflicted where two agents edited the same lines (accessibility and performance on the quick-view image; accessibility and code review in the stock panel); the losing
          agent&rsquo;s fixes were dropped. Sequential never conflicts but makes every agent wait. Comment-then-fix needed one commit and no waiting, but its reviewers saw the pull request before
          anyone&rsquo;s fixes, so every gate runs again afterwards.
        </p>
      </Section>

      <Section title="Time per stage" lede="Average per ticket on one laptop. Browser checks dominate: the performance gate alone loads the page three times before and after its fix.">
        <Card className="space-y-3 p-5">
          {stages.map((s) => (
            <div key={s.stage} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[260px_1fr_70px]">
              <span className="text-[13px] text-ink">{STAGE_LABEL[s.stage]}</span>
              <span className="order-3 col-span-2 sm:order-none sm:col-span-1">
                <span className="bar-track block">
                  <span className="bar block" style={{ width: `${Math.max(1, (s.ms / maxStage) * 100)}%` }} />
                </span>
              </span>
              <span className="text-right text-[12.5px] tabular-nums text-muted">{secs(s.ms)}</span>
            </div>
          ))}
        </Card>
      </Section>

      <Section title="Cost">
        <Note>
          Offline mode makes no model calls, so this run cost {usd(r.totals.usd)}. One live Gemini run on 2026-11-14 (results/live.json) caught all 15 problems and fixed 11 (10 under the current rule, which counts a leaked key as fixed only after rotation), for about $0.26: every
          focused fix worked, but the three performance fixes ran past the 180 s timeout and one test fix was refused because its edit was ambiguous. The README has the details.
        </Note>
      </Section>

      <Section title="Existing repositories: the template helper" lede="The repo template helper compared the sample app with the starter kit and drafted a gap-fix pull request for an engineer to review.">
        <Card className="p-4 text-[13.5px]">
          <p className="text-ink">
            The sample app&rsquo;s CI runs <strong className="font-medium">{r.template.gaps.presentJobs.join(", ")}</strong>. Missing from the starter kit:{" "}
            {r.template.gaps.missingJobs.map((j) => (
              <Pill key={j} tone="warn" className="mr-1">
                {j}
              </Pill>
            ))}
          </p>
          {r.template.commit && <p className="mt-2 font-mono text-[12px] break-words text-accent-ink">{r.template.commit}</p>}
          <p className="mt-1 text-[12.5px] text-muted">Draft pull request #{r.template.pr}, never merged by the agent.</p>
        </Card>
      </Section>

      <Section title="What these numbers do not show">
        <ul className="max-w-3xl list-disc space-y-1.5 pl-5 text-[14px] leading-relaxed text-muted">
          <li>The problems were planted by us and the offline fixes were written by us, so “fixed” proves the pipeline works, not that a model would write those fixes.</li>
          <li>The detection numbers are in-sample: each detector was written knowing the problems planted here, and the only false-alarm control is the unchanged app.</li>
          <li>Three small pull requests are a demonstration, not a benchmark. The detectors are simple and would miss problems a careful reviewer finds.</li>
          <li>Web Vitals are lab numbers from headless Chromium on one laptop ({r.environment.platform}, Chromium {r.environment.chromium}), not field data.</li>
          <li>Production telemetry and the follow-up tickets come from simulated New Relic data.</li>
        </ul>
      </Section>

      <ReportedNumbers />
    </>
  );
}
