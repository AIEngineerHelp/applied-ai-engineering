// Small helpers shared by the API routes.
import { NextResponse } from "next/server";
import { type Role, isRole } from "./access";
import { config } from "./config";
import { ModelError } from "./gemini";
import { AskError } from "./rag";

export const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });

export function roleFrom(value: unknown): Role {
  return isRole(value) ? value : "employee";
}

export function fail(err: unknown) {
  if (err instanceof AskError) return json({ error: err.message }, err.status);
  if (err instanceof ModelError) {
    console.error("[model]", err.message);
    return json({ error: err.retryable ? "The model provider is busy or unavailable. Please try again in a moment." : err.message }, err.retryable ? 503 : 500);
  }
  console.error(err);
  return json({ error: "Something went wrong on the server." }, 500);
}

function expectedHost(request: Request): string | null {
  // Behind a reverse proxy that rewrites Host, set TRUST_PROXY=1 so the forwarded host is used.
  if (process.env.TRUST_PROXY === "1") return request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  return request.headers.get("host");
}

/** True only for requests the browser marks as coming from this site (same pattern as agents/durable-agents). */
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
  // Browsers send Origin on every cross-origin POST, so a request with neither header is not
  // from another site's page (curl, scripts, tests). Those are allowed; the admin token and the
  // rate and spend limits still apply to them.
  return true;
}

export function isJson(request: Request): boolean {
  return (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() === "application/json";
}

/**
 * For every POST route: a JSON body (a cross-site HTML form cannot send one without a CORS
 * preflight) and no cross-site Origin or Sec-Fetch-Site. Without this, any page a developer
 * visits could POST to the local app, re-ingest documents or send paid questions.
 * Returns the error response to send, or null when the request may proceed.
 */
export function guardPost(request: Request): Response | null {
  if (!isJson(request)) return json({ error: "Send the request as application/json." }, 415);
  if (!isSameOrigin(request)) return json({ error: "Cross-site request refused." }, 403);
  return null;
}

/** Admin actions (document updates, cache reset) are allowed with ADMIN_TOKEN, or on a local PGlite database. */
export function isAdmin(request: Request): boolean {
  const token = config().ADMIN_TOKEN;
  if (token) return request.headers.get("authorization") === `Bearer ${token}`;
  return !config().DATABASE_URL && process.env.NODE_ENV !== "production";
}

export const adminAvailable = () => !!config().ADMIN_TOKEN || (!config().DATABASE_URL && process.env.NODE_ENV !== "production");
