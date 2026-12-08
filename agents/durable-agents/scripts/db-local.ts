// Runs the local Postgres on 127.0.0.1 so the console and workers can share it.
import { join } from "node:path";
import { LOCAL_DB_PORT } from "../lib/config.ts";
import { startLocalDb } from "../lib/db/local.ts";

const db = await startLocalDb({ dataDir: join(process.cwd(), ".data", "postgres"), port: LOCAL_DB_PORT });
console.log(`local Postgres on ${db.url}`);
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, async () => (await db.stop(), process.exit(0)));
