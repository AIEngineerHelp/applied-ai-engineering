// Every limit, timeout, price and model id in one place, read from the environment at call time
// so tests and the chaos suite can tighten them per process. Defaults suit a small support team.

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a non-negative number, got "${raw}"`);
  return value;
}

export const APP_PORT = 4335;
export const LOCAL_DB_PORT = 54335;

export function queueConfig() {
  const leaseMs = num("LEASE_MS", 15_000);
  return {
    /** How long a claimed run stays owned without a heartbeat. A dead worker's run is taken over after this. */
    leaseMs,
    heartbeatMs: num("HEARTBEAT_MS", Math.max(200, Math.floor(leaseMs / 3))),
    pollMs: num("POLL_MS", 500),
    /** Runs one worker process executes at the same time. */
    concurrency: num("WORKER_CONCURRENCY", 2),
    /** Claims per run before it is dead-lettered. A crash counts as an attempt. */
    maxAttempts: num("RUN_MAX_ATTEMPTS", 4),
    /** Job-level backoff between attempts: base * 2^(attempt-1), capped, with full jitter. */
    retryBaseMs: num("RUN_RETRY_BASE_MS", 2_000),
    retryCapMs: num("RUN_RETRY_CAP_MS", 60_000),
    /**
     * A provider answering "still in progress" (409) is not a failure: the run is put back and
     * checked again after this delay, without using an attempt, at most this many times.
     */
    conflictDelayMs: num("CONFLICT_DELAY_MS", 5_000),
    maxConflictDeferrals: num("MAX_CONFLICT_DEFERRALS", 12),
    /** On SIGTERM, how long in-flight runs may finish before they are handed back to the queue. */
    shutdownGraceMs: num("SHUTDOWN_GRACE_MS", 20_000),
  };
}

export function callConfig() {
  return {
    /** Attempts per tool or model call, including the first. */
    maxAttempts: num("CALL_MAX_ATTEMPTS", 4),
    baseBackoffMs: num("CALL_BACKOFF_MS", 250),
    maxBackoffMs: num("CALL_BACKOFF_CAP_MS", 4_000),
    timeouts: {
      model: num("MODEL_TIMEOUT_MS", 60_000),
      orders: num("ORDERS_TIMEOUT_MS", 3_000),
      payments: num("PAYMENTS_TIMEOUT_MS", 10_000),
      email: num("EMAIL_TIMEOUT_MS", 10_000),
      tickets: num("TICKETS_TIMEOUT_MS", 3_000),
    },
  };
}

export function budgetConfig() {
  return {
    /** Hard per-run limits. When one is reached the run stops and is handed to a person. */
    runUsd: num("RUN_BUDGET_USD", 0.05),
    runModelCalls: num("RUN_BUDGET_CALLS", 12),
    /** Model spend across all runs per UTC day. */
    dailyUsd: num("DAILY_BUDGET_USD", 5),
    /** LangGraph recursion limit: the most graph steps one invocation may take. */
    maxGraphSteps: num("RUN_MAX_STEPS", 25),
  };
}

export type ModelMode = "scripted" | "gemini";

export function modelConfig() {
  const live = process.env.MODEL_MODE === "gemini";
  return {
    mode: (live ? "gemini" : "scripted") as ModelMode,
    /** Model ids were taken from the agentic-sdlc example, checked against the Gemini API on 2026-11-10. */
    triageModel: process.env.TRIAGE_MODEL ?? "gemini-3.5-flash-lite",
    writerModel: process.env.WRITER_MODEL ?? "gemini-3.5-flash-lite",
    /** Simulated latency of the scripted model, so the console shows runs in motion. 0 in tests. */
    scriptedLatencyMs: num("SCRIPTED_LATENCY_MS", 0),
  };
}

/**
 * US dollars per one million tokens. The scripted model reports illustrative token counts and is
 * priced like flash-lite, so its dollar figures are illustrative too.
 */
export const PRICES: Record<string, { input: number; output: number }> = {
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  scripted: { input: 0.3, output: 2.5 },
};

export function providerConfig() {
  return {
    payments: (process.env.PAYMENTS_PROVIDER ?? "local") as "local" | "stripe",
    email: (process.env.EMAIL_PROVIDER ?? "local") as "local" | "resend",
    emailFrom: process.env.EMAIL_FROM ?? "Support <support@example.com>",
  };
}

export function intakeConfig() {
  return {
    /** Requests per key (or IP) per minute on the intake API. */
    perMinute: num("INTAKE_RATE_PER_MIN", 30),
    loginPerMinute: num("LOGIN_RATE_PER_MIN", 10),
  };
}

/** The public demo on a serverless host (Vercel). Off unless SERVERLESS_WORKERS=1. */
export function serverlessConfig() {
  return {
    /** Start short-lived workers inside requests instead of relying on `npm run worker`. */
    enabled: process.env.SERVERLESS_WORKERS === "1",
    /** How long one serverless worker may run before it stops gracefully (keep under the function's max duration). */
    drainMs: num("DRAIN_MS", 45_000),
    /** Minutes after which an engaged kill switch releases itself (0 = never). */
    killSwitchMinutes: num("KILL_SWITCH_AUTO_RELEASE_MIN", 0),
    /** Tickets the console form accepts per UTC day across all visitors (0 = no cap). */
    dailyTickets: num("DAILY_TICKET_CAP", 0),
  };
}
