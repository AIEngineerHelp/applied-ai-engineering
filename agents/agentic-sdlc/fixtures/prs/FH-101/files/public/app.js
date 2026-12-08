// Fernhill Associate front end: search, results and stock lookup. No framework, no innerHTML with data.
import { openQuickView } from "./quickview.js";

const results = document.getElementById("results");
const stock = document.getElementById("stock");

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children) node.append(child);
  return node;
}

function renderCard(product) {
  const image = el("img", { src: product.image, alt: product.name, width: 160, height: 120 });
  const check = el("button", { type: "button", className: "secondary", textContent: "Check stock" });
  check.addEventListener("click", () => showStock(product));
  const quick = el("button", { type: "button", className: "secondary", textContent: "Quick view" });
  quick.addEventListener("click", () => openQuickView(product));
  return el(
    "li",
    { className: "card" },
    image,
    el("h3", { textContent: product.name }),
    el("p", { className: "meta", textContent: `${product.category} · ${product.colour} · £${product.price}` }),
    el("div", { className: "actions" }, check, quick),
  );
}

async function search(query) {
  const response = await fetch(`/api/products?q=${encodeURIComponent(query)}`);
  const { products } = await response.json();
  results.replaceChildren(...products.map(renderCard));
}

async function showStock(product) {
  const response = await fetch(`/api/stock/${product.sku}`);
  const data = await response.json();
  const rows = data.stores.map((s) => el("li", { textContent: `${s.storeName}: ${s.stockLevel} in stock` }));
  stock.replaceChildren(el("h2", { textContent: `Stock for ${product.name}` }), el("ul", { className: "stock" }, ...rows));
}

document.getElementById("search").addEventListener("submit", (event) => {
  event.preventDefault();
  search(document.getElementById("q").value);
});

search("");
