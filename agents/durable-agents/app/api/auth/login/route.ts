// Operator sign-in: same-origin JSON only, rate-limited, sets a signed HttpOnly SameSite=Strict cookie.
import { apiDb, errorResponse } from "@/lib/api";
import { authSettings, PasswordAuthenticator, SESSION_MAX_AGE_S, signSession } from "@/lib/auth";
import { intakeConfig } from "@/lib/config";
import { audit } from "@/lib/events";
import { clientKey, isJson, isSameOrigin, json, readJson, sessionCookie } from "@/lib/http";
import { hit } from "@/lib/ratelimit";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!isJson(request)) return json(415, { error: "send application/json" });
    if (!isSameOrigin(request)) return json(403, { error: "cross-origin request refused" });
    const settings = authSettings();
    if (!settings.password || !settings.secret) return json(503, { error: "sign-in is not configured: set OPERATOR_PASSWORD and SESSION_SECRET (32+ characters)" });
    const db = await apiDb();
    const limit = await hit(db, `login:${clientKey(request)}`, intakeConfig().loginPerMinute);
    if (!limit.allowed) return json(429, { error: "too many attempts; wait a minute" }, { "Retry-After": String(limit.retryAfterS) });
    const body = (await readJson(request, 2048)) as { name?: unknown; password?: unknown };
    const operator = await new PasswordAuthenticator(settings.password).verify(String(body?.name ?? ""), String(body?.password ?? ""));
    if (!operator) {
      await audit(db, "anonymous", "sign_in_failed", null, { name: String(body?.name ?? "").slice(0, 60) });
      return json(401, { error: "wrong name or password" });
    }
    await audit(db, `operator:${operator.name}`, "signed_in", null);
    return json(200, { ok: true, operator: operator.name }, { "Set-Cookie": sessionCookie(await signSession(operator, settings.secret), SESSION_MAX_AGE_S, request) });
  } catch (error) {
    return errorResponse(error);
  }
}
