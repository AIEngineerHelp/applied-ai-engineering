import Link from "next/link";
import { AutoRefresh, KillSwitchControl } from "@/components/actions";
import { Card, Eyebrow, PageHeader, Section, StatusPill, Stat, TableWrap, cx, dateTime, money, secs, td, th, usd } from "@/components/ui";
import { budgets } from "@/lib/console-data";
import { modelConfig } from "@/lib/config";
import { loadPolicy } from "@/lib/policy";
import { db, requireOperator } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function Budgets() {
  await requireOperator();
  const b = await budgets(await db());
  const policy = loadPolicy();
  const dailyPct = Math.min(100, (b.today / b.limits.dailyUsd) * 100);
  return (
    <>
      <AutoRefresh everyMs={3000} />
      <PageHeader eyebrow="Budgets and controls" title="Spend, limits and the kill switch">
        Budgets are checked before every model call, against totals stored in Postgres, so a resumed run continues with what it already spent. Model: {modelConfig().mode === "scripted" ? "the offline scripted model (token counts and dollars are illustrative)" : "Gemini"}.
      </PageHeader>

      <div className="mb-10 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card className="p-5">
          <Eyebrow>Today (UTC)</Eyebrow>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-serif text-[2rem] leading-none tabular-nums">{usd(b.today)}</span>
            <span className="text-[13px] text-muted">of {usd(b.limits.dailyUsd)} daily budget</span>
          </div>
          <div className="bar-track mt-3">
            <div className={cx("bar", dailyPct >= 100 && "!bg-bad")} style={{ width: `${dailyPct}%` }} />
          </div>
          <div className="mt-5 grid grid-cols-3 gap-4">
            <Stat label="Per run" value={usd(b.limits.runUsd)} />
            <Stat label="Calls per run" value={b.limits.runModelCalls} />
            <Stat label="Graph steps" value={b.limits.maxGraphSteps} />
          </div>
          <p className="mt-4 text-[12.5px] leading-relaxed text-faint">When a limit is reached the run stops before the next call and the ticket goes to a person. Change limits with RUN_BUDGET_USD, RUN_BUDGET_CALLS, DAILY_BUDGET_USD and RUN_MAX_STEPS.</p>
        </Card>

        <Card className={cx("p-5", b.killSwitch.engaged && "border-bad/50")}>
          <div id="kill-switch" className="scroll-mt-24">
            <Eyebrow className={b.killSwitch.engaged ? "text-bad" : undefined}>Kill switch</Eyebrow>
            <p className="mt-2 font-serif text-[1.35rem] leading-snug">{b.killSwitch.engaged ? "Side effects are paused." : "Side effects are allowed."}</p>
            <p className="mt-1 text-[13.5px] leading-relaxed text-muted">
              {b.killSwitch.engaged
                ? `Engaged by ${b.killSwitch.by} at ${dateTime(b.killSwitch.at)}. Runs stop before their next refund, email or ticket update and wait; reading and drafting continue.`
                : "Engaging it stops every refund, email and ticket update at its next check. Runs park instead of failing, and resume from their checkpoints when you release it."}
            </p>
            <div className="mt-4">
              <KillSwitchControl engaged={b.killSwitch.engaged} />
            </div>
          </div>
        </Card>
      </div>

      <Section title="Recent runs by spend">
        <Card>
          <TableWrap>
            <table className="w-full min-w-[640px]">
              <thead className="border-b border-line">
                <tr>
                  <th className={th}>Ticket</th>
                  <th className={th}>Status</th>
                  <th className={`${th} text-right`}>Spend</th>
                  <th className={`${th} text-right`}>Calls</th>
                  <th className={`${th} text-right`}>Tokens</th>
                </tr>
              </thead>
              <tbody>
                {b.runs.map((r) => (
                  <tr key={r.runId} className="border-b border-line last:border-0">
                    <td className={td}>
                      <Link href={`/tickets/${r.ticketId}`} className="hover:underline">
                        {r.subject}
                      </Link>
                    </td>
                    <td className={td}>
                      <StatusPill status={r.status} />
                    </td>
                    <td className={`${td} text-right tabular-nums ${r.costUsd >= r.budgetUsd ? "text-bad" : ""}`}>
                      {usd(r.costUsd)} <span className="text-faint">/ {usd(r.budgetUsd)}</span>
                    </td>
                    <td className={`${td} text-right tabular-nums`}>
                      {r.modelCalls} <span className="text-faint">/ {r.budgetCalls}</span>
                    </td>
                    <td className={`${td} text-right tabular-nums text-muted`}>{Number(r.tokens).toLocaleString()}</td>
                  </tr>
                ))}
                {b.runs.length === 0 && (
                  <tr>
                    <td className={`${td} text-muted`} colSpan={5}>
                      No model calls yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      </Section>

      <div className="grid gap-8 md:grid-cols-2">
        <Section title="Workers" lede={`Each worker runs up to ${b.queue.concurrency} tickets at once and holds a ${secs(b.queue.leaseMs)} lease, renewed every ${secs(b.queue.heartbeatMs)}.`}>
          <Card>
            <ul>
              {b.workers.map((w) => {
                const alive = w.status !== "stopped" && w.ageS < (b.queue.leaseMs / 1000) * 2;
                return (
                  <li key={w.id} className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5 text-[13px] last:border-0">
                    <span className="min-w-0 truncate font-mono text-[12px]">{w.id}</span>
                    <span className="flex shrink-0 items-center gap-2 text-[12px] text-faint tabular-nums">
                      {alive ? `${w.running} running · seen ${Math.round(w.ageS)} s ago` : w.status === "stopped" ? "stopped" : `silent for ${Math.round(w.ageS)} s`}
                      <span className={cx("size-2 rounded-full", alive ? "bg-accent" : "bg-line")} />
                    </span>
                  </li>
                );
              })}
              {b.workers.length === 0 && <li className="px-4 py-3 text-[13px] text-muted">No workers have started.</li>}
            </ul>
          </Card>
        </Section>
        <Section title="Refund policy" lede="config/refund-policy.json, evaluated by code. The model reads tickets; it never decides whether money moves.">
          <Card className="p-4 text-[13.5px] leading-relaxed">
            <ul className="space-y-1.5 text-muted">
              <li>Refund window: {policy.refundWindowDays} days from delivery.</li>
              <li>Change of mind: within {policy.changedMindWindowDays} days.</li>
              <li>Approval needed above {money(policy.approvalThresholdCents)}.</li>
              <li>Never more than the order total minus earlier refunds, and only to the order&apos;s own customer.</li>
              <li>Reasons: {Object.entries(policy.reasons).map(([k, v]) => `${k.replace("_", " ")} → ${v.replace(/_/g, " ")}`).join("; ")}.</li>
            </ul>
          </Card>
        </Section>
      </div>
    </>
  );
}
