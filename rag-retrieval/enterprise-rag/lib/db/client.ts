// One small SQL interface over two Postgres backends:
// - Production: any Postgres with pgvector 0.8+ (Neon in the hosted demo), through a pooled connection.
// - Local development and tests: PGlite, Postgres compiled to WebAssembly, in .data/pglite.
//   No Docker or server is needed, and it runs the same SQL, indexes and extensions.
//
// Search code is written in plain SQL on purpose: the queries (HNSW settings, filters,
// BM25) are the lesson, and an ORM would hide them.

import { readdirSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { config } from "../config";

export interface Sql {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  /** Runs fn inside one transaction, so SET LOCAL settings apply only to its queries. */
  tx<T>(fn: (q: Sql) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  kind: "pglite" | "postgres";
}

const MIGRATIONS = join(/*turbopackIgnore: true*/ process.cwd(), "migrations");

async function pglite(dir: string): Promise<Sql> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { vector } = await import("@electric-sql/pglite-pgvector");
  if (dir !== "memory") mkdirSync(dir, { recursive: true });
  const pg = dir === "memory" ? new PGlite({ extensions: { vector } }) : new PGlite(dir, { extensions: { vector } });
  type Tx = { query: (t: string, p?: unknown[]) => Promise<{ rows: unknown[] }> };
  const wrap = (c: Tx): Omit<Sql, "tx" | "close" | "kind"> => ({
    query: async <T>(text: string, params?: unknown[]) => (await c.query(text, params)).rows as T[],
  });
  const sql: Sql = {
    kind: "pglite",
    ...wrap(pg),
    // PGlite runs one statement at a time, so a nested tx simply reuses the transaction.
    tx: (fn) => pg.transaction((t) => fn({ ...sql, ...wrap(t), tx: (inner) => inner({ ...sql, ...wrap(t) }) })),
    close: () => pg.close(),
  };
  return sql;
}

async function postgres(url: string): Promise<Sql> {
  const { Pool } = await import("@neondatabase/serverless");
  const pool = new Pool({ connectionString: url, max: 5 });
  const sql: Sql = {
    kind: "postgres",
    query: async <T>(text: string, params?: unknown[]) => (await pool.query(text, params)).rows as T[],
    tx: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const inner: Sql = { ...sql, query: async <T>(t: string, p?: unknown[]) => (await client.query(t, p)).rows as T[], tx: (f) => f(inner) };
        const out = await fn(inner);
        await client.query("commit");
        return out;
      } catch (err) {
        await client.query("rollback").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
  return sql;
}

/** Applies every migrations/*.sql file not yet recorded, in name order. */
export async function migrate(sql: Sql): Promise<string[]> {
  await sql.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  const done = new Set((await sql.query<{ name: string }>("select name from schema_migrations")).map((r) => r.name));
  const applied: string[] = [];
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(file)) continue;
    const text = readFileSync(join(MIGRATIONS, file), "utf8");
    await sql.tx(async (q) => {
      for (const statement of splitStatements(text)) await q.query(statement);
      await q.query("insert into schema_migrations (name) values ($1)", [file]);
    });
    applied.push(file);
  }
  return applied;
}

/** Splits a migration file on semicolons that end a line (the files avoid procedural bodies). */
function splitStatements(text: string): string[] {
  return text
    .replace(/--.*$/gm, "")
    .split(/;\s*$/m)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function openDb(options: { url?: string; dir?: string } = {}): Promise<Sql> {
  const url = options.url ?? config().DATABASE_URL;
  const sql = url ? await postgres(url) : await pglite(options.dir ?? config().PGLITE_DIR ?? join(/*turbopackIgnore: true*/ process.cwd(), ".data", "pglite"));
  await migrate(sql);
  return sql;
}

const g = globalThis as unknown as { __erag_db?: Promise<Sql> };

/** The shared client: one pool (or one PGlite instance) per server process. */
export function db(): Promise<Sql> {
  g.__erag_db ??= openDb().catch((err) => {
    g.__erag_db = undefined;
    throw err;
  });
  return g.__erag_db;
}

/** pgvector's text form of a vector, passed as a parameter and cast with ::vector. */
export const vec = (v: ArrayLike<number>): string => `[${Array.from(v, (x) => (Number.isFinite(x) ? +x.toFixed(6) : 0)).join(",")}]`;
