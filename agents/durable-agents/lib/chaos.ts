// Fault injection ("chaos") for proving the service recovers. A fault is attached to one run when
// the ticket is submitted. It only works with the local providers, and only where chaos is enabled
// (on by default for local development, off in production unless CHAOS_ENABLED=1).
import type { Queryable } from "./db/pool.ts";
import { providerConfig } from "./config.ts";

export const FAULTS = ["crash", "slow-tool", "lost-reply", "rate-limit", "runaway-model", "crash-loop"] as const;
export type Fault = (typeof FAULTS)[number];

export interface ChaosSpec {
  fault: Fault;
}

export const FAULT_INFO: Record<Fault, { label: string; what: string }> = {
  crash: {
    label: "Worker killed mid-step",
    what: "The worker process is killed with SIGKILL right after the payment provider refunds the order, before the step is checkpointed.",
  },
  "slow-tool": {
    label: "Slow email provider",
    what: "The first email request takes twice the call timeout. The provider still delivers it, late.",
  },
  "lost-reply": {
    label: "Lost provider reply",
    what: "The payment provider performs the refund, then the connection drops before the reply arrives.",
  },
  "rate-limit": {
    label: "429 storm",
    what: "Every model call is rate-limited (HTTP 429) for the first 4 seconds of the run.",
  },
  "runaway-model": {
    label: "Runaway model",
    what: "The model returns malformed output on every call, each with a 60,000-token context (illustrative).",
  },
  "crash-loop": {
    label: "Crash on every attempt",
    what: "The worker is killed at the start of the run on every attempt (a poison message).",
  },
};

export const RATE_LIMIT_STORM_MS = 4_000;

export function chaosEnabled(): boolean {
  const providers = providerConfig();
  if (providers.payments !== "local" || providers.email !== "local") return false;
  if (process.env.CHAOS_ENABLED === "1") return true;
  if (process.env.CHAOS_ENABLED === "0") return false;
  return process.env.NODE_ENV !== "production" || process.env.DEMO_LOCAL === "1";
}

/** True the first time `key` is seen, across all processes (backed by the database). */
export async function firstTime(db: Queryable, key: string): Promise<boolean> {
  const { rowCount } = await db.query("INSERT INTO chaos_fired (key) VALUES ($1) ON CONFLICT (key) DO NOTHING", [key]);
  return rowCount === 1;
}

/** Really kills this process: no finally blocks, no shutdown hooks, no flushed buffers. */
export function killSelf(): never {
  process.kill(process.pid, "SIGKILL");
  // SIGKILL is delivered asynchronously; block until it lands.
  for (;;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
}
