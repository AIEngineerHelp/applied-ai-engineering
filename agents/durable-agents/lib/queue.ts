// The run queue lives in the runs table. A worker claims one row at a time with
// FOR UPDATE SKIP LOCKED (two workers never claim the same row) and holds a lease that it extends
// with heartbeats. If a worker dies, its lease expires and any worker may claim the run again; the
// run then resumes from its last LangGraph checkpoint. Every write a worker makes to a run is
// fenced on lease_owner, so a worker that lost its lease cannot overwrite the new owner's result.
import type { Queryable } from "./db/pool.ts";
import { backoffMs } from "./retry.ts";

export interface RunRow {
  id: string;
  ticket_id: string;
  thread_id: string;
  status: string;
  attempts: number;
  max_attempts: number;
  lease_owner: string | null;
  chaos: { fault: string } | null;
  created_at: Date;
  last_error: string | null;
}

export interface ClaimedRun extends RunRow {
  previous_owner: string | null;
  previous_status: string;
}

/** Claims the next runnable run: queued and due, or running with an expired lease. */
// #region queue-claim
export async function claimNext(db: Queryable, workerId: string, leaseMs: number): Promise<ClaimedRun | null> {
  const { rows } = await db.query<ClaimedRun>(
    `WITH next AS (
       SELECT id, lease_owner AS previous_owner, status AS previous_status
         FROM runs
        WHERE (status = 'queued' AND available_at <= now())
           OR (status = 'running' AND lease_expires_at < now() AND attempts < max_attempts)
        ORDER BY available_at, created_at
        LIMIT 1
        FOR UPDATE SKIP LOCKED
     )
     UPDATE runs r
        SET status = 'running', lease_owner = $1, lease_expires_at = now() + make_interval(secs => $2::float / 1000),
            heartbeat_at = now(), attempts = r.attempts + 1, started_at = COALESCE(r.started_at, now())
       FROM next
      WHERE r.id = next.id
  RETURNING r.*, next.previous_owner, next.previous_status`,
    [workerId, leaseMs],
  );
  return rows[0] ?? null;
}
// #endregion

/** Runs whose worker died on their last allowed attempt go to the dead-letter queue. */
export async function deadLetterExpired(db: Queryable): Promise<{ id: string; ticket_id: string; lease_owner: string | null }[]> {
  const { rows } = await db.query(
    `UPDATE runs SET status = 'dead', finished_at = now(),
            last_error = COALESCE(last_error || ' / ', '') || 'worker ' || COALESCE(lease_owner, '?') || ' stopped responding on attempt ' || attempts || ' of ' || max_attempts
      WHERE status = 'running' AND lease_expires_at < now() AND attempts >= max_attempts
  RETURNING id, ticket_id, lease_owner`,
  );
  if (rows.length) await db.query("UPDATE tickets SET status = 'failed', updated_at = now() WHERE id = ANY($1)", [rows.map((r) => r.ticket_id)]);
  return rows;
}

/** Extends the leases this worker still holds; returns the ids it no longer owns. */
export async function heartbeat(db: Queryable, workerId: string, runIds: string[], leaseMs: number): Promise<string[]> {
  if (!runIds.length) return [];
  const { rows } = await db.query<{ id: string }>(
    `UPDATE runs SET lease_expires_at = now() + make_interval(secs => $3::float / 1000), heartbeat_at = now()
      WHERE id = ANY($1) AND lease_owner = $2 AND status = 'running' RETURNING id`,
    [runIds, workerId, leaseMs],
  );
  const kept = new Set(rows.map((r) => r.id));
  return runIds.filter((id) => !kept.has(id));
}

type FinalStatus = "succeeded" | "handed_off";

/** Records the end of a run. Returns false if this worker no longer holds the lease. */
export async function complete(db: Queryable, runId: string, workerId: string, status: FinalStatus, outcome: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE runs SET status = $3, outcome = $4, finished_at = now(), lease_owner = NULL, lease_expires_at = NULL
      WHERE id = $1 AND lease_owner = $2 AND status = 'running'`,
    [runId, workerId, status, outcome],
  );
  return rowCount === 1;
}

/**
 * Hands a run back without counting the attempt: it is waiting for a person, parked by the kill
 * switch, or this worker is shutting down.
 */
export async function release(db: Queryable, runId: string, workerId: string, status: "queued" | "waiting_approval" | "paused", delayMs = 0): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE runs SET status = $3, lease_owner = NULL, lease_expires_at = NULL, attempts = GREATEST(attempts - 1, 0),
            available_at = now() + make_interval(secs => $4::float / 1000)
      WHERE id = $1 AND lease_owner = $2 AND status = 'running'`,
    [runId, workerId, status, delayMs],
  );
  return rowCount === 1;
}

/** A failed attempt: retry later with backoff, or dead-letter after the last attempt. */
export async function failAttempt(
  db: Queryable,
  runId: string,
  workerId: string,
  error: string,
  backoff: { baseMs: number; capMs: number },
): Promise<{ dead: boolean; retryInMs: number } | null> {
  const { rows } = await db.query<{ attempts: number; max_attempts: number }>("SELECT attempts, max_attempts FROM runs WHERE id = $1 AND lease_owner = $2 AND status = 'running'", [runId, workerId]);
  const run = rows[0];
  if (!run) return null;
  const dead = run.attempts >= run.max_attempts;
  const retryInMs = dead ? 0 : Math.max(backoff.baseMs / 2, backoffMs(run.attempts, backoff.baseMs, backoff.capMs));
  const { rowCount } = await db.query(
    `UPDATE runs SET status = $3, last_error = $4, lease_owner = NULL, lease_expires_at = NULL,
            available_at = now() + make_interval(secs => $5::float / 1000), finished_at = CASE WHEN $3 = 'dead' THEN now() ELSE NULL END
      WHERE id = $1 AND lease_owner = $2 AND status = 'running'`,
    [runId, workerId, dead ? "dead" : "queued", error.slice(0, 2000), retryInMs],
  );
  return rowCount === 1 ? { dead, retryInMs } : null;
}
