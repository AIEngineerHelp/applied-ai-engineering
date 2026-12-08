// The per-run trace: every step, call attempt, retry, checkpoint, lease change and chaos fault is
// a row in run_events (and a structured log line). The console's run view reads it.
import type { Queryable } from "./db/pool.ts";
import { log } from "./log.ts";

export type EventKind =
  | "claimed"
  | "taken_over"
  | "step_started"
  | "step_finished"
  | "call_attempt"
  | "checkpoint"
  | "chaos"
  | "interrupted"
  | "budget_stop"
  | "kill_switch"
  | "attempt_failed"
  | "deferred"
  | "dead_lettered"
  | "succeeded"
  | "handed_off"
  | "released"
  | "lease_lost";

export interface EventFields {
  step?: string;
  worker?: string;
  attempt?: number;
  durationMs?: number;
  data?: Record<string, unknown>;
}

const WARN: EventKind[] = ["attempt_failed", "dead_lettered", "lease_lost", "budget_stop"];

export async function recordEvent(db: Queryable, runId: string, kind: EventKind, fields: EventFields = {}): Promise<void> {
  await db.query("INSERT INTO run_events (run_id, kind, step, worker, attempt, duration_ms, data) VALUES ($1, $2, $3, $4, $5, $6, $7)", [
    runId,
    kind,
    fields.step ?? null,
    fields.worker ?? null,
    fields.attempt ?? null,
    fields.durationMs ?? null,
    JSON.stringify(fields.data ?? {}),
  ]);
  log(WARN.includes(kind) ? "warn" : "info", kind, { run: runId, step: fields.step, worker: fields.worker, attempt: fields.attempt, ms: fields.durationMs, ...fields.data });
}

export async function audit(db: Queryable, actor: string, action: string, target: string | null, data: Record<string, unknown> = {}): Promise<void> {
  await db.query("INSERT INTO audit_log (actor, action, target, data) VALUES ($1, $2, $3, $4)", [actor, action, target, JSON.stringify(data)]);
}
