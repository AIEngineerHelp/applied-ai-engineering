// Request guards for route handlers.
//
// Every state-changing console route requires: a valid operator session, a same-origin request
// (Sec-Fetch-Site: same-origin, or an Origin that matches the Host), and a JSON body
// (Content-Type: application/json, which a cross-site HTML form cannot send without a CORS
// preflight). The session cookie is also SameSite=Strict. Together these close the cross-site
// request forgery hole a review of a sibling example found.
import { authSettings, SESSION_COOKIE, verifySession, type Operator } from "./auth.ts";

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export function readCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

function expectedHost(request: Request): string | null {
  // Behind a reverse proxy, set TRUST_PROXY=1 so the forwarded host is used.
  if (process.env.TRUST_PROXY === "1") return request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  return request.headers.get("host");
}

/** True only for requests the browser marks as coming from this site. */
export function isSameOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const origin = request.headers.get("origin");
  if (origin !== null) {
    try {
      return new URL(origin).host === expectedHost(request);
    } catch {
      return false;
    }
  }
  // Browsers send Origin on every cross-origin POST; a request with neither header is not from a
  // browser page. Only accept it if Sec-Fetch-Site said same-origin.
  return site === "same-origin";
}

export function isJson(request: Request): boolean {
  return (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() === "application/json";
}

export async function sessionOperator(request: Request): Promise<Operator | null> {
  return verifySession(readCookie(request, SESSION_COOKIE), authSettings().secret);
}

/** For state-changing console routes. Returns the operator, or the error response to send. */
export async function guardMutation(request: Request): Promise<{ operator: Operator } | { response: Response }> {
  if (!isJson(request)) return { response: json(415, { error: "send application/json" }) };
  if (!isSameOrigin(request)) return { response: json(403, { error: "cross-origin request refused" }) };
  const operator = await sessionOperator(request);
  if (!operator) return { response: json(401, { error: "sign in first" }) };
  return { operator };
}

export async function readJson(request: Request, maxBytes = 32_768): Promise<unknown> {
  const text = await request.text();
  if (text.length > maxBytes) throw new BodyError(413, "request body too large");
  try {
    return JSON.parse(text);
  } catch {
    throw new BodyError(400, "body is not valid JSON");
  }
}

export class BodyError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The client address for rate limits. Only trusted from a proxy when TRUST_PROXY=1. */
export function clientKey(request: Request): string {
  if (process.env.TRUST_PROXY === "1") return request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  return "direct";
}

/** The session cookie: HttpOnly, SameSite=Strict, Secure whenever the request came over HTTPS. */
export function sessionCookie(value: string, maxAge: number, request: Request): string {
  const secure = new URL(request.url).protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}
