import { test } from "node:test";
import assert from "node:assert/strict";
import { quickView } from "../src/quickview.ts";
import { handleApi } from "../src/api.ts";

process.env.LOG_SPANS = "0";

test("quick view shows stock and similar products", () => {
  const view = quickView("FH-101");
  assert.equal(view?.availability, "in_stock");
  assert.ok((view?.totalStock ?? 0) > 0);
  assert.equal(view?.similar.length, 3);
  assert.ok(view?.similar.every((p) => p.category === view.product.category));
});

test("quick view of an unknown SKU is undefined", () => {
  assert.equal(quickView("FH-999"), undefined);
});

test("GET /api/quickview/:sku returns the quick view or 404", async () => {
  assert.equal((await handleApi("GET", new URL("http://localhost/api/quickview/FH-101")))?.status, 200);
  assert.equal((await handleApi("GET", new URL("http://localhost/api/quickview/FH-999")))?.status, 404);
});
