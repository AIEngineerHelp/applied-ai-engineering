// Server-only helpers for the console: the database pool (checked once per process) and the
// signed-in operator for server components.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { authSettings, SESSION_COOKIE, verifySession, type Operator } from "./auth.ts";
import { apiDb } from "./api.ts";

/** The pool, after confirming once that migrations have been applied (they run at deploy time). */
export const db = apiDb;

export async function currentOperator(): Promise<Operator | null> {
  const store = await cookies();
  return verifySession(store.get(SESSION_COOKIE)?.value, authSettings().secret);
}

export async function requireOperator(): Promise<Operator> {
  const operator = await currentOperator();
  if (!operator) redirect("/login");
  return operator;
}
