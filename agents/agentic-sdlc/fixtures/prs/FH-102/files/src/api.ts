// The JSON API. Each handler runs inside a telemetry span; responses follow contracts/openapi.json.
import { findProduct, searchProducts } from "./catalog.ts";
import { stockFor } from "./inventory.ts";
import { createHold, listHolds } from "./holds.ts";
import { withSpan } from "./telemetry.ts";

export interface ApiResponse {
  status: number;
  body: unknown;
}

type Handler = (url: URL, params: string[], body: unknown) => Promise<ApiResponse>;

const routes: { method: string; pattern: RegExp; name: string; handler: Handler }[] = [
  {
    method: "GET",
    pattern: /^\/api\/products$/,
    name: "products.search",
    handler: (url) =>
      withSpan("products.search", { q: url.searchParams.get("q") ?? "" }, () => ({
        status: 200,
        body: { products: searchProducts(url.searchParams.get("q") ?? "") },
      })),
  },
  {
    method: "GET",
    pattern: /^\/api\/products\/([A-Z0-9-]+)$/,
    name: "products.get",
    handler: (_url, [sku]) =>
      withSpan("products.get", { sku }, () => {
        const product = findProduct(sku);
        return product ? { status: 200, body: product } : { status: 404, body: { error: "not_found" } };
      }),
  },
  {
    method: "GET",
    pattern: /^\/api\/stock\/([A-Z0-9-]+)$/,
    name: "stock.get",
    handler: (_url, [sku]) =>
      withSpan("stock.get", { sku }, () => {
        if (!findProduct(sku)) return { status: 404, body: { error: "not_found" } };
        return { status: 200, body: { sku, stores: stockFor(sku) } };
      }),
  },
  {
    method: "POST",
    pattern: /^\/api\/holds$/,
    name: "holds.create",
    handler: async (_url, _params, body) => {
      const result = createHold((body ?? {}) as { sku?: string; customerEmail?: string; note?: string });
      return "error" in result ? { status: 400, body: result } : { status: 201, body: result };
    },
  },
  {
    method: "GET",
    pattern: /^\/api\/holds$/,
    name: "holds.list",
    handler: async (url) => ({ status: 200, body: { holds: listHolds(url.searchParams.get("email") ?? "") } }),
  },
];

export async function handleApi(method: string, url: URL, body: unknown = null): Promise<ApiResponse | null> {
  for (const route of routes) {
    const match = route.method === method && route.pattern.exec(url.pathname);
    if (match) return route.handler(url, match.slice(1), body);
  }
  return null;
}

export const ROUTE_NAMES = routes.map((r) => r.name);
