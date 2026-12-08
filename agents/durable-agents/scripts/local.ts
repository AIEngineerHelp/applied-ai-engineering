// The whole service on one machine with zero setup:
//   local Postgres (embedded, unless DATABASE_URL is set) -> migrations -> demo orders
//   -> N worker processes (restarted if they die, like systemd or Kubernetes would)
//   -> the operator console on http://127.0.0.1:4335
//
//   npm run local            production build (run `npm run build` first)
//   npm run dev              Next.js dev server instead
//   WORKERS=3 npm run local  more workers
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { APP_PORT, LOCAL_DB_PORT } from "../lib/config.ts";
import { startLocalDb, type LocalDb } from "../lib/db/local.ts";
import { migrate } from "../lib/db/migrate.ts";
import { closePool, getPool } from "../lib/db/pool.ts";
import { seedDemo } from "../lib/seed.ts";

const dev = process.argv.includes("--dev");
const workerCount = Number(process.env.WORKERS ?? 2);
let localDb: LocalDb | undefined;

if (!process.env.DATABASE_URL) {
  localDb = await startLocalDb({ dataDir: join(process.cwd(), ".data", "postgres"), port: LOCAL_DB_PORT });
  process.env.DATABASE_URL = localDb.url;
  console.log(`local Postgres on 127.0.0.1:${localDb.port}, data in .data/postgres`);
}
await migrate(getPool(), (m) => console.log(m));
await seedDemo(getPool());
await closePool();

const env = {
  ...process.env,
  DEMO_LOCAL: "1",
  // Slow the scripted model down a little so runs are visible in the console.
  SCRIPTED_LATENCY_MS: process.env.SCRIPTED_LATENCY_MS ?? "700",
  LEASE_MS: process.env.LEASE_MS ?? "8000",
  RUN_RETRY_BASE_MS: process.env.RUN_RETRY_BASE_MS ?? "1500",
};

const children = new Set<ChildProcess>();
let shuttingDown = false;

function startWorker(slot: number) {
  const child = spawn(process.execPath, ["--import=tsx", "scripts/worker.ts"], { env, stdio: "inherit" });
  children.add(child);
  child.on("exit", (code, signal) => {
    children.delete(child);
    if (shuttingDown) return;
    console.log(`[supervisor] worker ${slot} exited (${signal ?? `code ${code}`}); starting a new one`);
    setTimeout(() => startWorker(slot), 500);
  });
}

for (let i = 1; i <= workerCount; i++) startWorker(i);

if (!dev && !existsSync(join(process.cwd(), ".next", "BUILD_ID"))) {
  console.error("no production build found: run `npm run build` first, or use `npm run dev`");
  await shutdown(1);
}
const nextBin = join(process.cwd(), "node_modules", "next", "dist", "bin", "next");
const web = spawn(process.execPath, [nextBin, dev ? "dev" : "start", "--hostname", "127.0.0.1", "--port", String(APP_PORT)], { env, stdio: "inherit" });
children.add(web);
web.on("exit", () => void shutdown(0));
console.log(`console: http://127.0.0.1:${APP_PORT}  (${workerCount} workers)`);

async function shutdown(code: number) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) child.kill("SIGTERM");
  await Promise.all([...children].map((c) => new Promise((r) => (c.exitCode !== null || c.signalCode !== null ? r(null) : c.once("exit", r)))));
  await localDb?.stop();
  process.exit(code);
}
process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));
