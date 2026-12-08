// Shared pieces of the route handlers (plain Request -> Response, so tests call them directly).
import { assertMigrated } from "./db/migrate.ts";
import { getPool, type Db } from "./db/pool.ts";
import { BodyError, json } from "./http.ts";
import { log } from "./log.ts";
import { ConflictError } from "./operations.ts";

let checked: Promise<void> | undefined;

export async function apiDb(): Promise<Db> {
  const pool = getPool();
  checked ??= assertMigrated(pool).catch((error) => {
    checked = undefined;
    throw error;
  });
  await checked;
  return pool;
}

/** Maps known errors to responses; logs and hides everything else. */
export function errorResponse(error: unknown): Response {
  if (error instanceof BodyError) return json(error.status, { error: error.message });
  if (error instanceof ConflictError) return json(409, { error: error.message });
  log("error", "request failed", { error: error instanceof Error ? error.message : String(error) });
  return json(500, { error: "internal error" });
}
