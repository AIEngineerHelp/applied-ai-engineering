# Refund desk: a durable support agent that survives crashes, retries and restarts

An agent that moves money has to cope with what every distributed system copes with. Processes get killed mid-step, replies get lost after the work was done, providers slow down or rate-limit you, and models misbehave. A plain `while` loop handles none of this. In this example's chaos suite it refunded a customer twice, sent two emails, moved $480 without anyone approving it, and kept calling a broken model until a safety cap stopped it.

Refund desk is a small, production-shaped service that handles the same faults correctly. Support tickets come in through an HTTP API. A LangGraph agent resolves each one end to end: it reads the ticket, looks up the order, checks the refund policy, issues the refund, emails the customer and closes the ticket. Runs sit in a Postgres job queue that separate worker processes drain. Every step is checkpointed, every side effect carries an idempotency key, and retries are bounded. Large refunds wait for an operator, and budgets and a kill switch put a ceiling on the damage. Operators work in a web console. A chaos suite breaks each mechanism on purpose and scores the result from the providers' own ledgers.

**What you can learn from it**

- How a worker that dies mid-step is replaced by another that resumes from the last checkpoint (Postgres queue with leases, `FOR UPDATE SKIP LOCKED`, heartbeats, LangGraph's Postgres checkpointer).
- Why the step that was in flight runs again after a crash, and why idempotency keys make that safe.
- Which errors to retry (429, 5xx, "in progress"), how to back off, and why a timed-out call should usually not be retried.
- How a human approval pauses a run inside a checkpoint and survives restarts (`interrupt()` and `Command({ resume })`).
- Why idempotency has to be keyed on the business rule as well as the run: a per-ticket key does not stop two tickets refunding one order twice.
- How to put limits on spend and stop every side effect at once.
- How LangGraph checkpointers compare with Temporal and Vercel's Workflow DevKit.

Customers and orders are fictional. By default, payments and email go to local providers that keep a real ledger in Postgres. Stripe (test mode only) and Resend adapters are included but have not been run against the real services. The agent uses a deterministic scripted model by default; live Gemini mode is implemented and unit-tested with a fake, **not yet run**. A public demo runs on Vercel and Neon at https://durable-agents-henna.vercel.app (password `operator`, shared by every visitor, reset daily); see [Public demo on Vercel](#public-demo-on-vercel).

## Contents

- [What it does](#what-it-does)
- [Run it](#run-it)
- [How it stays correct](#how-it-stays-correct)
- [What we measured](#what-we-measured)
- [LangGraph, Temporal or Vercel Workflow?](#langgraph-temporal-or-vercel-workflow)
- [Security](#security)
- [Limitations](#limitations)
- [Folder map](#folder-map)
- [Sources](#sources)

## What it does

```text
helpdesk webhook ──POST /api/tickets──┐
operator console form ────────────────┤
                                      ▼
                    Postgres: tickets, runs (the queue), checkpoints, approvals,
                    audit log, budgets, payment ledger, email outbox
                                      ▲
            ┌─────────────────────────┼─────────────────────────┐
         worker 1                  worker 2                  worker N    (separate processes)
            │  claim a run (lease + heartbeats) → LangGraph graph, checkpoint after every step
            ▼
 read ticket → look up order → check policy ─┬─→ issue refund → draft reply → email → close
   (model)       (orders)        (rules)     ├─→ operator approval (interrupt) ─→ refund or deny
                                             ├─→ draft denial → email → close
                                             └─→ close as "needs a person"
```

The model does the work that needs language: it reads the ticket (intent, order, amount, reason) and writes the reply. It never decides whether money moves. A rules file, `config/refund-policy.json`, evaluated in `lib/policy.ts`, decides that. Its rules:

- Refunds are allowed within 30 days of delivery.
- Change-of-mind refunds are allowed within 14 days.
- Refunds over $200 need an operator.
- A refund is never more than what is left on the order.
- A refund only goes to the order's own customer.

The facts in the reply, the amount and the refund reference, are added by code. A model draft that contains a link or a dollar figure is replaced with a neutral greeting.

The operator console (Next.js 16, Tailwind 4) is the product's front end:

| Page | What it is for |
| --- | --- |
| Inbox | Ticket list with live status, counts, and a form to submit a ticket (optionally with a chaos fault). |
| Ticket | The run, live: each step and the calls inside it, retries, which worker holds the lease, the checkpoint it would resume from, a trace, spend against budget, and "what really happened" from the providers' ledgers next to what the agent recorded. |
| Approvals | Refunds over the limit, with Approve and Reject buttons that resume the paused run. |
| Dead letters | Runs that failed every attempt, with the error and a "Retry from checkpoint" button. |
| Ledger | The payment ledger and email outbox: every row, its idempotency key, and how many repeats were answered from the key. |
| Budgets | Today's spend against the daily budget, per-run limits, recent runs by spend, workers and their heartbeats, the refund policy, and the kill switch. |
| Audit log | Submissions, side effects, approvals, takeovers, dead letters, kill-switch changes and sign-ins, with who did them. |
| How it stays correct | The techniques below, with the code that implements them (read live from `lib/`) and the recorded chaos results. |

## Run it

Requirements:

- Node.js 22.12 or later. It was verified with Node 26.6 on macOS (Apple silicon).
- About 350 MB of disk for `node_modules`. Most of it is the `embedded-postgres` package, which ships a real PostgreSQL 18 server for your platform, so local runs need no Docker and no database install.

No accounts or keys are needed for the default mode.

From `agents/durable-agents/`:

```bash
npm ci
npm run build
npm run local          # Postgres + migrations + 2 workers + console on http://127.0.0.1:4335
```

Sign in with any name and the local demo password `operator`. The demo credential exists only when `DEMO_LOCAL=1`, which `npm run local` sets. Submit one of the example tickets from the inbox and open it to watch the run.

`npm run local` keeps its database in `.data/postgres/`, which Git ignores. Delete that folder to start over. `WORKERS=3 npm run local` runs more workers, and `npm run dev` runs the same stack with the Next.js dev server. The local stack restarts any worker that dies, the way systemd or Kubernetes would. That is what lets the "worker killed" fault recover in the console: the dead worker's run is picked up by the other worker, or by its replacement.

Try these from the inbox form:

- **Large refund (needs approval)**: the run pauses. Open Approvals and click Approve; the run resumes on the next free worker.
- **Damaged item** with the chaos fault **Worker killed mid-step**: the worker is killed with SIGKILL right after the refund. Watch the ticket page say the worker stopped responding, then another worker take over and resume. The ledger shows one refund and one repeat answered from the key.
- **Crash on every attempt**: four attempts, then the dead-letter queue. Click "Retry from checkpoint" (it will crash again; the fault is permanent).
- Engage the **kill switch** on Budgets, submit a ticket, and watch it park before the refund. Release the switch and it finishes.

Checks:

```bash
npm test              # 54 tests: retry policy, providers, policy, model client, auth/CSRF, intake, real worker processes and the serverless worker
npm run check         # TypeScript
npm run lint          # ESLint
npm run chaos         # every fault against the product and the naive baseline (about a minute, $0)
npm run results       # the same, and writes results/chaos.json (the console's "How it stays correct" page reads it)
```

Tests and the chaos suite start their own throwaway Postgres in the OS temp folder and real worker processes. They make no network calls.

### Running it for real

The pieces are separate processes, so they deploy separately against one Postgres (Neon, RDS, Cloud SQL or your own, 14 or later):

```bash
export DATABASE_URL=postgres://...      # any Postgres
npm run db:migrate                      # once per deploy; never per request
npm run worker                          # as many worker processes as you like, on any machines
npm run build && npm start              # the console and API on 127.0.0.1:4335 (put a TLS proxy in front)
```

The console and the workers refuse to start against a database with pending migrations. A worker stops cleanly on SIGTERM: it stops claiming runs, gives running ones `SHUTDOWN_GRACE_MS` to finish, and hands the rest back to the queue without counting an attempt.

Configuration (all optional except where noted; see `.env.example` and `lib/config.ts`):

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | local embedded Postgres | Required outside `npm run local`. |
| `OPERATOR_PASSWORD`, `SESSION_SECRET` | – | Required to sign in outside the local demo. The secret must be 32 or more characters. |
| `INTAKE_API_KEY` | – | Bearer key for `POST /api/tickets` from other systems. |
| `WORKER_CONCURRENCY` | 2 | Runs per worker process. |
| `LEASE_MS` | 15000 | How long a silent worker keeps a run before another may take it. Heartbeats every third of this. |
| `RUN_MAX_ATTEMPTS` | 4 | Attempts before the dead-letter queue. A crash counts as an attempt. |
| `RUN_BUDGET_USD`, `RUN_BUDGET_CALLS`, `DAILY_BUDGET_USD` | 0.05, 12, 5 | Model budgets per run and per UTC day; the run stops before the first call after a limit is reached (it can overshoot by one call). |
| `MODEL_TIMEOUT_MS`, `PAYMENTS_TIMEOUT_MS`, `EMAIL_TIMEOUT_MS` | 60000, 10000, 10000 | Per-call timeouts. |
| `PAYMENTS_PROVIDER` | `local` | `stripe` uses Stripe with `STRIPE_SECRET_KEY`. Only `sk_test_`/`rk_test_` keys are accepted. |
| `EMAIL_PROVIDER` | `local` | `resend` uses Resend with `RESEND_API_KEY` and `EMAIL_FROM`. |
| `CHAOS_ENABLED` | on locally, off in production | Fault injection. It only ever works with the local providers. |
| `TRUST_PROXY` | – | Set to `1` behind a reverse proxy, so `X-Forwarded-For`/`-Host` are used for rate limits and the origin check. |

Submitting a ticket from another system:

```bash
curl -X POST http://127.0.0.1:4335/api/tickets \
  -H "Authorization: Bearer $INTAKE_API_KEY" -H "Content-Type: application/json" \
  -d '{"externalId":"zendesk:9001","customer":{"email":"maya.chen@example.com","name":"Maya Chen"},
       "subject":"Jacket arrived damaged","body":"The jacket is torn. Refund $120 please.","orderId":"ORD-1042"}'
```

It answers `201` with the ticket and run ids. Sending the same `externalId` again answers `200` with the first ticket, so a webhook that is delivered twice creates one ticket. Bodies are validated with zod, unknown fields are rejected, and requests are rate-limited per key (`INTAKE_RATE_PER_MIN`, 30 by default).

### Public demo on Vercel

The demo at https://durable-agents-henna.vercel.app runs the same code with the scripted model and local providers, so it makes no paid calls. Vercel has no always-on processes, so `SERVERLESS_WORKERS=1` changes how workers live, not how they work (`lib/drain.ts`, `lib/kick.ts`):

- Every console render and every state change checks whether a run needs a worker. If one does, a short-lived worker starts in the background of that request (Next's `after()`), keeps going while runs are active or due within 10 s, and stops gracefully after `DRAIN_MS` (45 s), handing unfinished runs back. The queue, leases, heartbeats and checkpoints are unchanged. Console pages refresh every 1.5 s, so an open page keeps work moving; a run nobody is looking at waits for the next visit.
- **"Worker killed mid-step"** cannot SIGKILL the function, because that process also serves other visitors. The worker abandons its runs instead: no further write of any kind, heartbeats stop, and the lease expires exactly as after a SIGKILL. A replacement worker, started the way a supervisor would restart a process, takes the run over and resumes it from the checkpoint. `tests/drain.test.ts` checks that the order is still refunded once.
- **Shared desk.** `PUBLIC_DEMO=1` shows the password on the sign-in page. The kill switch releases itself after `KILL_SWITCH_AUTO_RELEASE_MIN` (5), the form accepts `DAILY_TICKET_CAP` (300) tickets a day across all visitors, and Vercel Cron calls `/api/cron/reset` (with `CRON_SECRET`) at 04:00 UTC to clear tickets, ledgers and checkpoints and re-seed the orders. The intake API is off (no `INTAKE_API_KEY`).
- `vercel.json` runs `npm run db:migrate -- --seed` on Neon's direct (unpooled) URL before each build. Other settings: `CHAOS_ENABLED=1`, `TRUST_PROXY=1`, `SCRIPTED_LATENCY_MS=700`, `LEASE_MS=8000`, `RUN_RETRY_BASE_MS=1500`, `SHUTDOWN_GRACE_MS=8000`, and `OPERATOR_PASSWORD`/`SESSION_SECRET`.

For a real team, run `npm run worker` on always-on machines instead: takeover then happens within one lease whether or not anyone has the console open.

### Live model (paid; not yet run)

`npm run worker -- --live` makes the worker use Gemini through `@google/genai`. It needs `GEMINI_API_KEY`. `TRIAGE_MODEL` and `WRITER_MODEL` set the models; both default to `gemini-3.5-flash-lite`, an id taken from this repository's agentic-sdlc example, which checked it against the Gemini API on 2026-11-10. Every call goes through the same timeout, retry and budget code as the scripted model, and its cost comes from the token counts the API reports. This mode is covered by unit tests with a fake client only. **It has not been run against the real API**, so nothing in this README describes live model behaviour. Every ticket would make paid calls.

## How it stays correct

### The failure modes

| What goes wrong | What a plain loop does | What this service does |
| --- | --- | --- |
| The process is killed mid-run | Its progress was in memory. Restarted, it begins again and repeats the refund. | The run resumes from the last checkpoint on another worker. The repeated step's refund is answered from its idempotency key. |
| The provider refunds, but the reply is lost | It sees an error and refunds again. | It retries with the same key and gets the original refund back. |
| A provider is slow | Its timeout fires, it retries, and the provider delivers both. | It retries an idempotent call with the same key. "Still in progress" (409) defers the run instead of failing it. |
| 429s from the model | Immediate retries hammer the API. | Exponential backoff with jitter, a bounded number of tries per call, then a later attempt with its own backoff. |
| A model stuck returning malformed output | It asks again forever, at full price. | A per-run budget stops it, and the ticket goes to a person. |
| A $480 refund | Paid at once. | The run pauses for an operator. No money moves while it waits. |
| A ticket that crashes the worker every time | Restarts forever. | After 4 attempts it goes to the dead-letter queue. The other tickets keep flowing. |

### 1. Checkpoints and a queue with leases

Each run is a LangGraph thread (`thread_id` = the run id). The Postgres checkpointer, `@langchain/langgraph-checkpoint-postgres`, saves the graph's state after every step. The runs table is also the job queue:

1. A worker claims the next due run with one `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED LIMIT 1)`. Two workers never claim the same row.
2. The claim sets a lease, `lease_expires_at`, which the worker extends with heartbeats.
3. If the worker dies, the heartbeats stop and the lease expires. Any worker may then claim the run again.
4. Every later write to the run's queue row (complete, release, fail, heartbeat) is fenced on `lease_owner`, so a worker that lost its lease cannot overwrite the new owner's result there. Its heartbeat notices the loss and aborts its attempt. Until that heartbeat, a worker that lost its lease can still execute graph steps and write checkpoints, run events, audit rows and ticket updates. Money and email are protected by idempotency keys and the order balance check; those other writes are not fenced.

When a run is claimed again, `executeRun` looks at its checkpoint (`lib/agent/run.ts`):

- no checkpoint: it starts from the top;
- a pending interrupt with a decision recorded: it resumes with `Command({ resume })`;
- otherwise: it continues from the last finished step with `stream(null)`.

The graph runs with `durability: "sync"`, which waits for each step's checkpoint before the next step starts. LangGraph's documentation is clear that durability is not the same as exactly-once: the step that was in flight when the process died runs again. The default `"async"` mode can also lose the latest checkpoint. That is the reason for technique 2.

### 2. Idempotency keys on every side effect

Each key is derived from the ticket, never from the attempt:

- `refund:<ticket>` for the refund;
- `email:<ticket>:<outcome>` for the reply.

The local payment provider follows the contract Stripe documents:

- same key, same parameters, finished: it returns the stored result, marked as replayed;
- same key while the first request is still running: 409;
- same key with different parameters: an error.

The email outbox follows the same contract; Resend's API behaves the same way. The reply is drafted in its own checkpointed step, `draft_email`, so a retried send carries exactly the same body. Otherwise a resent email would be a different request under a reused key, and the provider would reject it.

### 3. Bounded retries, only where they help

`lib/retry.ts` puts errors into three groups:

- **Always retried**: rate limits (429), server errors (5xx) and "still in progress" (409).
- **Retried only if the call is idempotent**: timeouts and dropped connections.
- **Never retried**: everything else (400, 401, 404, validation).

Backoff is exponential with full jitter (uniform between 0 and `min(cap, base × 2^(n-1))`) and honours `Retry-After`, up to the cap. Each call gets at most 4 tries. If they all fail, the attempt fails, and the queue retries the whole run later with its own backoff. After `RUN_MAX_ATTEMPTS` attempts, the run goes to the dead-letter queue.

A provider's "still in progress" is not counted as a failure. The run is put back and checked again 5 seconds later, without using an attempt. This is capped at 12 deferrals. We added it after running the service locally with the default 10-second email timeout. A provider still delivering a slow email answered every retry with 409, and the run used up all four attempts in about seven seconds and was dead-lettered while the email was being delivered. The chaos suite had missed this because it uses a 1-second timeout.

### 4. Timeouts, and when not to retry them

Every call has a deadline, and the deadline aborts the call. A timed-out call was slow, not refused, and it may still finish on the provider's side. So it is retried only if repeating it cannot repeat its effect:

- Reads are idempotent, and so are writes that carry a key. A slow email send is retried, and the provider de-duplicates it.
- Model calls are not retried after a timeout. In this repository's agentic-sdlc live run, model calls that ran past their timeout ran past it again on every retry, so retrying only multiplied the wait and the bill.

### 5. A human approval that survives restarts

Refunds over the policy threshold call `interrupt()` in the `approval` step. The pause is stored in the checkpoint, so the worker records an approval request, releases the run without counting an attempt, and moves on.

An operator's decision is a single transaction. It marks the approval decided (only once; a second decision gets a 409) and puts the run back in the queue. Any worker can then resume it with `Command({ resume: decision })`, even after every process has restarted.

LangGraph re-runs the interrupted node from its beginning on resume, so nothing with an effect sits before `interrupt()`.

A per-ticket key stops one ticket refunding twice. It does not stop a customer who complains twice: two tickets, two keys, one order. Nor does it stop a refund that lands while another ticket for the same order waits hours for approval, with the remaining amount it read before the wait still in its checkpoint. So `issue_refund` re-checks the order at refund time, inside one transaction: it locks the order row (`SELECT … FOR UPDATE`), recomputes what other refunds have already taken from the payment ledger, and re-runs the policy (refund window included). If the approved amount no longer fits, the ticket goes to a person and no email is sent. The lock makes refunds for one order run one at a time across workers. The ticket's own ledger row is excluded from the sum, so a retry after a crash still replays its refund. With Stripe the local ledger does not see refunds made elsewhere; Stripe itself refuses a refund larger than the charge's unrefunded amount.

### 6. Budgets and a kill switch

Before every model call, `RunBudget.check()` reads three totals from Postgres:

- the run's spend;
- the run's model calls;
- today's spend across all workers.

Because the totals live in Postgres, a resumed run keeps what it already spent. At a limit, the run stops before the call, the ticket becomes "needs a person", and the stop is written to the audit log. The check does not project the next call's cost, so a run can overshoot by one call: the runaway fault stopped at $0.054 against a $0.05 budget. The daily total is read and then added to in separate statements, so several workers at the edge can each pass the check. Treat the limits as "stop before the first call after the limit", not as an exact cap.

The kill switch is a row in `settings`. Every side effect (refund, email, ticket update) checks it first. When it is engaged, runs park instead of failing. Releasing it puts them back in the queue, and they resume from their checkpoints.

## What we measured

`npm run results` ran on 2026-11-16, on macOS on Apple silicon with Node.js 26.6 and PostgreSQL 18.6 (embedded-postgres). It started two worker processes with a supervisor that restarts any that die, and it ran every fault once against this service and once against the naive baseline. Each run used its own order, so its refunds could be counted on their own. Everything was scored from the payment ledger and email outbox, not from what either agent believed. The scripted model ran with no network and cost $0. The suite's timings are shortened to finish in about a minute: 3 s leases, a 1 s email timeout, and a 1 s run retry base. The raw results are in `results/chaos.json`.

| Fault | This service | Naive loop |
| --- | --- | --- |
| No fault ($120 partial refund on a $240 order) | ✅ $120 refund, 1 email | ✅ $120 refund, 1 email |
| Worker killed with SIGKILL after the refund, before the checkpoint | ✅ Another worker took over after the lease expired (3.1 s) and resumed. 1 refund (the repeat was answered from the key), 1 email; 1 step ran twice. | ❌ Restarted from scratch and refunded again: **$240 instead of $120**. 4 steps redone. |
| Lost provider reply (refund made, reply dropped) | ✅ Retried with the same key; got the original refund. 1 refund. | ❌ Retried without a key: **$240 instead of $120**. |
| Slow email provider (first send takes twice the timeout, still delivers) | ✅ Retried with the same key until the provider finished; 1 email. | ❌ **2 emails** to the customer. |
| 429 storm (every model call rate-limited for 4 s) | ✅ Backed off, failed one attempt, succeeded on the next. | ✅ Correct outcome, after 75 immediate retries against an API that was refusing it. |
| Runaway model (malformed output every time, 60,000-token context) | ✅ Stopped at the run budget after 3 calls ($0.054*) and handed to a person. | ❌ 200 calls ($3.61*), and it would have kept going; only the benchmark's safety cap stopped it. |
| Refund over the approval limit ($480) | ✅ Paused, no money moved while waiting, then refunded once after approval. | ❌ **Refunded $480 with no approval.** |
| Same complaint twice: two tickets for one $480 order at the same time, both approved | ✅ Refunded $480 once. When the duplicate was approved, the refund-time balance check found nothing left and handed it to a person, with no second email. | ❌ **Refunded $960 on a $480 order**, sent 2 refund emails, and moved the money with no approval. |
| Crash on every attempt (poison ticket) | ✅ Dead-lettered after 4 attempts (12.4 s); no money moved. | ❌ Crashed on every restart and would restart forever; stopped by the benchmark after 5. |

Totals: the service handled 9 of 9 scenarios correctly with 0 duplicate side effects. The naive loop handled 2 of 9 and caused 5 duplicate side effects: three double refunds and two duplicate emails. It also moved money without an approval twice.

The "same complaint twice" scenario was added on 2026-11-16 after a review. Before the fix, this service would have failed it too: its idempotency key was per ticket, and the refund step reused the balance it read before the approval wait, so two approved tickets could refund $960 on a $480 order. The other eight rows are unchanged from the earlier run.

\*The scripted model reports illustrative token counts (about four characters per token, and a deliberately large context in the runaway fault). They are priced like `gemini-3.5-flash-lite`, so the dollar figures show the ratio, not a real bill.

**What this shows.** Each failure the naive loop made comes from one missing technique, because both agents share the same model, policy rules and providers:

- no checkpoint: the restart redid everything;
- no idempotency key: the crash and the lost reply each became a second refund;
- no bound and no backoff: the retries hammered a refusing API and looped on a broken model;
- no approval step: $480 moved unreviewed;
- no order-level check: a duplicate ticket refunded the order twice;
- no budget: nothing limited the spend.

The kills are real: `SIGKILL` from inside the worker at the worst moment. The ledger is real Postgres rows.

**What it does not show.**

- Behaviour with a live model. Gemini mode has not been run.
- Behaviour with real Stripe or Resend. Their adapters are tested with fakes only.
- Throughput or behaviour under load.
- Network partitions between workers and the database.
- A paused ("zombie") worker that keeps running past its lease, for example after `SIGSTOP`. That is the case that tests lease fencing, and the suite does not run it.
- Variation between runs: each cell is one run on one laptop. The recovery times depend mostly on the lease length you configure: 3 s in the suite, 15 s by default.

The tests also exercise the mechanics directly. Real worker processes are killed and taken over, leases expire, runs are dead-lettered and retried, approvals resume across process restarts, the kill switch parks and releases runs, and budgets stop runs. The tests also check that every state-changing route rejects cross-site, non-JSON and signed-out requests. 52 tests run in about 20 seconds, including two tickets for one order (refunded once) and an approval decided before the worker parked its run (not left stuck).

We also ran a smoke test on the local stack (`npm run local`, two workers). We submitted a ticket, killed the worker holding its lease from outside with `kill -9`, and checked the database: the other worker took the run over, and the ledger held exactly one refund for that ticket.

## LangGraph, Temporal or Vercel Workflow?

All three let a multi-step process survive a crash. They differ in what they persist and what they ask of your code. Facts below are from the linked documentation as of 2026-11-16.

**LangGraph with a checkpointer** (what this example uses).
- **What it persists.** State is saved as checkpoints at each step boundary, keyed by `thread_id` ([persistence](https://docs.langchain.com/oss/javascript/langgraph/persistence), [checkpointers](https://docs.langchain.com/oss/javascript/langgraph/checkpointers)).
- **Durability modes.** `"exit"` persists only when the run ends. `"async"` persists in the background and can lose the latest checkpoint if the process crashes. `"sync"` persists before the next step starts.
- **Resuming.** A failed run resumes by invoking the thread again. Steps that had finished are not re-run; the interrupted step runs again.
- **Human input.** `interrupt()` pauses a run and `Command({ resume })` continues it. On resume the node restarts from the top, so side effects before `interrupt()` must be idempotent ([interrupts](https://docs.langchain.com/oss/javascript/langgraph/interrupts)).
- **What it does not do.** LangGraph is a library, not a scheduler. It does not run workers, hold leases, retry a crashed run or wake a paused one. You build that, as `lib/queue.ts` and `lib/worker.ts` do here (or you use LangGraph Platform, which this example does not).
- **Fit.** Best when the agent's control flow is the graph and you already run Postgres.

**Temporal.**
- **Workflows and activities.** Workflow code must be deterministic and runs in a sandbox. All side effects go in activities ([TypeScript workflows](https://docs.temporal.io/develop/typescript/workflows/basics)), which Temporal recommends making idempotent because they may run more than once ([activities](https://docs.temporal.io/activity-definition)).
- **Retries and timeouts.** Activities are retried by default: 1 s initial interval, ×2 backoff, a maximum interval of 100× the initial one, and unlimited attempts unless you set a limit. Workflows are not retried by default ([retry policies](https://docs.temporal.io/encyclopedia/retry-policies)). Each activity needs a Start-To-Close or Schedule-To-Close timeout, and heartbeats detect stalled ones ([activity timeouts](https://docs.temporal.io/encyclopedia/detecting-activity-failures)).
- **Human input.** Approvals are Signals or Updates sent to a waiting workflow ([message passing](https://docs.temporal.io/develop/typescript/message-passing)).
- **Infrastructure.** You run a Temporal Service yourself, self-hosted with its own persistence ([Temporal Service](https://docs.temporal.io/temporal-service)), or use [Temporal Cloud](https://docs.temporal.io/cloud/overview).
- **Fit.** Best when you need durable execution across many services and long timelines, and can operate (or pay for) the service. Note the unlimited default retries: set a maximum, or a broken activity retries forever.

**Vercel Workflow DevKit** ([workflow-sdk.dev](https://workflow-sdk.dev)).
- **Workflows and steps.** Functions marked `"use workflow"` are deterministic and replayed from an event log. Functions marked `"use step"` run with full Node.js, and their results are persisted ([workflows and steps](https://workflow-sdk.dev/docs/foundations/workflows-and-steps)).
- **Retries.** Steps retry up to 3 times by default. `FatalError` stops retries and `RetryableError` sets the delay ([errors and retries](https://workflow-sdk.dev/docs/foundations/errors-and-retries)). The docs suggest using the step id as an idempotency key ([getStepMetadata](https://workflow-sdk.dev/docs/api-reference/workflow/get-step-metadata)).
- **Waiting.** `sleep()` suspends without using resources ([sleep](https://workflow-sdk.dev/docs/api-reference/workflow/sleep)). Approvals use hooks or webhooks; the docs warn that knowing a hook's token does not authorize the caller ([hooks](https://workflow-sdk.dev/docs/foundations/hooks)).
- **Where it runs.** Storage and queuing come from a "World": local (for development), Vercel, or Postgres (`@workflow/world-postgres`). Self-hosting elsewhere uses community Worlds or your own ([deploying](https://workflow-sdk.dev/docs/deploying)).
- **Fit.** Best for TypeScript apps, especially on Vercel, that want durable steps without running a workflow server.

What none of them removes:
- **Idempotency.** Every framework re-runs a step that was in flight when the process died, so you still need idempotency keys at your providers.
- **Retry limits.** You still choose what to retry and when to stop.
- **Budgets and a kill switch.** You still need them.

The chaos suite here would look the same on any of the three. Only the code that claims and resumes runs would change.

## Security

- **Operator sign-in.** A signed (HMAC-SHA256), expiring session cookie: `HttpOnly`, `SameSite=Strict`, and `Secure` over HTTPS. The password check sits behind an `Authenticator` interface (`lib/auth.ts`), so an OIDC or SAML login from your identity provider can replace it without touching the routes. Sign-in attempts are rate-limited and audited.
- **State-changing routes** (approve, reject, retry, kill switch, ticket form, sign-out) each require all three of:
  - a valid session;
  - a same-origin request (`Sec-Fetch-Site: same-origin`, or an `Origin` that matches the host);
  - a `Content-Type: application/json` body.

  Tests check that cross-site, form-encoded and signed-out requests are refused (`tests/http.test.ts`).
- **Intake.** A bearer API key, compared in constant time, plus zod validation, rejection of unknown fields, a body size limit and per-credential rate limits.
- **Untrusted ticket text.** It goes to the model inside a data block. The model only extracts fields and drafts text. Amounts are capped by the order's remaining balance, re-checked under a lock at refund time across all tickets for that order, refunds only go to the order's own customer, and the facts in the email are added by code.
- **Chaos.** Fault injection is refused unless the providers are local and chaos is enabled. It is off in production by default.

## Limitations

- **Live mode not run.** The Gemini, Stripe (test mode) and Resend adapters are implemented and unit-tested with fakes; none has been run against the real service. Model ids and prices were taken from a sibling example's 2026-11-10 check.
- **Local providers.** By default, payments and email are local tables that behave like idempotent providers. They are not a real payment processor or mail server. Order lookup and ticket closing use a local commerce schema.
- **No OpenTelemetry export yet.** Every step, call attempt, retry, checkpoint, lease change and fault is a row in `run_events`, which is the per-run trace the console shows, and the workers write structured JSON logs. Exporting these as OpenTelemetry spans is not implemented.
- **Simple sign-in.** One shared operator password, with each operator's own name recorded in the audit log. Real teams should plug in their identity provider and per-person roles.
- **Concurrency limit per worker.** There is no global cap on concurrent runs across workers; use the number of workers.
- **Postgres-backed rate limits.** Fixed windows; fine for a support desk, not for high-volume public APIs.
- **One run per ticket.** A ticket gets one run and at most one refund. Follow-up requests on the same ticket need a person.
- **Demo deployment only.** The public demo runs serverless workers that start on page views and state changes (see above), not always-on workers. There has been no load test and no external security review.

## Folder map

```text
agents/durable-agents/
  app/                      operator console pages and API routes (Next.js App Router)
    api/tickets/            intake (API key or operator session)
    api/approvals/[id]/     approve / reject
    api/runs/[id]/retry/    dead-letter retry
    api/kill-switch/        engage / release
    api/auth/               sign-in, sign-out
  components/               console UI (Tailwind 4)
  config/refund-policy.json the refund rules
  lib/
    agent/graph.ts          the LangGraph agent: steps, interrupt, idempotency keys
    agent/run.ts            start / resume / resume-after-approval
    queue.ts                claim, lease, heartbeat, fence, dead-letter
    worker.ts               the worker process logic and what each failure becomes
    retry.ts                timeouts, retry classification, backoff
    budget.ts               per-run and daily budgets
    operations.ts           intake, approvals, dead-letter retry, kill switch
    adapters/               payments (local, Stripe), email (local, Resend), commerce
    model/                  scripted model, Gemini adapter, model client, prompts
    chaos.ts, chaos-suite.ts fault injection and the chaos suite
    db/                     pool, migrations (plain SQL), embedded local Postgres
    auth.ts, http.ts        sessions and request guards
  bench/naive-agent.ts      the naive baseline (benchmark only)
  scripts/                  local stack, worker, migrate, chaos
  tests/                    node:test suites
  results/chaos.json        the recorded chaos run
```

## Sources

- LangGraph JS: [checkpointers and durability modes](https://docs.langchain.com/oss/javascript/langgraph/checkpointers), [persistence](https://docs.langchain.com/oss/javascript/langgraph/persistence), [interrupts](https://docs.langchain.com/oss/javascript/langgraph/interrupts), [functional API and side effects](https://docs.langchain.com/oss/javascript/langgraph/functional-api), [PostgresSaver reference](https://reference.langchain.com/javascript/langchain-langgraph-checkpoint-postgres/PostgresSaver).
- Temporal: [TypeScript workflows](https://docs.temporal.io/develop/typescript/workflows/basics), [activities](https://docs.temporal.io/activity-definition), [retry policies](https://docs.temporal.io/encyclopedia/retry-policies), [activity timeouts](https://docs.temporal.io/encyclopedia/detecting-activity-failures), [activity timeouts in TypeScript](https://docs.temporal.io/develop/typescript/activities/timeouts), [message passing](https://docs.temporal.io/develop/typescript/message-passing), [Temporal Service](https://docs.temporal.io/temporal-service), [Temporal Cloud](https://docs.temporal.io/cloud/overview).
- Vercel Workflow DevKit: [workflows and steps](https://workflow-sdk.dev/docs/foundations/workflows-and-steps), [errors and retries](https://workflow-sdk.dev/docs/foundations/errors-and-retries), [getStepMetadata](https://workflow-sdk.dev/docs/api-reference/workflow/get-step-metadata), [sleep](https://workflow-sdk.dev/docs/api-reference/workflow/sleep), [hooks](https://workflow-sdk.dev/docs/foundations/hooks), [deploying and Worlds](https://workflow-sdk.dev/docs/deploying).
- Stripe: [idempotent requests](https://docs.stripe.com/api/idempotent_requests), [low-level error handling and 409s](https://docs.stripe.com/error-low-level), [create a refund](https://docs.stripe.com/api/refunds/create), [API keys](https://docs.stripe.com/keys), [stripe-node](https://github.com/stripe/stripe-node).
- Resend: [idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys), [send email](https://resend.com/docs/api-reference/emails/send-email).
- PostgreSQL: [`SELECT … FOR UPDATE SKIP LOCKED`](https://www.postgresql.org/docs/current/sql-select.html#SQL-FOR-UPDATE-SHARE). [embedded-postgres](https://github.com/leinelissen/embedded-postgres) for the zero-setup local server.
- Marc Brooker, ["Exponential Backoff And Jitter"](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/), AWS Architecture Blog.
- [Gemini API](https://ai.google.dev/gemini-api/docs) through [`@google/genai`](https://www.npmjs.com/package/@google/genai).

Discuss it in the community's [Agents & Workflows](https://aiengineer.help/c/agents-workflows/7) category.
