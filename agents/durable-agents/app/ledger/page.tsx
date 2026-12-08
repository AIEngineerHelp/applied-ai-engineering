import Link from "next/link";
import { AutoRefresh } from "@/components/actions";
import { Card, Empty, PageHeader, Pill, Section, StatusPill, TableWrap, money, td, th, time } from "@/components/ui";
import { providerConfig } from "@/lib/config";
import { ledger } from "@/lib/console-data";
import { db, requireOperator } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function Ledger() {
  await requireOperator();
  const l = await ledger(await db());
  const providers = providerConfig();
  const duplicateOrders = new Set(
    Object.entries(
      l.refunds.reduce<Record<string, number>>((acc, r) => {
        if (r.status === "succeeded") acc[r.orderId] = (acc[r.orderId] ?? 0) + 1;
        return acc;
      }, {}),
    )
      .filter(([, n]) => n > 1)
      .map(([o]) => o),
  );
  return (
    <>
      <AutoRefresh everyMs={3000} />
      <PageHeader eyebrow="Ledger" title="What really happened">
        The providers&apos; own records, not the agent&apos;s. Every refund and email the service sends carries an idempotency key derived from the ticket; when a retry or a resumed step repeats a call, the provider answers from the key and the &ldquo;repeats&rdquo; column goes up instead of a second row appearing. Payments: {providers.payments}. Email: {providers.email}.
      </PageHeader>

      <Section title="Refunds" lede={duplicateOrders.size ? "Rows without a key come from the naive benchmark, which sends none." : undefined}>
        {l.refunds.length === 0 ? (
          <Empty>No refunds yet.</Empty>
        ) : (
          <Card>
            <TableWrap>
              <table className="w-full min-w-[720px]">
                <thead className="border-b border-line">
                  <tr>
                    <th className={th}>Refund</th>
                    <th className={th}>Order</th>
                    <th className={`${th} text-right`}>Amount</th>
                    <th className={th}>Idempotency key</th>
                    <th className={`${th} text-right`}>Repeats</th>
                    <th className={th}>Status</th>
                    <th className={th}>At (UTC)</th>
                  </tr>
                </thead>
                <tbody>
                  {l.refunds.map((r) => {
                    const ticket = (l.ticketByOrder[r.orderId] ?? []).find((t) => r.key?.includes(t.id)) ?? (l.ticketByOrder[r.orderId] ?? [])[0];
                    return (
                      <tr key={r.id} className="border-b border-line last:border-0">
                        <td className={`${td} font-mono text-[12px]`}>{r.id}</td>
                        <td className={td}>
                          {ticket && ticket.source !== "benchmark" ? (
                            <Link className="hover:underline" href={`/tickets/${ticket.id}`}>
                              {r.orderId}
                            </Link>
                          ) : (
                            r.orderId
                          )}
                          {duplicateOrders.has(r.orderId) && (
                            <Pill tone="bad" className="ml-2">
                              duplicate
                            </Pill>
                          )}
                        </td>
                        <td className={`${td} text-right tabular-nums`}>{money(r.amountCents)}</td>
                        <td className={`${td} font-mono text-[12px] text-muted`}>{r.key ?? <span className="text-bad">none</span>}</td>
                        <td className={`${td} text-right tabular-nums`}>{r.replays}</td>
                        <td className={td}>
                          <StatusPill status={r.status} />
                        </td>
                        <td className={`${td} tabular-nums text-muted`}>{time(r.createdAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          </Card>
        )}
      </Section>

      <Section title="Emails">
        {l.emails.length === 0 ? (
          <Empty>No emails yet.</Empty>
        ) : (
          <Card>
            <TableWrap>
              <table className="w-full min-w-[720px]">
                <thead className="border-b border-line">
                  <tr>
                    <th className={th}>To</th>
                    <th className={th}>Subject</th>
                    <th className={th}>Idempotency key</th>
                    <th className={`${th} text-right`}>Repeats</th>
                    <th className={th}>Status</th>
                    <th className={th}>At (UTC)</th>
                  </tr>
                </thead>
                <tbody>
                  {l.emails.map((m) => (
                    <tr key={m.id} className="border-b border-line last:border-0">
                      <td className={td}>{m.to}</td>
                      <td className={td}>{m.subject}</td>
                      <td className={`${td} font-mono text-[12px] text-muted`}>{m.key ?? <span className="text-bad">none</span>}</td>
                      <td className={`${td} text-right tabular-nums`}>{m.replays}</td>
                      <td className={td}>
                        <StatusPill status={m.status} />
                      </td>
                      <td className={`${td} tabular-nums text-muted`}>{time(m.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Card>
        )}
      </Section>
    </>
  );
}
