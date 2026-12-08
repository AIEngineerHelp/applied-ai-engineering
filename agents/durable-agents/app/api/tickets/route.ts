// Ticket intake. Two ways in:
//   - machines (a helpdesk webhook): Authorization: Bearer <INTAKE_API_KEY>
//   - the console's form: an operator session, same-origin, JSON
// Both are rate-limited, validated with zod, and idempotent on externalId.
import { timingSafeEqual, createHash } from "node:crypto";
import { apiDb, errorResponse } from "@/lib/api";
import { intakeConfig, serverlessConfig } from "@/lib/config";
import { listTickets } from "@/lib/console-data";
import { clientKey, guardMutation, isJson, json, readJson, sessionOperator } from "@/lib/http";
import { ChaosDisabledError, TicketInput, submitTicket } from "@/lib/operations";
import { hit } from "@/lib/ratelimit";
import { kick } from "@/lib/kick";

export const dynamic = "force-dynamic";

function bearerOk(request: Request): boolean {
  const expected = process.env.INTAKE_API_KEY;
  const header = request.headers.get("authorization") ?? "";
  if (!expected || !header.startsWith("Bearer ")) return false;
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(header.slice(7).trim()), digest(expected));
}

export async function POST(request: Request) {
  let actor: string;
  let source: "api" | "console";
  if (request.headers.has("authorization")) {
    if (!bearerOk(request)) return json(401, { error: "invalid API key" });
    if (!isJson(request)) return json(415, { error: "send application/json" });
    actor = "api:intake";
    source = "api";
  } else {
    const guard = await guardMutation(request);
    if ("response" in guard) return guard.response;
    actor = `operator:${guard.operator.name}`;
    source = "console";
  }
  try {
    const db = await apiDb();
    const limit = await hit(db, `intake:${source === "api" ? "api-key" : actor}:${clientKey(request)}`, intakeConfig().perMinute);
    if (!limit.allowed) return json(429, { error: "rate limit exceeded" }, { "Retry-After": String(limit.retryAfterS) });
    const parsed = TicketInput.safeParse(await readJson(request));
    if (!parsed.success) return json(400, { error: "invalid ticket", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    const cap = serverlessConfig().dailyTickets;
    if (cap) {
      const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM tickets WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'");
      if (rows[0].n >= cap) return json(429, { error: `this demo accepts ${cap} tickets a day across all visitors; try again tomorrow (UTC)` });
    }
    const result = await submitTicket(db, parsed.data, actor, source);
    await kick(db);
    return json(result.created ? 201 : 200, result);
  } catch (error) {
    if (error instanceof ChaosDisabledError) return json(400, { error: error.message });
    return errorResponse(error);
  }
}

export async function GET(request: Request) {
  if (!bearerOk(request) && !(await sessionOperator(request))) return json(401, { error: "sign in or send an API key" });
  try {
    return json(200, { tickets: await listTickets(await apiDb(), 100) });
  } catch (error) {
    return errorResponse(error);
  }
}
