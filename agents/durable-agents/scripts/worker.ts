// One worker process. Run several (on one machine or many) against the same database.
//   npm run worker            scripted model (offline, $0)
//   npm run worker -- --live  Gemini (paid; needs GEMINI_API_KEY)
import { assertMigrated } from "../lib/db/migrate.ts";
import { closePool, getPool } from "../lib/db/pool.ts";
import { log } from "../lib/log.ts";
import { Worker } from "../lib/worker.ts";

if (process.argv.includes("--live")) process.env.MODEL_MODE = "gemini";
else delete process.env.MODEL_MODE;

const db = getPool();
await assertMigrated(db);
const worker = new Worker(db);
await worker.start();

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    log("info", "shutdown requested", { worker: worker.id, signal });
    await worker.stop();
    await closePool();
    process.exit(0);
  });
}
