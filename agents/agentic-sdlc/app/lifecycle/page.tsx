import { LifecycleStepper, type LifecycleTicket } from "@/components/lifecycle-stepper";
import { PendingDecisions } from "@/components/pending-decisions";
import { PageHeader } from "@/components/ui";
import { loadResults } from "@/lib/app-data";

export default function LifecyclePage() {
  const results = loadResults();
  const tickets: LifecycleTicket[] = results.tickets.map((t) => ({
    key: t.ticket.key,
    summary: t.ticket.summary,
    description: t.ticket.description,
    priority: t.ticket.priority,
    reporter: t.ticket.reporter,
    planted: t.score.planted,
    openQuestions: t.spec.openQuestions,
    gatesGreen: t.gatesGreen,
    timeline: t.timeline.map(({ id, kind, actor, title, text, stage }) => ({ id, kind, actor, title, text, stage })),
    commits: t.commits.map((c) => ({ sha: c.sha, author: c.author, message: c.message })),
    specCommits: (t.specCommits ?? []).map((c) => ({ sha: c.sha, author: c.author, message: c.message })),
  }));
  return (
    <>
      <PageHeader eyebrow="Lifecycle" title="Follow one ticket from request to production">
        <p>
          Pick a ticket, then press <strong className="font-medium text-ink">Next step</strong> to move through the flow one handoff at a time. The agents&rsquo; work is replayed from the
          recorded offline run. The two human decisions are yours: nothing moves past them until you choose.
        </p>
      </PageHeader>
      <PendingDecisions />
      <LifecycleStepper tickets={tickets} />
    </>
  );
}
