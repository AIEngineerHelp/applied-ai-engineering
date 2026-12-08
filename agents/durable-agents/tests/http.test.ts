// Sign-in, sessions, CSRF/Origin protection, intake validation and rate limits, through the real
// route handlers.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { MAYA, setupDb, type TestDb } from "./helpers.ts";
import { PasswordAuthenticator, SESSION_COOKIE, signSession, verifySession } from "../lib/auth.ts";
import { isSameOrigin } from "../lib/http.ts";

process.env.OPERATOR_PASSWORD = "correct horse battery staple";
process.env.SESSION_SECRET = "a-test-session-secret-that-is-long-enough-1234";
process.env.INTAKE_API_KEY = "intake-test-key";
process.env.INTAKE_RATE_PER_MIN = "5";
process.env.LOGIN_RATE_PER_MIN = "4";

let t: TestDb;
let cookie: string;
before(async () => {
  t = await setupDb();
  cookie = `${SESSION_COOKIE}=${await signSession({ name: "Sam" }, process.env.SESSION_SECRET!)}`;
});
after(async () => {
  const { closePool } = await import("../lib/db/pool.ts");
  await closePool();
  await t.close();
});

const HOST = "127.0.0.1:4335";
function request(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  return new Request(`http://${HOST}${path}`, {
    method: init.method ?? "POST",
    headers: { host: HOST, ...init.headers },
    body: init.body === undefined ? undefined : typeof init.body === "string" ? init.body : JSON.stringify(init.body),
  });
}
const browser = (extra: Record<string, string> = {}) => ({ "content-type": "application/json", origin: `http://${HOST}`, "sec-fetch-site": "same-origin", cookie, ...extra });

test("sessions: signed, tamper-evident, expiring, and bound to the secret", async () => {
  const secret = process.env.SESSION_SECRET!;
  const token = await signSession({ name: "Sam" }, secret, 1_000);
  assert.deepEqual(await verifySession(token, secret, 2_000), { name: "Sam" });
  assert.equal(await verifySession(token, secret, 1_000 + 13 * 3_600_000), null, "expired");
  assert.equal(await verifySession(token, "another-secret-that-is-long-enough-xxxxxxxx", 2_000), null);
  const [v, payload, sig] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ sub: "Admin", iat: 1, exp: 9e15 })).toString("base64url");
  assert.equal(await verifySession(`${v}.${forged}.${sig}`, secret, 2_000), null);
  assert.equal(await verifySession(`${v}.${payload}.`, secret, 2_000), null);
  assert.equal(await verifySession(undefined, secret), null);
});

test("password check", async () => {
  const auth = new PasswordAuthenticator("pw");
  assert.deepEqual(await auth.verify("Sam", "pw"), { name: "Sam" });
  assert.equal(await auth.verify("Sam", "PW"), null);
  assert.equal(await auth.verify("", "pw"), null);
  assert.equal(await auth.verify("<script>", "pw"), null);
  assert.equal(await new PasswordAuthenticator(null).verify("Sam", ""), null);
});

test("same-origin check: Sec-Fetch-Site and Origin", () => {
  const r = (h: Record<string, string>) => new Request(`http://${HOST}/x`, { method: "POST", headers: { host: HOST, ...h } });
  assert.equal(isSameOrigin(r({ "sec-fetch-site": "same-origin", origin: `http://${HOST}` })), true);
  assert.equal(isSameOrigin(r({ "sec-fetch-site": "cross-site", origin: "https://evil.example" })), false);
  assert.equal(isSameOrigin(r({ "sec-fetch-site": "same-site", origin: `http://other.${HOST}` })), false);
  assert.equal(isSameOrigin(r({ origin: "https://evil.example" })), false);
  assert.equal(isSameOrigin(r({ origin: `http://${HOST}` })), true);
  assert.equal(isSameOrigin(r({})), false, "no browser headers at all");
  assert.equal(isSameOrigin(r({ origin: "null" })), false);
});

test("every state-changing console route refuses cross-site, non-JSON and signed-out requests", async () => {
  const { POST: approve } = await import("../app/api/approvals/[id]/route.ts");
  const { POST: retry } = await import("../app/api/runs/[id]/retry/route.ts");
  const { POST: kill } = await import("../app/api/kill-switch/route.ts");
  const { POST: logout } = await import("../app/api/auth/logout/route.ts");
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const cases: [string, (r: Request) => Promise<Response>][] = [
    ["approve", (r) => approve(r, params("apr_x"))],
    ["retry", (r) => retry(r, params("run_x"))],
    ["kill switch", (r) => kill(r)],
    ["logout", (r) => logout(r)],
  ];
  for (const [name, call] of cases) {
    const crossSite = await call(request("/", { body: { engaged: true }, headers: browser({ origin: "https://evil.example", "sec-fetch-site": "cross-site" }) }));
    assert.equal(crossSite.status, 403, `${name}: cross-site`);
    const form = await call(request("/", { body: "engaged=true", headers: browser({ "content-type": "application/x-www-form-urlencoded" }) }));
    assert.equal(form.status, 415, `${name}: form post`);
    const anonymous = await call(request("/", { body: { engaged: true }, headers: browser({ cookie: "" }) }));
    assert.equal(anonymous.status, 401, `${name}: signed out`);
  }
  const ok = await kill(request("/api/kill-switch", { body: { engaged: false }, headers: browser() }));
  assert.equal(ok.status, 200);
});

test("approve route: decides once; a second decision is a 409", async () => {
  const { submitTicket } = await import("../lib/operations.ts");
  const { runId, ticketId } = await submitTicket(t.db, { ...MAYA, externalId: "http-approve" }, "test");
  await t.db.query("UPDATE runs SET status = 'waiting_approval' WHERE id = $1", [runId]);
  await t.db.query("INSERT INTO approvals (id, run_id, ticket_id, amount_cents, reason) VALUES ('apr_http1', $1, $2, 48000, 'over limit')", [runId, ticketId]);
  const { POST } = await import("../app/api/approvals/[id]/route.ts");
  const call = (decision: string) => POST(request("/", { body: { decision }, headers: browser() }), { params: Promise.resolve({ id: "apr_http1" }) });
  assert.equal((await call("maybe")).status, 400);
  assert.equal((await call("approve")).status, 200);
  assert.equal((await call("reject")).status, 409);
  const run = (await t.db.query("SELECT status FROM runs WHERE id = $1", [runId])).rows[0];
  assert.equal(run.status, "queued", "the decision re-queues the run to resume");
  const audit = (await t.db.query("SELECT actor FROM audit_log WHERE action = 'approval_approved' AND target = $1", [ticketId])).rows[0];
  assert.equal(audit.actor, "operator:Sam");
  await t.db.query("UPDATE runs SET status = 'cancelled' WHERE id = $1", [runId]);
});

test("login: sets an HttpOnly SameSite=Strict cookie; wrong password 401; cross-site 403; rate-limited", async () => {
  const { POST } = await import("../app/api/auth/login/route.ts");
  const login = (body: unknown, h: Record<string, string> = {}) => POST(request("/api/auth/login", { body, headers: { "content-type": "application/json", origin: `http://${HOST}`, ...h } }));
  const ok = await login({ name: "Sam", password: process.env.OPERATOR_PASSWORD });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("set-cookie")!, /HttpOnly; SameSite=Strict/);
  assert.equal((await login({ name: "Sam", password: "nope" })).status, 401);
  assert.equal((await login({ name: "Sam", password: process.env.OPERATOR_PASSWORD }, { origin: "https://evil.example" })).status, 403);
  let last = 0;
  for (let i = 0; i < 4; i++) last = (await login({ name: "Sam", password: "nope" })).status;
  assert.equal(last, 429);
});

test("intake: API key required, body validated, externalId makes resubmission idempotent", async () => {
  const { POST } = await import("../app/api/tickets/route.ts");
  const api = (body: unknown, key = "intake-test-key") => POST(request("/api/tickets", { body, headers: { "content-type": "application/json", authorization: `Bearer ${key}` } }));
  assert.equal((await api(MAYA, "wrong")).status, 401);
  const bad = await api({ ...MAYA, customer: { email: "not-an-email", name: "" }, extra: 1 });
  assert.equal(bad.status, 400);
  const issues = ((await bad.json()) as { issues: { path: string }[] }).issues.map((i) => i.path);
  assert.ok(issues.includes("customer.email"));
  const first = await api({ ...MAYA, externalId: "zendesk:9001" });
  assert.equal(first.status, 201);
  const again = await api({ ...MAYA, externalId: "zendesk:9001" });
  assert.equal(again.status, 200);
  assert.equal(((await first.json()) as { ticketId: string }).ticketId, ((await again.json()) as { ticketId: string }).ticketId);
  assert.equal((await t.db.query("SELECT 1 FROM tickets WHERE external_id = 'zendesk:9001'")).rows.length, 1);
});

test("intake: chaos faults are refused where chaos is disabled", async () => {
  const { POST } = await import("../app/api/tickets/route.ts");
  process.env.CHAOS_ENABLED = "0";
  const r = await POST(request("/api/tickets", { body: { ...MAYA, chaos: { fault: "crash" } }, headers: browser() }));
  assert.equal(r.status, 400);
  assert.match(((await r.json()) as { error: string }).error, /chaos/);
  delete process.env.CHAOS_ENABLED;
});

test("intake: rate limit per credential", async () => {
  const { POST } = await import("../app/api/tickets/route.ts");
  let status = 0;
  for (let i = 0; i < 6; i++) status = (await POST(request("/api/tickets", { body: { ...MAYA, externalId: `rl-${i}` }, headers: browser() }))).status;
  assert.equal(status, 429);
  await t.db.query("UPDATE runs SET status = 'cancelled' WHERE status = 'queued'");
});
