import { test } from "node:test";
import assert from "node:assert/strict";
import { createHold, listHolds } from "../src/holds.ts";
import { loyaltyRequest } from "../src/loyalty.ts";
import { handleApi } from "../src/api.ts";

process.env.LOG_SPANS = "0";

test("members get a seven-day hold and guests three", () => {
  const member = createHold({ sku: "FH-101", customerEmail: "ana@fernhill.example", note: "Size M" });
  const guest = createHold({ sku: "FH-102", customerEmail: "sam@example.com" });
  assert.ok(!("error" in member) && member.holdDays === 7);
  assert.ok(!("error" in guest) && guest.holdDays === 3);
});

test("holds are validated and listed per customer", () => {
  assert.deepEqual(createHold({ sku: "NOPE", customerEmail: "a@b.c" }), { error: "unknown_sku" });
  assert.deepEqual(createHold({ sku: "FH-101", customerEmail: "not-an-email" }), { error: "invalid_email" });
  assert.equal(listHolds("ANA@fernhill.example").length, 1);
  assert.ok(loyaltyRequest("ana@fernhill.example").url.includes("ana%40fernhill.example"));
});

test("the holds API creates, rejects and lists holds", async () => {
  const post = (body: unknown) => handleApi("POST", new URL("http://localhost/api/holds"), body);
  assert.equal((await post({ sku: "FH-103", customerEmail: "lee@example.com", note: "Gift" }))?.status, 201);
  assert.equal((await post({ sku: "FH-103" }))?.status, 400);
  const list = await handleApi("GET", new URL("http://localhost/api/holds?email=lee@example.com"));
  assert.equal((list?.body as { holds: unknown[] }).holds.length, 1);
});
