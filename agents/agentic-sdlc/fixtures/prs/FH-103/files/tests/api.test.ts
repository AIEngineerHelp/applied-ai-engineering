import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/api.ts";

process.env.LOG_SPANS = "0";
const get = (path: string) => handleApi("GET", new URL(path, "http://localhost"));

test("GET /api/products searches the catalog", async () => {
  const response = await get("/api/products?q=tent");
  assert.equal(response?.status, 200);
  assert.ok((response?.body as { products: unknown[] }).products.length > 0);
});

test("GET /api/stock/:sku returns stock per store", async () => {
  const response = await get("/api/stock/FH-101");
  assert.equal(response?.status, 200);
  const body = response?.body as { stores: { quantity: number; distanceKm: number }[] };
  assert.equal(body.stores.length, 4);
  assert.equal(typeof body.stores[0].quantity, "number");
  assert.deepEqual(body.stores.map((s) => s.distanceKm), [0, 47, 214, 393]);
});

test("GET /api/stock/:sku?radiusKm limits stores by distance", async () => {
  const response = await get("/api/stock/FH-101?radiusKm=50");
  const body = response?.body as { stores: { storeId: string }[] };
  assert.deepEqual(body.stores.map((s) => s.storeId), ["S01", "S02"]);
});

test("unknown SKUs and routes return 404 or null", async () => {
  assert.equal((await get("/api/stock/FH-999"))?.status, 404);
  assert.equal((await get("/api/products/FH-999"))?.status, 404);
  assert.equal(await get("/api/nothing"), null);
});
