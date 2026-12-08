// Operator sign-in. A signed, expiring session cookie (HMAC-SHA256 via Web Crypto, so it works in
// the proxy and in route handlers). The credential check is behind the Authenticator interface:
// replace PasswordAuthenticator with an OIDC/SAML flow from your identity provider and keep the
// session and every route check as they are.

export const SESSION_COOKIE = "da_session";
const SESSION_HOURS = 12;

export interface Operator {
  name: string;
}

export interface Authenticator {
  /** Returns the operator for valid credentials, or null. */
  verify(name: string, password: string): Promise<Operator | null>;
}

export interface AuthSettings {
  password: string | null;
  secret: string | null;
  /** Shown on the sign-in page: the local demo credential, or the shared password of a public demo (PUBLIC_DEMO=1). */
  demo: boolean;
}

const DEMO_PASSWORD = "operator";
const DEMO_SECRET = "local-demo-session-secret-not-for-production-use";

/** Real deployments set OPERATOR_PASSWORD and SESSION_SECRET. The local stack (DEMO_LOCAL=1) has a fixed demo credential. */
export function authSettings(): AuthSettings {
  const password = process.env.OPERATOR_PASSWORD || null;
  const secret = process.env.SESSION_SECRET || null;
  if (password && secret && secret.length >= 32) return { password, secret, demo: process.env.PUBLIC_DEMO === "1" };
  if (process.env.DEMO_LOCAL === "1") return { password: password ?? DEMO_PASSWORD, secret: secret && secret.length >= 32 ? secret : DEMO_SECRET, demo: !password };
  return { password: null, secret: null, demo: false };
}

const encoder = new TextEncoder();

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(text: string): Uint8Array {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(data)));
}

/** Constant-time comparison of two byte arrays. */
function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function signSession(operator: Operator, secret: string, now = Date.now()): Promise<string> {
  const payload = b64url(encoder.encode(JSON.stringify({ sub: operator.name, iat: now, exp: now + SESSION_HOURS * 3_600_000 })));
  return `v1.${payload}.${b64url(await hmac(secret, payload))}`;
}

export async function verifySession(token: string | undefined, secret: string | null, now = Date.now()): Promise<Operator | null> {
  if (!token || !secret) return null;
  const [version, payload, signature] = token.split(".");
  if (version !== "v1" || !payload || !signature) return null;
  try {
    if (!equal(await hmac(secret, payload), fromB64url(signature))) return null;
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(payload))) as { sub?: unknown; exp?: unknown };
    if (typeof claims.sub !== "string" || typeof claims.exp !== "number" || claims.exp < now) return null;
    return { name: claims.sub };
  } catch {
    return null;
  }
}

export class PasswordAuthenticator implements Authenticator {
  constructor(private password: string | null) {}

  async verify(name: string, password: string): Promise<Operator | null> {
    if (!this.password) return null;
    const cleanName = name.trim().slice(0, 60);
    if (!cleanName || !/^[\p{L}\p{N} ._'-]+$/u.test(cleanName)) return null;
    // Compare digests so the comparison takes the same time whatever the input length.
    const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", encoder.encode(password)), crypto.subtle.digest("SHA-256", encoder.encode(this.password))]);
    return equal(new Uint8Array(a), new Uint8Array(b)) ? { name: cleanName } : null;
  }
}

export const SESSION_MAX_AGE_S = SESSION_HOURS * 3600;
