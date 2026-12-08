// Quick view: everything an associate needs about one product without leaving the results.
import { PRODUCTS, findProduct, type Product } from "./catalog.ts";
import { stockFor } from "./inventory.ts";

export interface QuickView {
  product: Product;
  totalStock: number;
  availability: "in_stock" | "order_in";
  similar: Product[];
  orderInDays?: number;
}

export function quickView(sku: string): QuickView | undefined {
  const product = findProduct(sku);
  if (!product) return undefined;
  const totalStock = stockFor(sku).reduce((sum, store) => sum + store.stockLevel, 0);
  const similar = PRODUCTS.filter((p) => p.category === product.category && p.sku !== sku).slice(0, 3);
  if (totalStock === 0) {
    // Nothing in any store: offer to order it in from the distribution centre.
    const orderInDays = product.category === "Tents" ? 7 : 4;
    return { product, totalStock, availability: "order_in", similar, orderInDays };
  }
  return { product, totalStock, availability: "in_stock", similar };
}
