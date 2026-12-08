import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, Minus, Pause, X } from "lucide-react";
import { ApprovalButtons, AutoRefresh, RetryButton } from "@/components/actions";
import { Card, Eyebrow, Note, Pill, StatusPill, Verdict, cx, money, secs, time, usd } from "@/components/ui";
import { FAULT_INFO, type Fault } from "@/lib/chaos";
import { ticketDetail } from "@/lib/console-data";
import { db, requireOperator } from "@/lib/server";
import { STEP_LABELS, describeEvent, headline, resumePoint, stepViews, truthCheck, type StepState } from "@/lib/timeline";
import type { Step } from "@/lib/agent/steps";

export const dynamic = "force-dynamic";

const TERMINAL = ["succeeded", "handed_off", "dead", "cancelled"];

function Marker({ state }: { state: StepState }) {
  const base = "grid size-6 shrink-0 place-items-center rounded-full";
  switch (state) {
    case "done":
      return (
        <span className={cx(base, "bg-accent text-paper")}>
          <Check size={13} strokeWidth={3} />
        </span>
      );
    case "running":
      return (
        <span className={cx(base, "border-2 border-ink")}>
          <span className="breathe size-2.5 rounded-full bg-ink" />
        </span>
      );
    case "interrupted":
      return (
        <span className={cx(base, "bg-bad-soft text-bad")}>
          <X size={13} strokeWidth={3} />
        </span>
      );
    case "waiting":
      return (
        <span className={cx(base, "bg-warn-soft text-warn")}>
          <Pause size={12} strokeWidth={3} />
        </span>
      );
    case "skipped":
      return (
        <span className={cx(base, "text-faint")}>
          <Minus size={13} />
        </span>
      );
    default:
      return <span className={cx(base, "border border-line")} />;
  }
}

const STATE_TEXT: Record<StepState, string> = { done: "done", running: "running", interrupted: "interrupted", waiting: "waiting for you", skipped: "not needed", pending: "" };

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOperator();
  const { id } = await params;
  if (!/^tkt_\w{1,60}$/.test(id)) notFound();
  const d = await ticketDetail(await db(), id);
  if (!d) notFound();
  const steps = stepViews(d);
  const head = headline(d, new Date(d.now).getTime());
  const truth = truthCheck(d);
  const resume = resumePoint(d.events);
  const run = d.run;
  const live = run && !TERMINAL.includes(run.status);
  const t0 = run ? new Date(run.createdAt).getTime() : 0;

  return (
    <>
      {live && <AutoRefresh everyMs={1000} />}
      <Link href="/" className="mb-5 inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
        <ArrowLeft size={14} /> Inbox
      </Link>
      <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Eyebrow>
            Ticket {d.ticket.id}
            {d.ticket.externalId ? ` · external ${d.ticket.externalId}` : ""}
          </Eyebrow>
          <h1 className="mt-2 font-serif text-[1.9rem] leading-tight tracking-tight">{d.ticket.subject}</h1>
          <p className="mt-1 text-[14px] text-muted">
            {d.ticket.customerName} &lt;{d.ticket.customerEmail}&gt; · {d.ticket.orderId ?? "no order given"} · via {d.ticket.source}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {run?.chaos && <Pill tone="warn">chaos: {FAULT_INFO[run.chaos as Fault]?.label ?? run.chaos}</Pill>}
          <StatusPill status={d.ticket.status} />
        </div>
      </header>

      <div className="mb-8 max-w-3xl">
        <Verdict tone={head.tone}>{head.text}</Verdict>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-8">
          <section>
            <h2 className="mb-3 font-serif text-[1.3rem]">Steps</h2>
            <Card>
              <ol>
                {steps.map((s, i) => (
                  <li key={s.step} className={cx("flex gap-3 px-4 py-3.5", i < steps.length - 1 && "border-b border-line")}>
                    <div className="flex flex-col items-center pt-0.5">
                      <Marker state={s.state} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        <span className={cx("text-[14.5px] font-medium", s.state === "pending" || s.state === "skipped" ? "text-faint" : "text-ink")}>{s.label}</span>
                        <span className="flex items-center gap-2 text-[12px] text-faint tabular-nums">
                          {s.runs > 1 && <Pill tone="warn">ran {s.runs}×</Pill>}
                          {s.chaos && <Pill tone="bad">fault: {s.chaos}</Pill>}
                          {STATE_TEXT[s.state]}
                          {s.durationMs !== null && ` · ${secs(s.durationMs)}`}
                        </span>
                      </div>
                      {s.detail && s.state !== "pending" && <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{s.detail}</p>}
                      {s.calls.length > 0 && (
                        <ul className="mt-2 space-y-1 font-mono text-[11.5px] leading-relaxed">
                          {s.calls.map((c, j) => (
                            <li key={j} className={cx("break-words", c.ok ? "text-muted" : "text-warn")}>
                              {c.ok ? "✓" : "✗"} {c.call}
                              {c.try > 1 ? ` · try ${c.try}` : ""}
                              {c.attempt ? ` · attempt ${c.attempt}` : ""}
                              {!c.ok && ` · ${c.kind === "invalid_output" ? "malformed reply" : c.kind}${c.willRetry ? (c.waitMs !== undefined ? ` → retry in ${c.waitMs} ms` : " → ask again") : " → not retried"}`}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            </Card>
            {run && !TERMINAL.includes(run.status) && (
              <p className="mt-3 text-[13px] leading-relaxed text-muted">
                <span className="font-medium text-ink">Resume point.</span>{" "}
                {resume.after
                  ? `If the worker died now, the next one would resume after "${STEP_LABELS[resume.after as Step]?.toLowerCase()}"${resume.inFlight ? ` and run "${STEP_LABELS[resume.inFlight as Step]?.toLowerCase()}" again` : ""}.`
                  : "No step has been checkpointed yet; a new worker would start from the beginning."}
                {d.checkpoint && ` ${d.checkpoint.count} checkpoints saved; latest ${d.checkpoint.id.slice(0, 13)}…`}
              </p>
            )}
          </section>

          <section>
            <h2 className="mb-3 font-serif text-[1.3rem]">Trace</h2>
            <Card>
              {d.events.length === 0 ? (
                <p className="px-4 py-5 text-[13.5px] text-muted">Waiting for a worker to pick this up.</p>
              ) : (
                <ol className="max-h-[520px] overflow-y-auto">
                  {d.events.map((e) => (
                    <li key={e.id} className="grid grid-cols-[64px_minmax(0,1fr)] gap-3 border-b border-line px-4 py-2 text-[13px] last:border-0 sm:grid-cols-[64px_150px_minmax(0,1fr)]">
                      <span className="tabular-nums text-faint">+{((new Date(e.at).getTime() - t0) / 1000).toFixed(1)} s</span>
                      <span className="hidden truncate font-mono text-[11.5px] leading-5 text-faint sm:block" title={e.worker ?? ""}>
                        {e.worker ? `${e.worker}${e.attempt ? ` #${e.attempt}` : ""}` : ""}
                      </span>
                      <span className={cx("min-w-0 break-words", ["chaos", "attempt_failed", "dead_lettered", "lease_lost", "budget_stop"].includes(e.kind) ? "text-bad" : e.kind === "taken_over" || e.kind === "interrupted" ? "text-warn" : "text-ink")}>
                        {describeEvent(e)}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          </section>
        </div>

        <aside className="min-w-0 space-y-6">
          {d.approval?.status === "pending" && (
            <Card className="border-warn/40 p-4">
              <Eyebrow className="text-warn">Needs your approval</Eyebrow>
              <p className="mt-2 font-serif text-[1.6rem] leading-tight">{money(d.approval.amountCents)}</p>
              <p className="mt-1 text-[13.5px] leading-relaxed text-muted">{d.approval.reason} The run is paused; no money has moved.</p>
              <div className="mt-3">
                <ApprovalButtons approvalId={d.approval.id} />
              </div>
            </Card>
          )}
          {d.approval && d.approval.status !== "pending" && (
            <Note tone={d.approval.status === "approved" ? "accent" : "neutral"}>
              {money(d.approval.amountCents)} {d.approval.status} by {d.approval.decidedBy} at {time(d.approval.decidedAt)} UTC{d.approval.note ? `: "${d.approval.note}"` : "."}
            </Note>
          )}
          {run?.status === "dead" && (
            <Card className="p-4">
              <Eyebrow className="text-bad">Dead letter</Eyebrow>
              <p className="mt-2 text-[13px] leading-relaxed break-words text-muted">{run.lastError}</p>
              <div className="mt-3">
                <RetryButton runId={run.id} />
              </div>
            </Card>
          )}

          <Card className="p-4">
            <Eyebrow>What really happened</Eyebrow>
            <p className={cx("mt-2 text-[13.5px] leading-relaxed", truth.tone === "bad" ? "text-bad" : "text-ink")}>{truth.text}</p>
            {d.refunds.length > 0 && (
              <ul className="mt-3 space-y-2">
                {d.refunds.map((r) => (
                  <li key={r.id} className="rounded-lg bg-wash px-3 py-2 text-[12.5px]">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium text-ink">Refund {money(r.amountCents)}</span>
                      <StatusPill status={r.status} />
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] break-all text-faint">
                      {r.id} · key {r.key ?? "none"}
                      {r.replays > 0 && ` · ${r.replays} repeat${r.replays > 1 ? "s" : ""} answered from the key`}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {d.emails.length > 0 && (
              <ul className="mt-2 space-y-2">
                {d.emails.map((m) => (
                  <li key={m.id} className="rounded-lg bg-wash px-3 py-2 text-[12.5px]">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium text-ink">Email: {m.subject}</span>
                      <StatusPill status={m.status} />
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] break-all text-faint">
                      {m.id} · key {m.key ?? "none"}
                      {m.replays > 0 && ` · ${m.replays} repeat${m.replays > 1 ? "s" : ""} answered from the key`}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {run && (
            <Card className="p-4">
              <Eyebrow>Run</Eyebrow>
              <dl className="mt-2 grid grid-cols-[110px_minmax(0,1fr)] gap-y-1.5 text-[13px]">
                <dt className="text-faint">Status</dt>
                <dd>
                  <StatusPill status={run.status} />
                </dd>
                <dt className="text-faint">Attempt</dt>
                <dd className="tabular-nums">
                  {run.attempts} of {run.maxAttempts}
                </dd>
                <dt className="text-faint">Worker</dt>
                <dd className="truncate font-mono text-[12px]" title={run.leaseOwner ?? ""}>
                  {run.leaseOwner ?? "none"}
                </dd>
                {run.leaseExpiresAt && (
                  <>
                    <dt className="text-faint">Lease until</dt>
                    <dd className="tabular-nums">{time(run.leaseExpiresAt)} UTC</dd>
                  </>
                )}
                <dt className="text-faint">Thread</dt>
                <dd className="truncate font-mono text-[12px]">{run.threadId}</dd>
              </dl>
              <div className="mt-4 space-y-3">
                <BudgetBar label="Model spend" used={run.costUsd} limit={run.budgetUsd} format={usd} />
                <BudgetBar label="Model calls" used={run.modelCalls} limit={run.budgetCalls} format={(n) => String(n)} />
              </div>
              <p className="mt-2 text-[11.5px] text-faint">{run.tokens.toLocaleString()} tokens. The offline scripted model&apos;s tokens and dollars are illustrative.</p>
            </Card>
          )}

          <Card className="p-4">
            <Eyebrow>Customer wrote</Eyebrow>
            <p className="mt-2 text-[13.5px] leading-relaxed whitespace-pre-wrap text-ink">{d.ticket.body}</p>
            {d.order && (
              <div className="mt-3 border-t border-line pt-3 text-[13px] text-muted">
                <div className="font-medium text-ink">
                  {d.order.id} · {money(d.order.totalCents)}
                </div>
                <ul className="mt-1">
                  {d.order.items.map((i, k) => (
                    <li key={k}>
                      {i.qty} × {i.name} ({money(i.priceCents)})
                    </li>
                  ))}
                </ul>
                <div className="mt-1 text-[12px] text-faint">{d.order.deliveredAt ? `Delivered ${d.order.deliveredAt.slice(0, 10)}` : "Not delivered"}</div>
              </div>
            )}
          </Card>
        </aside>
      </div>
    </>
  );
}

function BudgetBar({ label, used, limit, format }: { label: string; used: number; limit: number; format: (n: number) => string }) {
  const pct = Math.min(100, limit > 0 ? (used / limit) * 100 : 0);
  return (
    <div>
      <div className="mb-1 flex justify-between text-[12px]">
        <span className="text-muted">{label}</span>
        <span className="tabular-nums text-faint">
          {format(used)} of {format(limit)}
        </span>
      </div>
      <div className="bar-track">
        <div className={cx("bar", pct >= 100 && "!bg-bad")} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
