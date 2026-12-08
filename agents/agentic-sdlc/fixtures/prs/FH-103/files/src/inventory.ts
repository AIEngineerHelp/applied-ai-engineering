// Stock across stores. Deterministic so tests and agent runs are repeatable.
import { PRODUCTS } from "./catalog.ts";

export interface Store {
  id: string;
  name: string;
  city: string;
  distanceKm: number;
}

export const STORES: Store[] = [
  { id: "S01", name: "Fernhill Kendal", city: "Kendal", distanceKm: 0 },
  { id: "S02", name: "Fernhill Keswick", city: "Keswick", distanceKm: 47 },
  { id: "S03", name: "Fernhill Fort William", city: "Fort William", distanceKm: 393 },
  { id: "S04", name: "Fernhill Betws-y-Coed", city: "Betws-y-Coed", distanceKm: 214 },
];

export function stockFor(sku: string, radiusKm = Infinity): { storeId: string; storeName: string; quantity: number; distanceKm: number }[] {
  const index = PRODUCTS.findIndex((p) => p.sku === sku);
  if (index < 0) return [];
  return STORES.map((store, s) => ({
    storeId: store.id,
    storeName: store.name,
    // Every fifth product is out of stock everywhere, so the "order it in" path is exercised.
    quantity: index % 5 === 4 ? 0 : (index * 7 + s * 3) % 9,
    distanceKm: store.distanceKm,
  }))
    .filter((s) => s.distanceKm <= radiusKm)
    .sort((a, b) => a.distanceKm - b.distanceKm);
}
