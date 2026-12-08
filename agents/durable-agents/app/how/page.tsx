import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Card, Eyebrow, Note, PageHeader, Pill, Section, TableWrap, cx, money, secs, td, th, usd } from "@/components/ui";
import type { ChaosReport, ScenarioResult } from "@/lib/chaos-suite";
import { requireOperator } from "@/lib/server";
import { snippet } from "@/lib/snippets";

export const dynamic = "force-dynamic";

interface Technique {
  id: string;
  title: string;
  failure: string;
  how: string;
  code: { file: string; region: string }[];
  scenarios: string[];
}

const TECHNIQUES: Technique[] = [
  {
    id: "checkpoints",
    title: "Checkpoints and a queue with leases",
    failure: "A worker dies mid-run. A plain loop keeps its progress in memory, so a restart begins again from the top and repeats everything, refunds included.",
    how: "Each run is a LangGraph thread. The Postgres checkpointer saves the state after every step. Runs sit in a Postgres queue: a worker claims one with FOR UPDATE SKIP LOCKED and holds a lease it renews with heartbeats. When the heartbeats stop, the lease expires and another worker claims the run and continues from the last checkpoint.",
    code: [
      { file: "lib/queue.ts", region: "queue-claim" },
      { file: "lib/agent/run.ts", region: "checkpoint-durability" },
      { file: "lib/agent/run.ts", region: "checkpoint-resume" },
    ],
    scenarios: ["crash", "crash-loop"],
  },
  {
    id: "idempotency",
    title: "Idempotency keys on every side effect",
    failure: "A resumed step, or a retry after a lost reply, calls the payment provider a second time. Without a key, that is a second refund.",
    how: "The key comes from the ticket, not the attempt: refund:<ticket>, email:<ticket>:<outcome>. The provider stores the first result under the key. A repeat with the same parameters gets that result back, and a repeat with different parameters is refused. The email is drafted in its own checkpointed step, so a resend carries exactly the same body. A per-ticket key cannot stop two tickets for one order, so the refund step also locks the order and re-checks its remaining balance at refund time.",
    code: [
      { file: "lib/agent/graph.ts", region: "idempotent-refund" },
      { file: "lib/adapters/payments.ts", region: "provider-idempotency" },
    ],
    scenarios: ["lost-reply", "crash", "duplicate-complaint"],
  },
  {
    id: "retries",
    title: "Bounded retries, only where they help",
    failure: "A rate-limited API gets hammered by immediate retries, and an error that will never go away is retried forever.",
    how: "Retry only rate limits (429), server errors (5xx) and a provider's \"still in progress\" (409). Back off exponentially with full jitter, up to a cap and a fixed number of tries per call. If the call still fails, the attempt fails and the queue retries the whole run later with its own backoff. After the last attempt, the run goes to the dead-letter queue.",
    code: [
      { file: "lib/retry.ts", region: "retry-policy" },
      { file: "lib/retry.ts", region: "backoff" },
    ],
    scenarios: ["rate-limit", "crash-loop"],
  },
  {
    id: "timeouts",
    title: "Timeouts, and when not to retry them",
    failure: "A slow provider hangs the run. Worse, the call that timed out may still finish on the provider's side.",
    how: "Every call has a deadline. A timed-out call is retried only if it is idempotent. Reads are idempotent, and so are writes that carry a key, so a slow email send is retried and the provider de-duplicates it. Model calls are not retried after a timeout: they were slow, not refused, and each retry pays for the tokens again. In this repository's agentic-sdlc live run, retrying timed-out model calls only multiplied the wait.",
    code: [
      { file: "lib/model/client.ts", region: "model-timeout" },
      { file: "lib/retry.ts", region: "retry-policy" },
    ],
    scenarios: ["slow-tool"],
  },
  {
    id: "approval",
    title: "A human approval that survives restarts",
    failure: "An agent refunds $480 because the policy check said yes. Nobody looked.",
    how: "Refunds over the threshold call LangGraph's interrupt(). The pause lives in the checkpoint, not in memory, so the worker releases the run and any worker can resume it later with Command({ resume }). LangGraph re-runs the interrupted node from the top on resume, so nothing with an effect goes before interrupt().",
    code: [{ file: "lib/agent/graph.ts", region: "approval-interrupt" }],
    scenarios: ["large-refund"],
  },
  {
    id: "budgets",
    title: "Budgets and a kill switch",
    failure: "A model that keeps returning malformed output is asked again, and again, at full price.",
    how: "Before every model call, check the run's spend and calls and the day's spend. The totals live in Postgres, so a resumed run keeps what it already spent. At the limit, the run stops before the next call and the ticket goes to a person (the check does not project that call's cost, so a run can overshoot by one call). A separate kill switch lets an operator pause every refund, email and ticket update at once. Runs park instead of failing.",
    code: [
      { file: "lib/budget.ts", region: "budget-check" },
      { file: "lib/operations.ts", region: "kill-switch" },
    ],
    scenarios: ["runaway-model"],
  },
];

function loadReport(): ChaosReport | null {
  const path = join(process.cwd(), "results", "chaos.json");
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as ChaosReport;
}

function Outcome({ ok }: { ok: boolean }) {
  return <Pill tone={ok ? "accent" : "bad"}>{ok ? "correct" : "wrong"}</Pill>;
}

function ScenarioLine({ s }: { s: ScenarioResult }) {
  return (
    <div className="grid gap-3 rounded-lg bg-wash p-3 text-[13px] leading-relaxed sm:grid-cols-2">
      <div>
        <div className="mb-1 flex items-center gap-2 text-[12px] font-semibold text-ink">
          This service <Outcome ok={s.product.outcome === "correct"} />
        </div>
        <p className="text-muted">{s.product.verdict}</p>
      </div>
      <div>
        <div className="mb-1 flex items-center gap-2 text-[12px] font-semibold text-ink">
          Naive loop <Outcome ok={s.naive.outcome === "correct"} />
        </div>
        <p className="text-muted">{s.naive.verdict}</p>
      </div>
    </div>
  );
}

export default async function How() {
  await requireOperator();
  const report = loadReport();
  const byId = new Map((report?.scenarios ?? []).map((s) => [s.id as string, s]));
  return (
    <>
      <PageHeader eyebrow="How it stays correct" title="Six techniques, each tested by breaking it">
        Agents fail like any distributed system: processes die, replies get lost, providers slow down or rate-limit you, and models misbehave. The fixes are old ones: checkpoints, idempotency keys, bounded retries, timeouts, a person in the loop, and budgets. Below is each one, the code that does it, and what the chaos suite measured when we broke it on purpose.
      </PageHeader>

      <nav className="mb-10 flex flex-wrap gap-2">
        {TECHNIQUES.map((t, i) => (
          <a key={t.id} href={`#${t.id}`} className="rounded-full border border-line px-3 py-1 text-[13px] text-muted hover:text-ink">
            {i + 1}. {t.title}
          </a>
        ))}
        <a href="#matrix" className="rounded-full border border-line px-3 py-1 text-[13px] text-muted hover:text-ink">
          The full matrix
        </a>
      </nav>

      {TECHNIQUES.map((t, i) => (
        <Section key={t.id} id={t.id} title={`${i + 1}. ${t.title}`}>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
            <div className="min-w-0 space-y-3 text-[14.5px] leading-relaxed">
              <p>
                <span className="font-semibold text-bad">Without it: </span>
                <span className="text-muted">{t.failure}</span>
              </p>
              <p>
                <span className="font-semibold text-accent-ink">With it: </span>
                <span className="text-muted">{t.how}</span>
              </p>
              {t.scenarios.map((id) => {
                const s = byId.get(id);
                return s ? (
                  <div key={id}>
                    <Eyebrow className="mb-1.5">Chaos: {s.label}</Eyebrow>
                    <ScenarioLine s={s} />
                  </div>
                ) : null;
              })}
            </div>
            <div className="min-w-0 space-y-3">
              {t.code.map((c) => (
                <Card key={c.file + c.region} className="overflow-hidden">
                  <div className="border-b border-line px-3 py-1.5 font-mono text-[11.5px] text-faint">{c.file}</div>
                  <pre className="code-block px-3 py-3 text-ink">{snippet(c.file, c.region)}</pre>
                </Card>
              ))}
            </div>
          </div>
        </Section>
      ))}

      <Section
        id="matrix"
        title="The full matrix"
        lede={
          report
            ? `Recorded by \`npm run results\` on ${report.recordedAt.slice(0, 10)}: ${report.environment.workers} worker processes on ${report.environment.postgres}, ${report.environment.node}. Each fault ran once against this service and once against the naive loop, on separate orders, and was scored from the providers' ledgers.`
            : "Run `npm run results` to record the chaos suite."
        }
      >
        {report && (
          <>
            <Card>
              <TableWrap>
                <table className="w-full min-w-[860px]">
                  <thead className="border-b border-line">
                    <tr>
                      <th className={th}>Fault</th>
                      <th className={th}>Agent</th>
                      <th className={th}>Outcome</th>
                      <th className={`${th} text-right`}>Refunded</th>
                      <th className={`${th} text-right`}>Duplicates</th>
                      <th className={`${th} text-right`}>Steps re-run</th>
                      <th className={`${th} text-right`}>Model calls</th>
                      <th className={`${th} text-right`}>Spend*</th>
                      <th className={`${th} text-right`}>Recovery</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.scenarios.map((s) =>
                      (["product", "naive"] as const).map((who) => {
                        const r = s[who];
                        return (
                          <tr key={s.id + who} className={cx("border-line", who === "naive" ? "border-b" : "")}>
                            {who === "product" && (
                              <td className={`${td} font-medium`} rowSpan={2}>
                                {s.label}
                                <div className="mt-0.5 max-w-[220px] text-[12px] font-normal text-faint">expected {money(s.expected.refundCents)}, {s.expected.emails} email</div>
                              </td>
                            )}
                            <td className={`${td} whitespace-nowrap text-muted`}>{who === "product" ? "This service" : "Naive loop"}</td>
                            <td className={td}>
                              <Outcome ok={r.outcome === "correct"} />
                            </td>
                            <td className={`${td} text-right tabular-nums`}>{money(r.refundedCents)}</td>
                            <td className={`${td} text-right tabular-nums ${r.duplicateSideEffects ? "font-semibold text-bad" : ""}`}>{r.duplicateSideEffects}</td>
                            <td className={`${td} text-right tabular-nums`}>{r.stepsRedone}</td>
                            <td className={`${td} text-right tabular-nums`}>{r.modelCalls}</td>
                            <td className={`${td} text-right tabular-nums`}>{usd(r.usd)}</td>
                            <td className={`${td} text-right tabular-nums text-muted`}>{r.recoveryMs !== null ? secs(r.recoveryMs) : "–"}</td>
                          </tr>
                        );
                      }),
                    )}
                  </tbody>
                </table>
              </TableWrap>
            </Card>
            <div className="mt-4 grid gap-3 text-[13px] leading-relaxed text-muted md:grid-cols-2">
              <Note>
                *The offline scripted model reports illustrative token counts, priced like flash-lite, so the dollar figures are illustrative too. &ldquo;Steps re-run&rdquo; counts a step started again after a crash, retry or resume. &ldquo;Recovery&rdquo; is the time from the fault to the run&apos;s end. The naive loop&apos;s infinite loops were stopped by the benchmark&apos;s safety cap of {report.safetyCapCalls} calls.
              </Note>
              <Note>
                What this does not show: behaviour with a live model (live Gemini mode exists but has not been run), with real Stripe or Resend (their adapters are implemented and unit-tested with fakes, not run), or under production load. One run per cell, on one laptop.
              </Note>
            </div>
          </>
        )}
      </Section>
    </>
  );
}
