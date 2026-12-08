import Link from "next/link";
import { ApprovalButtons, AutoRefresh } from "@/components/actions";
import { Card, Empty, PageHeader, StatusPill, dateTime, money } from "@/components/ui";
import { approvalsQueue } from "@/lib/console-data";
import { loadPolicy } from "@/lib/policy";
import { db, requireOperator } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function Approvals() {
  await requireOperator();
  const all = await approvalsQueue(await db());
  const pending = all.filter((a) => a.status === "pending");
  const decided = all.filter((a) => a.status !== "pending").slice(0, 20);
  const threshold = loadPolicy().approvalThresholdCents;
  return (
    <>
      <AutoRefresh everyMs={2000} />
      <PageHeader eyebrow="Approvals" title="Refunds waiting for you">
        Any refund over {money(threshold)} pauses the run (a LangGraph <code className="rounded bg-wash px-1 text-[13px]">interrupt()</code>) before money moves. The pause is stored in the run&apos;s checkpoint, so it survives restarts. Your decision resumes it on the next free worker.
      </PageHeader>
      {pending.length === 0 ? (
        <Empty>Nothing is waiting. Submit the &ldquo;Large refund&rdquo; example ticket from the inbox to see one.</Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {pending.map((a) => (
            <Card key={a.id} className="p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-serif text-[1.7rem] leading-none">{money(a.amountCents)}</span>
                <span className="text-[12px] text-faint">requested {dateTime(a.requestedAt)}</span>
              </div>
              <Link href={`/tickets/${a.ticketId}`} className="mt-3 block font-medium hover:underline">
                {a.subject}
              </Link>
              <p className="text-[13px] text-muted">
                {a.customerName} · {a.orderId}
              </p>
              <blockquote className="mt-3 border-l-2 border-line pl-3 text-[13.5px] leading-relaxed text-muted">{a.body}</blockquote>
              <p className="mt-3 text-[13px] text-muted">{a.reason}</p>
              <div className="mt-4">
                <ApprovalButtons approvalId={a.id} />
              </div>
            </Card>
          ))}
        </div>
      )}
      {decided.length > 0 && (
        <section className="mt-12">
          <h2 className="mb-3 font-serif text-[1.3rem]">Recent decisions</h2>
          <Card>
            <ul>
              {decided.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 text-[13.5px] last:border-0">
                  <span className="min-w-0">
                    <Link href={`/tickets/${a.ticketId}`} className="font-medium hover:underline">
                      {money(a.amountCents)} · {a.subject}
                    </Link>
                    <span className="block text-[12.5px] text-faint">
                      {a.decidedBy} · {dateTime(a.decidedAt)}
                      {a.note ? ` · "${a.note}"` : ""}
                    </span>
                  </span>
                  <StatusPill status={a.status} />
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}
    </>
  );
}
