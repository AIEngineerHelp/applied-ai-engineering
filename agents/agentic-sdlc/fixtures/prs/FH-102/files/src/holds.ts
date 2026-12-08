// Holds: an associate puts a product aside for a customer, with a note for the store team.
import { findProduct } from "./catalog.ts";
import { tierFor } from "./loyalty.ts";

export interface Hold {
  id: number;
  sku: string;
  customerEmail: string;
  note: string;
  holdDays: number;
  createdAt: string;
}

const holds: Hold[] = [];

export function createHold(input: { sku?: string; customerEmail?: string; note?: string }): Hold | { error: string } {
  if (!input.sku || !findProduct(input.sku)) return { error: "unknown_sku" };
  if (!input.customerEmail || !input.customerEmail.includes("@")) return { error: "invalid_email" };
  const hold: Hold = {
    id: holds.length + 1,
    sku: input.sku,
    customerEmail: input.customerEmail.toLowerCase(),
    note: (input.note ?? "").slice(0, 500),
    holdDays: tierFor(input.customerEmail) === "member" ? 7 : 3,
    createdAt: new Date().toISOString(),
  };
  holds.push(hold);
  return hold;
}

export function listHolds(customerEmail: string): Hold[] {
  const email = customerEmail.toLowerCase();
  return holds.filter((h) => h.customerEmail === email).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
