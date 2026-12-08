// One pg pool per process. DATABASE_URL points at any Postgres 14+ (Neon, RDS, local);
// without it, the local Postgres started by `npm run local` (lib/db/local.ts) is used.
import pg from "pg";
import { LOCAL_DB_PORT } from "../config.ts";

export type Db = pg.Pool;
export type Queryable = pg.Pool | pg.PoolClient;

let pool: pg.Pool | undefined;

export function databaseUrl(): string {
  return process.env.DATABASE_URL || `postgres://durable:durable-local@127.0.0.1:${LOCAL_DB_PORT}/postgres?sslmode=disable`;
}

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({ connectionString: databaseUrl(), max: Number(process.env.DB_POOL_MAX ?? 5), idleTimeoutMillis: 10_000 });
    // An idle client losing its connection must not crash the process; the next query reconnects.
    pool.on("error", (error) => console.error(JSON.stringify({ level: "error", msg: "idle database client error", error: error.message })));
  }
  return pool;
}

export async function closePool(): Promise<void> {
  const p = pool;
  pool = undefined;
  await p?.end();
}

/** Runs `fn` inside one transaction on one connection. */
export async function inTransaction<T>(db: pg.Pool, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
