import Link from "next/link";
import { Card, Empty, PageHeader, TableWrap, dateTime, td, th } from "@/components/ui";
import { auditLog } from "@/lib/console-data";
import { db, requireOperator } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function Audit() {
  await requireOperator();
  const rows = await auditLog(await db());
  return (
    <>
      <PageHeader eyebrow="Audit log" title="Who did what">
        Every ticket submission, side effect, approval, takeover, dead letter, kill-switch change and sign-in, with the person or worker that did it. Append-only from the application.
      </PageHeader>
      {rows.length === 0 ? (
        <Empty>Nothing yet.</Empty>
      ) : (
        <Card>
          <TableWrap>
            <table className="w-full min-w-[720px]">
              <thead className="border-b border-line">
                <tr>
                  <th className={th}>When</th>
                  <th className={th}>Actor</th>
                  <th className={th}>Action</th>
                  <th className={th}>Target</th>
                  <th className={th}>Details</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id} className="border-b border-line last:border-0">
                    <td className={`${td} whitespace-nowrap tabular-nums text-muted`}>{dateTime(a.at)}</td>
                    <td className={`${td} max-w-[220px] truncate font-mono text-[12px]`} title={a.actor}>
                      {a.actor}
                    </td>
                    <td className={`${td} whitespace-nowrap`}>{a.action.replace(/_/g, " ")}</td>
                    <td className={`${td} font-mono text-[12px]`}>
                      {a.target?.startsWith("tkt_") ? (
                        <Link className="hover:underline" href={`/tickets/${a.target}`}>
                          {a.target}
                        </Link>
                      ) : (
                        (a.target ?? "–")
                      )}
                    </td>
                    <td className={`${td} font-mono text-[11.5px] break-all text-faint`}>
                      {Object.entries(a.data)
                        .filter(([, v]) => v !== null && v !== undefined)
                        .map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
                        .join(" ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      )}
    </>
  );
}
