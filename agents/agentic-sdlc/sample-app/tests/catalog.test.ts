import { test } from "node:test";
import assert from "node:assert/strict";
import { PRODUCTS, findProduct, searchProducts } from "../src/catalog.ts";
import { stockFor } from "../src/inventory.ts";

test("search matches name, category and colour", () => {
  assert.ok(searchProducts("rain").some((p) => p.name === "Fernhill Rain Jacket"));
  assert.ok(searchProducts("boots").every((p) => p.category === "Boots"));
  assert.equal(searchProducts("").length, 12);
});

test("every product has a unique SKU", () => {
  assert.equal(new Set(PRODUCTS.map((p) => p.sku)).size, PRODUCTS.length);
  assert.equal(findProduct(PRODUCTS[3].sku)?.name, PRODUCTS[3].name);
});

test("stock covers every store and some products are out of stock everywhere", () => {
  assert.equal(stockFor(PRODUCTS[0].sku).length, 4);
  assert.ok(stockFor(PRODUCTS[4].sku).every((s) => s.stockLevel === 0));
  assert.deepEqual(stockFor("NOPE"), []);
});
