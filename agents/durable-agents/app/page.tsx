import Link from "next/link";
import { AutoRefresh, NewTicketForm } from "@/components/actions";
import { Card, Empty, PageHeader, Pill, Stat, StatusPill, TableWrap, td, th, time, usd } from "@/components/ui";
import { FAULTS, FAULT_INFO, chaosEnabled } from "@/lib/chaos";
import { counts, listTickets } from "@/lib/console-data";
import { EXAMPLE_TICKETS } from "@/lib/seed";
import { db, requireOperator } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function Inbox() {
  await requireOperator();
  const pool = await db();
  const [tickets, c] = await Promise.all([listTickets(pool), counts(pool)]);
  return (
    <>
      <AutoRefresh />
      <PageHeader eyebrow="Inbox" title="Refund tickets">
        Tickets arrive from the intake API or the form below. The agent reads each one, checks the order and the refund policy, refunds, emails the customer and closes the ticket. Large refunds wait for you.
      </PageHeader>

      <div className="mb-8 grid grid-cols-2 gap-4 sm:grid-cols-5">
        <Card className="p-4">
          <Stat label="In progress" value={c.active} />
        </Card>
        <Card className="p-4">
          <Stat label="Waiting for approval" value={c.approvals} hint={c.approvals ? <Link className="underline underline-offset-2" href="/approvals">Review</Link> : undefined} />
        </Card>
        <Card className="p-4">
          <Stat label="Need a person" value={c.needs_human} />
        </Card>
        <Card className="p-4">
          <Stat label="Dead letters" value={c.dead} hint={c.dead ? <Link className="underline underline-offset-2" href="/dead-letter">Retry</Link> : undefined} />
        </Card>
        <Card className="col-span-2 p-4 sm:col-span-1">
          <Stat label="Resolved or denied" value={c.done} />
        </Card>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0">
          <h2 className="mb-3 font-serif text-[1.3rem]">Recent tickets</h2>
          {tickets.length === 0 ? (
            <Empty>No tickets yet. Submit one with the form, or POST to /api/tickets.</Empty>
          ) : (
            <Card>
              <TableWrap>
                <table className="w-full min-w-[640px]">
                  <thead className="border-b border-line">
                    <tr>
                      <th className={th}>Ticket</th>
                      <th className={th}>Status</th>
                      <th className={th}>Run</th>
                      <th className={`${th} text-right`}>Model cost</th>
                      <th className={th}>Updated (UTC)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tickets.map((t) => (
                      <tr key={t.id} className="border-b border-line last:border-0 hover:bg-wash/50">
                        <td className={td}>
                          <Link href={`/tickets/${t.id}`} className="font-medium text-ink hover:underline">
                            {t.subject}
                          </Link>
                          <div className="mt-0.5 text-[12.5px] text-faint">
                            {t.customerName} · {t.orderId ?? "no order"}
                            {t.chaos && (
                              <Pill tone="warn" className="ml-2">
                                chaos: {t.chaos}
                              </Pill>
                            )}
                          </div>
                        </td>
                        <td className={td}>
                          <StatusPill status={t.status} />
                        </td>
                        <td className={td}>
                          {t.runStatus ? <StatusPill status={t.runStatus} /> : "–"}
                          {t.attempts > 1 && <div className="mt-1 text-[12px] text-faint">attempt {t.attempts}</div>}
                        </td>
                        <td className={`${td} text-right tabular-nums text-muted`}>{usd(t.costUsd)}</td>
                        <td className={`${td} tabular-nums text-muted`}>{time(t.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Card>
          )}
        </div>
        <div className="min-w-0">
          <h2 className="mb-3 font-serif text-[1.3rem]">New ticket</h2>
          <Card className="p-4">
            <NewTicketForm examples={EXAMPLE_TICKETS} faults={FAULTS.map((f) => ({ id: f, label: FAULT_INFO[f].label, what: FAULT_INFO[f].what }))} chaosEnabled={chaosEnabled()} />
          </Card>
          <p className="mt-3 text-[12.5px] leading-relaxed text-faint">
            Machines submit with <code className="rounded bg-wash px-1">POST /api/tickets</code> and an API key; see the README. Resubmitting the same <code className="rounded bg-wash px-1">externalId</code> returns the first ticket.
          </p>
        </div>
      </div>
    </>
  );
}
