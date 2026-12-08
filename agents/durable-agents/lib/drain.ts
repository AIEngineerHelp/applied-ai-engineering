// Workers on a serverless host (the public demo on Vercel). There is no always-on process there,
// so a short-lived worker runs inside a function: it starts when there is work, keeps going while
// runs are active or due soon, and stops gracefully before its time is up. The queue, leases,
// heartbeats and checkpoints are the same code as `npm run worker`; only the process lifetime differs.
import { queueConfig, serverlessConfig } from "./config.ts";
import type { Db, Queryable } from "./db/pool.ts";
import { killSwitch, setKillSwitch } from "./operations.ts";
import { log } from "./log.ts";
import { Worker } from "./worker.ts";

/**
 * True when a run needs a worker now or within a few seconds: queued and (nearly) due, or running
 * under a worker whose heartbeats stopped (it crashed, so its lease is about to expire).
 */
export async function workSoon(db: Queryable): Promise<boolean> {
  const staleMs = queueConfig().heartbeatMs * 2;
  const { rows } = await db.query<{ soon: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM runs
        WHERE (status = 'queued' AND available_at < now() + interval '10 seconds')
           OR (status = 'running' AND heartbeat_at < now() - make_interval(secs => $1::float / 1000))
     ) AS soon`,
    [staleMs],
  );
  return rows[0].soon;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs workers for at most `budgetMs`, then stops the last one gracefully (unfinished runs go back
 * to the queue). A worker killed by a fault is replaced, the way a supervisor restarts a process.
 */
export async function drain(db: Db, budgetMs = serverlessConfig().drainMs): Promise<void> {
  const end = Date.now() + budgetMs;
  // After a kill, the replacement stays at least one lease long, so it is there to take the run over.
  let holdUntil = 0;
  while (Date.now() < end) {
    const worker = new Worker(db, { abandonOnKill: true });
    await worker.start();
    while (!worker.killed && Date.now() < end && (worker.running > 0 || Date.now() < holdUntil || (await workSoon(db)))) await sleep(250);
    if (!worker.killed) await worker.stop(); // waits for runs in flight; one of them may still be killed
    if (!worker.killed) return;
    holdUntil = Date.now() + queueConfig().leaseMs + 2_000;
  }
}

/** The public demo's kill switch releases itself, so one visitor cannot pause the desk for everyone. */
export async function autoReleaseKillSwitch(db: Db): Promise<boolean> {
  const minutes = serverlessConfig().killSwitchMinutes;
  if (!minutes) return false;
  const k = await killSwitch(db);
  if (!k.engaged || !k.at || Date.now() - new Date(k.at).getTime() < minutes * 60_000) return false;
  await setKillSwitch(db, false, "auto-release", `released after ${minutes} minutes (public demo)`);
  log("info", "kill switch auto-released", { minutes });
  return true;
}

/** Clears every ticket, run and ledger row (the public demo's nightly reset). Orders are deleted too (their dates are relative to seeding); the caller re-seeds them. */
export async function resetDemo(db: Db): Promise<void> {
  await db.query(
    `TRUNCATE orders, tickets, runs, run_events, approvals, audit_log, spend_daily, rate_limits, workers, chaos_fired, payment_ledger, email_outbox,
              checkpoints, checkpoint_blobs, checkpoint_writes CASCADE`,
  );
  await db.query("UPDATE settings SET value = $1, updated_by = 'reset', updated_at = now() WHERE key = 'kill_switch'", [JSON.stringify({ engaged: false, reason: null })]);
}
