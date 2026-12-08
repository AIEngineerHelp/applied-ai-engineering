// Shared test setup: a fresh throwaway Postgres server per test file,
// migrated and seeded, plus helpers to start real worker processes and wait for outcomes.
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import pg from "pg";
import { startLocalDb, type LocalDb } from "../lib/db/local.ts";
import { migrate } from "../lib/db/migrate.ts";
import { seedDemo } from "../lib/seed.ts";

/** Fast timings so crash, lease and retry tests finish in seconds. */
export const FAST_ENV: Record<string, string> = {
  LEASE_MS: "1500",
  HEARTBEAT_MS: "300",
  POLL_MS: "100",
  RUN_RETRY_BASE_MS: "300",
  RUN_RETRY_CAP_MS: "2000",
  CALL_BACKOFF_MS: "50",
  CALL_BACKOFF_CAP_MS: "600",
  SHUTDOWN_GRACE_MS: "3000",
  EMAIL_TIMEOUT_MS: "600",
  PAYMENTS_TIMEOUT_MS: "1500",
  LOG_SILENT: "1",
  SCRIPTED_LATENCY_MS: "0",
};
Object.assign(process.env, FAST_ENV);

export interface TestDb {
  db: pg.Pool;
  url: string;
  local: LocalDb;
  close: () => Promise<void>;
}

export async function setupDb(): Promise<TestDb> {
  const local = await startLocalDb();
  process.env.DATABASE_URL = local.url;
  const db = new pg.Pool({ connectionString: local.url, max: 6 });
  await migrate(db);
  await seedDemo(db);
  return {
    db,
    url: local.url,
    local,
    close: async () => {
      await db.end();
      await local.stop();
    },
  };
}

const ROOT = join(import.meta.dirname, "..");

export interface WorkerProcess {
  child: ChildProcess;
  output: () => string;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

export function spawnWorker(url: string, env: Record<string, string> = {}): WorkerProcess {
  const child = spawn(process.execPath, ["--import=tsx", join(ROOT, "scripts", "worker.ts")], {
    cwd: ROOT,
    env: { ...process.env, ...FAST_ENV, DATABASE_URL: url, LOG_SILENT: "0", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "";
  child.stdout!.on("data", (d) => (out += d));
  child.stderr!.on("data", (d) => (out += d));
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  return { child, output: () => out, exited };
}

export async function stopWorker(w: WorkerProcess): Promise<void> {
  if (w.child.exitCode !== null || w.child.signalCode !== null) return;
  w.child.kill("SIGTERM");
  await w.exited;
}

export async function waitFor<T>(what: string, fn: () => Promise<T | null | undefined | false>, timeoutMs = 20_000, everyMs = 100): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, everyMs));
  }
}

export async function runRow(db: pg.Pool, runId: string) {
  return (await db.query("SELECT * FROM runs WHERE id = $1", [runId])).rows[0];
}

export function waitForStatus(db: pg.Pool, runId: string, statuses: string[], timeoutMs = 20_000) {
  return waitFor(`run ${runId} to reach ${statuses.join("/")}`, async () => {
    const r = await runRow(db, runId);
    return statuses.includes(r.status) ? r : null;
  }, timeoutMs);
}

export async function ledgerFor(db: pg.Pool, orderId: string, ticketId: string) {
  const refunds = (await db.query("SELECT * FROM payment_ledger WHERE order_id = $1 AND status = 'succeeded' ORDER BY created_at", [orderId])).rows;
  const emails = (await db.query("SELECT * FROM email_outbox WHERE ticket_id = $1 ORDER BY created_at", [ticketId])).rows;
  return { refunds, emails, refundedCents: refunds.reduce((s, r) => s + r.amount_cents, 0) };
}

export async function eventsFor(db: pg.Pool, runId: string) {
  return (await db.query("SELECT kind, step, worker, attempt, data FROM run_events WHERE run_id = $1 ORDER BY id", [runId])).rows;
}

export const MAYA = {
  customer: { email: "maya.chen@example.com", name: "Maya Chen" },
  subject: "Jacket arrived damaged",
  body: "Hi, my order ORD-1042 arrived and the waxed jacket is torn at the seam. Could I get a refund of $120 for the jacket please?",
  orderId: "ORD-1042",
};

export const DANIEL = {
  customer: { email: "daniel.okafor@example.com", name: "Daniel Okafor" },
  subject: "Sleeping bag zip broken",
  body: "The zip on the sleeping bag from ORD-1043 is broken out of the box. I'd like a refund please.",
  orderId: "ORD-1043",
};
