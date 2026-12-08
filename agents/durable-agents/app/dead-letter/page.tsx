import Link from "next/link";
import { AutoRefresh, RetryButton } from "@/components/actions";
import { Card, Empty, PageHeader, Pill, dateTime } from "@/components/ui";
import { queueConfig } from "@/lib/config";
import { deadLetters } from "@/lib/console-data";
import { db, requireOperator } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function DeadLetter() {
  await requireOperator();
  const runs = await deadLetters(await db());
  return (
    <>
      <AutoRefresh everyMs={3000} />
      <PageHeader eyebrow="Dead letters" title="Runs that kept failing">
        A run is retried with backoff up to {queueConfig().maxAttempts} times; a worker that dies counts as a failed attempt. After that it stops here instead of retrying forever. Fix the cause, then retry: the run resumes from its last checkpoint, and every side effect already made is answered from its idempotency key.
      </PageHeader>
      {runs.length === 0 ? (
        <Empty>No dead letters. Submit a ticket with the &ldquo;Crash on every attempt&rdquo; fault to see one.</Empty>
      ) : (
        <div className="space-y-3">
          {runs.map((r) => (
            <Card key={r.runId} className="flex flex-wrap items-start justify-between gap-4 p-4">
              <div className="min-w-0 flex-1">
                <Link href={`/tickets/${r.ticketId}`} className="font-medium hover:underline">
                  {r.subject}
                </Link>
                <p className="text-[12.5px] text-faint">
                  {r.customerName} · {r.attempts} of {r.maxAttempts} attempts · {dateTime(r.finishedAt)}
                  {r.chaos && (
                    <Pill tone="warn" className="ml-2">
                      chaos: {r.chaos}
                    </Pill>
                  )}
                </p>
                <p className="mt-2 font-mono text-[12px] leading-relaxed break-words text-bad">{r.lastError}</p>
              </div>
              <RetryButton runId={r.runId} />
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
