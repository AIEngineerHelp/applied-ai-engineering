// Applies lib/db/migrations/*.sql in order, once each, under an advisory lock so two deploys
// cannot migrate at the same time; then creates LangGraph's checkpoint tables. Run at deploy
// time (`npm run db:migrate`), never per request. Processes call assertMigrated() on start.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";
import type { Db } from "./pool.ts";

// Resolved from the project root (npm scripts, tests and Next.js all run there).
const MIGRATIONS_DIR = join(process.cwd(), "lib", "db", "migrations");
const LOCK_ID = 726_026;

export function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
}

export async function migrate(db: Db, log: (msg: string) => void = () => {}): Promise<string[]> {
  const client = await db.connect();
  const applied: string[] = [];
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await client.query<{ version: string }>("SELECT version FROM schema_migrations")).rows.map((r) => r.version));
    for (const file of migrationFiles()) {
      if (done.has(file)) continue;
      const sql = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [file]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`migration ${file} failed: ${(error as Error).message}`);
      }
      applied.push(file);
      log(`applied ${file}`);
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]).catch(() => {});
    client.release();
  }
  // LangGraph's own tables (checkpoints, checkpoint_blobs, checkpoint_writes, checkpoint_migrations).
  await new PostgresSaver(db).setup();
  return applied;
}

/** Refuses to start a worker or serve the console against a database with pending migrations. */
export async function assertMigrated(db: Db): Promise<void> {
  let done: Set<string>;
  try {
    done = new Set((await db.query<{ version: string }>("SELECT version FROM schema_migrations")).rows.map((r) => r.version));
  } catch {
    throw new Error("database is not migrated: run `npm run db:migrate`");
  }
  const pending = migrationFiles().filter((f) => !done.has(f));
  if (pending.length) throw new Error(`pending migrations: ${pending.join(", ")}; run \`npm run db:migrate\``);
}
