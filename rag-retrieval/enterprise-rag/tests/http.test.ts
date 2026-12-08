// Cross-site request forgery guard on the POST routes: a page on another site must not be
// able to re-ingest documents or send paid questions to a locally running app.
process.env.PGLITE_DIR = "memory";
delete process.env.DATABASE_URL;
delete process.env.ADMIN_TOKEN;

import assert from "node:assert/strict";
import { test } from "node:test";
import { guardPost } from "../lib/http.ts";

const { POST: admin } = await import("../app/api/admin/route.ts");

const req = (headers: Record<string, string>, body = JSON.stringify({ action: "unknown" })) =>
  new Request("http://127.0.0.1:4332/api/admin", { method: "POST", headers: { host: "127.0.0.1:4332", ...headers }, body });

test("a cross-site text/plain POST to the admin route is refused before it touches the index", async () => {
  const res = await admin(req({ "content-type": "text/plain", origin: "https://evil.example", "sec-fetch-site": "cross-site" }));
  assert.equal(res.status, 415);
});

test("a cross-site JSON POST is refused", async () => {
  const res = await admin(req({ "content-type": "application/json", origin: "https://evil.example" }));
  assert.equal(res.status, 403);
  assert.equal(guardPost(req({ "content-type": "application/json", "sec-fetch-site": "cross-site" }))?.status, 403);
  assert.equal(guardPost(req({ "content-type": "application/json", "sec-fetch-site": "same-site" }))?.status, 403);
});

test("same-origin JSON requests from the app's own pages, and non-browser clients, pass", () => {
  assert.equal(guardPost(req({ "content-type": "application/json", origin: "http://127.0.0.1:4332", "sec-fetch-site": "same-origin" })), null);
  assert.equal(guardPost(req({ "content-type": "application/json; charset=utf-8" })), null);
});
