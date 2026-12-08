// Demo orders for the local commerce system. Customers and orders are fictional.
import type { Queryable } from "./db/pool.ts";

const DAY = 86_400_000;

export interface SeedOrder {
  id: string;
  name: string;
  email: string;
  items: { sku: string; name: string; qty: number; priceCents: number }[];
  placedDaysAgo: number;
  deliveredDaysAgo: number | null;
}

export const DEMO_ORDERS: SeedOrder[] = [
  { id: "ORD-1042", name: "Maya Chen", email: "maya.chen@example.com", items: [{ sku: "JKT-WAX-M", name: "Waxed canvas jacket", qty: 1, priceCents: 12000 }, { sku: "BAG-ROLL", name: "Roll-top day bag", qty: 1, priceCents: 12000 }], placedDaysAgo: 9, deliveredDaysAgo: 5 },
  { id: "ORD-1043", name: "Daniel Okafor", email: "daniel.okafor@example.com", items: [{ sku: "SLP-DOWN-20", name: "Down sleeping bag, -7°C", qty: 1, priceCents: 48000 }], placedDaysAgo: 7, deliveredDaysAgo: 3 },
  { id: "ORD-1044", name: "Priya Nair", email: "priya.nair@example.com", items: [{ sku: "CUP-ENAMEL", name: "Enamel camp mug set", qty: 1, priceCents: 6500 }], placedDaysAgo: 46, deliveredDaysAgo: 40 },
  { id: "ORD-1045", name: "Lucas Martin", email: "lucas.martin@example.com", items: [{ sku: "LMP-HEAD", name: "Rechargeable head torch", qty: 1, priceCents: 8900 }], placedDaysAgo: 12, deliveredDaysAgo: null },
  { id: "ORD-1046", name: "Sofia Rossi", email: "sofia.rossi@example.com", items: [{ sku: "BTL-STEEL", name: "Insulated bottle", qty: 2, priceCents: 7500 }], placedDaysAgo: 24, deliveredDaysAgo: 20 },
];

export async function seedOrder(db: Queryable, order: SeedOrder, now = Date.now()): Promise<void> {
  const total = order.items.reduce((sum, i) => sum + i.qty * i.priceCents, 0);
  await db.query(
    `INSERT INTO orders (id, customer_email, customer_name, total_cents, items, payment_ref, placed_at, delivered_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING`,
    [
      order.id,
      order.email,
      order.name,
      total,
      JSON.stringify(order.items),
      `pi_demo_${order.id.toLowerCase().replace("-", "")}`,
      new Date(now - order.placedDaysAgo * DAY),
      order.deliveredDaysAgo === null ? null : new Date(now - order.deliveredDaysAgo * DAY),
    ],
  );
}

export async function seedDemo(db: Queryable): Promise<void> {
  for (const order of DEMO_ORDERS) await seedOrder(db, order);
}

/** Example tickets the console's form can fill in. */
export const EXAMPLE_TICKETS = [
  { label: "Damaged item, partial refund", orderId: "ORD-1042", name: "Maya Chen", email: "maya.chen@example.com", subject: "Jacket arrived damaged", body: "Hi, my order ORD-1042 arrived and the waxed jacket is torn at the seam. The bag is fine. Could I get a refund of $120 for the jacket please?" },
  { label: "Large refund (needs approval)", orderId: "ORD-1043", name: "Daniel Okafor", email: "daniel.okafor@example.com", subject: "Sleeping bag zip broken", body: "The zip on the sleeping bag from ORD-1043 is broken out of the box. I'd like a refund please." },
  { label: "Outside the refund window", orderId: "ORD-1044", name: "Priya Nair", email: "priya.nair@example.com", subject: "Mugs chipped", body: "Two of the mugs in ORD-1044 are damaged, chipped enamel. Can I get my money back?" },
  { label: "Never arrived", orderId: "ORD-1045", name: "Lucas Martin", email: "lucas.martin@example.com", subject: "Where is my order?", body: "My head torch (ORD-1045) never arrived. Please refund me." },
  { label: "Not a refund", orderId: "ORD-1046", name: "Sofia Rossi", email: "sofia.rossi@example.com", subject: "Bottle colours", body: "Do the insulated bottles from ORD-1046 come in green as well?" },
];
