"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, GitCommitHorizontal, RotateCcw, X } from "lucide-react";
import { Button, Card, cx, Eyebrow, Note, Pill } from "./ui";

export interface LifecycleStep {
  id: number;
  kind: string;
  actor: string;
  title: string;
  text: string;
  stage: string;
}

export interface LifecycleTicket {
  key: string;
  summary: string;
  description: string;
  priority: string;
  reporter: string;
  planted: number;
  openQuestions: string[];
  gatesGreen: boolean;
  timeline: LifecycleStep[];
  commits: { sha: string; author: string; message: string }[];
  specCommits: { sha: string; author: string; message: string }[];
}

const STAGES = [
  { id: "plan", label: "Plan" },
  { id: "requirements", label: "Requirements" },
  { id: "spec-gate", label: "Approve spec" },
  { id: "build", label: "Build" },
  { id: "specialists", label: "Specialists" },
  { id: "gates", label: "Gates" },
  { id: "observe", label: "Observe" },
  { id: "deploy", label: "Deploy" },
  { id: "merge-gate", label: "Merge" },
  { id: "production", label: "Production" },
];

const KIND_STYLE: Record<string, string> = {
  agent: "border-line bg-card",
  system: "border-line bg-card",
  pr: "border-line bg-card",
  commit: "border-accent/40 bg-accent-soft",
  signal: "border-warn/40 bg-warn-soft",
  human: "border-ink bg-ink text-paper",
};

function KindPill({ kind }: { kind: string }) {
  if (kind === "signal") return <Pill tone="warn">Signal</Pill>;
  if (kind === "commit") return <Pill tone="accent">Labelled commit</Pill>;
  if (kind === "pr") return <Pill>Pull request</Pill>;
  if (kind === "human") return <span className="rounded-full bg-paper/15 px-2 py-0.5 text-[11.5px] font-medium text-paper">Human decision</span>;
  return <Pill>Agent</Pill>;
}

type Rejected = { gate: "spec" | "merge" } | null;

export function LifecycleStepper({ tickets }: { tickets: LifecycleTicket[] }) {
  const [key, setKey] = useState<string | null>(null);
  const [shown, setShown] = useState(0);
  const [rejected, setRejected] = useState<Rejected>(null);
  const lastRef = useRef<HTMLLIElement>(null);
  const ticket = tickets.find((t) => t.key === key) ?? null;

  useEffect(() => {
    // Bring the newest step into view after a click (only moves when it is off screen).
    lastRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [shown, rejected]);

  const start = (k: string) => {
    setKey(k);
    setShown(1);
    setRejected(null);
  };

  if (!ticket) {
    return (
      <div>
        <Eyebrow>Step 1 · Pick a ticket</Eyebrow>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          {tickets.map((t) => (
            <button key={t.key} onClick={() => start(t.key)} className="press group rounded-xl border border-line bg-card p-4 text-left hover:border-faint">
              <div className="flex items-center gap-2">
                <span className="font-mono text-[12px] text-faint">{t.key}</span>
                <Pill tone={t.priority === "High" ? "warn" : "neutral"}>{t.priority}</Pill>
              </div>
              <div className="mt-1.5 font-serif text-[1.15rem] leading-snug text-ink">{t.summary}</div>
              <p className="mt-1.5 line-clamp-3 text-[13px] leading-relaxed text-muted">{t.description}</p>
              <span className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-accent-ink">
                Start <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  const steps = ticket.timeline.slice(0, shown);
  const next = ticket.timeline[shown];
  const atGate = next?.kind === "human" && !rejected;
  const gate: "spec" | "merge" = next?.stage === "spec-gate" ? "spec" : "merge";
  const done = !next && !rejected;
  const current = rejected ? (rejected.gate === "spec" ? "spec-gate" : "merge-gate") : atGate ? next.stage : (steps.at(-1)?.stage ?? "plan");
  const currentIndex = STAGES.findIndex((s) => s.id === current);
  const builtShown = steps.some((s) => s.stage === "build");
  const visibleCommits = ticket.commits.filter((c, i) => (i < 2 && builtShown) || steps.some((s) => s.kind === "commit" && s.title === c.message));
  const specShown = steps.some((s) => s.actor === "implementation-planner");
  const signals = steps.filter((s) => s.kind === "signal");

  const approve = () => setShown(shown + 1);
  const reject = () => setRejected({ gate });

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Button variant="outline" onClick={() => setKey(null)}>
          <RotateCcw size={14} /> Pick another ticket
        </Button>
        <span className="text-[13.5px] text-muted">
          <span className="font-mono text-faint">{ticket.key}</span> {ticket.summary}
        </span>
      </div>

      <ol className="mb-6 flex flex-wrap gap-1.5" aria-label="Where this ticket is">
        {STAGES.map((s, i) => (
          <li
            key={s.id}
            aria-current={i === currentIndex ? "step" : undefined}
            className={cx(
              "rounded-full px-2.5 py-1 text-[12px]",
              i === currentIndex ? "bg-ink font-medium text-paper" : i < currentIndex ? "bg-accent-soft text-accent-ink" : "bg-wash text-faint",
              (s.id === "spec-gate" || s.id === "merge-gate") && i !== currentIndex && "ring-1 ring-ink/30",
            )}
          >
            {s.label}
          </li>
        ))}
      </ol>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0">
          <ol className="space-y-2.5">
            {steps.map((s, i) => (
              <li key={s.id} ref={i === steps.length - 1 && !atGate && !rejected ? lastRef : undefined} className={cx("rise rounded-xl border p-3.5", KIND_STYLE[s.kind] ?? KIND_STYLE.agent)}>
                <div className="flex flex-wrap items-center gap-2">
                  <KindPill kind={s.kind} />
                  <span className={cx("text-[12.5px] font-medium", s.kind === "human" ? "text-paper/80" : "text-faint")}>{s.actor}</span>
                </div>
                <p className={cx("mt-1.5 text-[14.5px] font-medium leading-snug", s.kind === "human" ? "text-paper" : "text-ink")}>{s.title}</p>
                {s.text && <p className={cx("mt-1 text-[13.5px] leading-relaxed", s.kind === "human" ? "text-paper/75" : "text-muted")}>{s.text}</p>}
              </li>
            ))}

            {atGate && (
              <li ref={lastRef} className="rise rounded-xl border-2 border-ink bg-card p-4">
                <Eyebrow className="text-ink">Your decision · human gate {gate === "spec" ? "1 of 2" : "2 of 2"}</Eyebrow>
                <p className="mt-2 font-serif text-[1.25rem] leading-snug text-ink">
                  {gate === "spec" ? "Approve the Spec Approval PR?" : "Review and merge the pull request?"}
                </p>
                {gate === "spec" ? (
                  <div className="mt-2 text-[13.5px] leading-relaxed text-muted">
                    <p>The requirements agent wrote the spec, the spec agent the tests and the planner the plan. Nothing gets built until a person approves.</p>
                    {ticket.openQuestions.length > 0 ? (
                      <div className="mt-2">
                        <Note tone="warn">
                          <strong className="font-medium">The agent asked {ticket.openQuestions.length === 1 ? "a question" : `${ticket.openQuestions.length} questions`} instead of guessing:</strong>
                          <ul className="mt-1 list-disc pl-4">
                            {ticket.openQuestions.map((q) => (
                              <li key={q}>{q}</li>
                            ))}
                          </ul>
                        </Note>
                      </div>
                    ) : (
                      <p className="mt-1">The ticket was clear: no open questions.</p>
                    )}
                  </div>
                ) : (
                  <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
                    {ticket.gatesGreen ? "All five gates are green on the final commit." : "Not every gate is green."} You read one summary per agent and the labelled commits, then decide. No agent can merge.
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button onClick={approve}>
                    <Check size={15} /> {gate === "spec" ? "Approve and merge the spec" : "Approve and merge"}
                  </Button>
                  <Button variant="outline" onClick={reject}>
                    <X size={15} /> Reject
                  </Button>
                </div>
              </li>
            )}

            {rejected && (
              <li ref={lastRef} className="rise rounded-xl border border-bad/40 bg-bad-soft p-4">
                <p className="font-medium text-bad">You rejected it.</p>
                <p className="mt-1 text-[13.5px] leading-relaxed text-ink">
                  {rejected.gate === "spec"
                    ? "The spec goes back to the requirements agent with your note, and the open questions stay on the Jira ticket. Nothing is built from a spec a person has not approved."
                    : "The pull request stays open and unmerged. Your note goes to the PR; the agents can address it, and the gates run again before it comes back to you."}
                </p>
                <Button className="mt-3" variant="outline" onClick={() => setRejected(null)}>
                  Change my mind
                </Button>
              </li>
            )}

            {done && (
              <li ref={lastRef} className="rise rounded-xl border border-accent/40 bg-accent-soft p-4">
                <p className="font-medium text-accent-ink">Shipped, and the loop closes.</p>
                <p className="mt-1 text-[13.5px] leading-relaxed text-ink">
                  Production telemetry (simulated here) became the next ticket. You made two decisions; the agents did everything between them, and every step is in the audit log.
                </p>
              </li>
            )}
          </ol>

          {!atGate && !rejected && !done && (
            <div className="sticky bottom-4 mt-4 flex justify-end">
              <Button onClick={() => setShown(shown + 1)} className="shadow-[0_8px_24px_-12px_rgba(0,0,0,0.4)]">
                Next step <ArrowRight size={15} />
              </Button>
            </div>
          )}
        </div>

        <aside className="space-y-4">
          <Card className="p-4">
            <Eyebrow>Signals</Eyebrow>
            {signals.length === 0 ? (
              <p className="mt-2 text-[13px] text-faint">None yet. Signals move work between agents and people.</p>
            ) : (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {signals.map((s) => (
                  <li key={s.id}>
                    <Pill tone="warn">{s.title}</Pill>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="p-4">
            <Eyebrow>Commits</Eyebrow>
            {!specShown && visibleCommits.length === 0 && <p className="mt-2 text-[13px] text-faint">Every change is a commit. They appear here as the agents make them.</p>}
            {specShown && (
              <>
                <p className="mt-2 text-[11.5px] font-medium text-faint">sdd branch (the spec)</p>
                <CommitList commits={ticket.specCommits} />
              </>
            )}
            {visibleCommits.length > 0 && (
              <>
                <p className="mt-3 text-[11.5px] font-medium text-faint">Pull request branch</p>
                <CommitList commits={visibleCommits} />
              </>
            )}
          </Card>
          <p className="px-1 text-[12px] leading-relaxed text-faint">
            Replaying the recorded offline run in <code>results/offline.json</code>: real git commits, real tests and real browser measurements, with offline stand-in agents. Your clicks choose
            which path you see.
          </p>
        </aside>
      </div>
    </div>
  );
}

function CommitList({ commits }: { commits: { sha: string; author: string; message: string }[] }) {
  return (
    <ul className="mt-1.5 space-y-1.5">
      {commits.map((c) => (
        <li key={c.sha} className="rise flex gap-2 text-[12.5px] leading-snug">
          <GitCommitHorizontal size={14} className="mt-0.5 shrink-0 text-faint" />
          <span className="min-w-0">
            <span className={cx("block break-words", c.message.startsWith("@") ? "font-medium text-accent-ink" : "text-ink")}>{c.message}</span>
            <span className="font-mono text-[11px] text-faint">
              {c.sha} · {c.author}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}
