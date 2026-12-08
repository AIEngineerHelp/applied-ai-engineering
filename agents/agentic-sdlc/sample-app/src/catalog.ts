// The product catalog. A real deployment reads it from the product service; here it is generated.
export interface Product {
  sku: string;
  name: string;
  category: string;
  price: number;
  colour: string;
  image: string;
}

const CATEGORIES = ["Jackets", "Boots", "Packs", "Tents", "Fleece", "Base layers"];
const NAMES: Record<string, string[]> = {
  Jackets: ["Ridgeline Shell", "Cairn Down Parka", "Fernhill Rain Jacket", "Bothy Insulated Jacket"],
  Boots: ["Scree Hiking Boot", "Tarn Trail Shoe", "Moorland Winter Boot", "Gully Approach Shoe"],
  Packs: ["Ridge 28 Daypack", "Traverse 45 Pack", "Summit 60 Pack", "Bothy Hip Pack"],
  Tents: ["Hollow 2 Tent", "Corrie 3 Tent", "Crag Bivy"],
  Fleece: ["Heather Fleece", "Cairn Grid Fleece", "Bracken Half Zip"],
  "Base layers": ["Merino 150 Crew", "Merino 200 Zip", "Alpine Leggings"],
};
const COLOURS = ["Moss", "Slate", "Rust", "Ink"];

export const PRODUCTS: Product[] = CATEGORIES.flatMap((category, c) =>
  NAMES[category].map((name, i) => ({
    sku: `FH-${c + 1}${String(i + 1).padStart(2, "0")}`,
    name,
    category,
    price: 40 + ((c * 37 + i * 23) % 260),
    colour: COLOURS[(c + i) % COLOURS.length],
    image: `/img/${category.toLowerCase().replace(/\s+/g, "-")}.svg`,
  })),
);

export function findProduct(sku: string): Product | undefined {
  return PRODUCTS.find((p) => p.sku === sku);
}

export function searchProducts(query: string, limit = 12): Product[] {
  const q = query.trim().toLowerCase();
  if (!q) return PRODUCTS.slice(0, limit);
  return PRODUCTS.filter((p) => `${p.name} ${p.category} ${p.colour}`.toLowerCase().includes(q)).slice(0, limit);
}
