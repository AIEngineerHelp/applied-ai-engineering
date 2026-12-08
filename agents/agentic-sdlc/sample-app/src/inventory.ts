// Stock across stores. Deterministic so tests and agent runs are repeatable.
import { PRODUCTS } from "./catalog.ts";

export interface Store {
  id: string;
  name: string;
  city: string;
}

export const STORES: Store[] = [
  { id: "S01", name: "Fernhill Kendal", city: "Kendal" },
  { id: "S02", name: "Fernhill Keswick", city: "Keswick" },
  { id: "S03", name: "Fernhill Fort William", city: "Fort William" },
  { id: "S04", name: "Fernhill Betws-y-Coed", city: "Betws-y-Coed" },
];

export function stockFor(sku: string): { storeId: string; storeName: string; stockLevel: number }[] {
  const index = PRODUCTS.findIndex((p) => p.sku === sku);
  if (index < 0) return [];
  return STORES.map((store, s) => ({
    storeId: store.id,
    storeName: store.name,
    // Every fifth product is out of stock everywhere, so the "order it in" path is exercised.
    stockLevel: index % 5 === 4 ? 0 : (index * 7 + s * 3) % 9,
  }));
}
