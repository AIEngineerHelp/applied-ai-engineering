import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { AgentCardPicker } from "@/components/agent-card-picker";
import { FlowDiagram } from "@/components/flow-diagram";
import { ReportedNumbers } from "@/components/reported-numbers";
import { Card, cx, Eyebrow, PageHeader, Section, TALK_URL, Verdict } from "@/components/ui";
import { loadAgentCards } from "@/lib/app-data";

const CURRENT_STATE = [
  { phase: "Plan", steps: [["01", "Plan & prioritise"], ["02", "Write user story", "2 to 4 weeks, sometimes months"], ["03", "Break down story"], ["04", "Size & dependencies"]] },
  { phase: "Build", steps: [["05", "Write code & unit test"], ["06", "Open PR & branch"], ["07", "Review code"], ["08", "Build & merge"]] },
  { phase: "Verify", steps: [["09", "QA & regression", "About 3 weeks, always at the end"], ["10", "Build acceptance"]] },
  { phase: "Release", steps: [["11", "Retail pilot"], ["12", "Retail rollout"]] },
];

const GRID = [
  { head: "Outcomes", general: "Must be true before moving on", requirements: "Requirements are clear, aligned and cross-functional." },
  { head: "AI does", general: "Synthesise, draft, implement, monitor", requirements: "Writes testable requirements. Captures dependencies." },
  { head: "Human does", general: "Add context, judge, manage stakeholders", requirements: "Brings the ideas. Audits what the agent wrote." },
  { head: "Human decides", general: "Approve, reject, escalate", requirements: "Prioritises. Approves the requirements." },
];

const RULES = [
  ["Humans judge, agents execute.", "Two decisions stay human: approving the spec and merging the pull request."],
  ["Context lives where agents can see it.", "The repository and the ticket are durable; chat is not."],
  ["The same bar for agents and humans.", "Agent commits clear the same five gates as anyone's."],
  ["Auditable always.", "Every agent action and human decision is logged."],
];

export default function ProcessPage() {
  const cards = loadAgentCards();
  return (
    <>
      <PageHeader eyebrow="Process" title="Agents take on execution. Humans make the decisions.">
        <p>
          This example rebuilds, in code you can run, the software lifecycle Levi Strauss &amp; Co. described in the GitHub Universe 2026 talk{" "}
          <a className="text-accent-ink underline underline-offset-2" href={TALK_URL}>
            &ldquo;17 agents, one SDLC&rdquo;
          </a>
          : one orchestrator, specialist agents written as Markdown files, five quality gates and exactly two human decisions. It runs on a small fictional store app,
          Fernhill Associate. It is our reconstruction from the public talk, not their code.
        </p>
      </PageHeader>

      <ReportedNumbers />

      <Section title="Before: 12 handoffs, 6 roles, months" lede="The team started by mapping how work moved before agents. Two steps were the long poles in the tent.">
        <Verdict>Most of the time went into waiting between people, so the question became: how do we stop the waiting?</Verdict>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {CURRENT_STATE.map((col) => (
            <Card key={col.phase} className="p-4">
              <Eyebrow>{col.phase}</Eyebrow>
              <ol className="mt-3 space-y-2">
                {col.steps.map(([n, label, pole]) => (
                  <li key={n} className={cx("rounded-lg px-3 py-2 text-[13.5px]", pole ? "bg-warn-soft text-ink" : "bg-wash text-muted")}>
                    <span className="mr-2 font-mono text-[11.5px] text-faint">{n}</span>
                    <span className={pole ? "font-medium" : ""}>{label}</span>
                    {pole && <span className="mt-0.5 block text-[12px] text-warn">Long pole: {pole}</span>}
                  </li>
                ))}
              </ol>
            </Card>
          ))}
        </div>
      </Section>

      <Section title="The four-part grid" lede="Every step became an outcome, and each outcome was split four ways. Separating “human does” from “human decides” keeps accountability with a person.">
        <div className="overflow-hidden rounded-xl border border-line bg-card">
          <div className="grid sm:grid-cols-4">
            {GRID.map((g, i) => (
              <div key={g.head} className={cx("border-line p-4", i > 0 && "border-t sm:border-t-0 sm:border-l")}>
                <Eyebrow className={g.head.startsWith("Human") ? "text-warn" : g.head === "AI does" ? "text-accent" : ""}>{g.head}</Eyebrow>
                <p className="mt-2 text-[13px] text-muted">{g.general}</p>
                <p className="mt-3 border-t border-dashed border-line pt-3 text-[14px] leading-snug text-ink">
                  <span className="mb-1 block text-[11px] font-medium text-faint">Requirements</span>
                  {g.requirements}
                </p>
              </div>
            ))}
          </div>
        </div>
      </Section>

      <Section title="One cell, one card" lede="The “AI does” cell becomes an agent. Before building one, answer five questions. Pick any of the agents in this example to see its card, taken from its .agent.md file.">
        <AgentCardPicker cards={cards} />
      </Section>

      <Section title="The flow, end to end" lede="Green boxes are agents, the two dark boxes are people, and the amber tags are signals that move work along. Production telemetry feeds the next requirement.">
        <FlowDiagram />
        <div className="mt-5">
          <Link href="/lifecycle" className="press inline-flex h-10 items-center gap-2 rounded-lg bg-ink px-4 text-[14px] font-medium text-paper hover:bg-ink/85">
            Step through it with a real ticket <ArrowRight size={15} />
          </Link>
        </div>
      </Section>

      <Section title="The rules they run on">
        <div className="grid gap-3 sm:grid-cols-2">
          {RULES.map(([rule, why]) => (
            <Card key={rule} className="p-4">
              <p className="font-serif text-[1.1rem] text-ink">{rule}</p>
              <p className="mt-1 text-[13.5px] text-muted">{why}</p>
            </Card>
          ))}
        </div>
      </Section>
    </>
  );
}
