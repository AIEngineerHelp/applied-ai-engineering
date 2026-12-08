// Quick view: product details, availability and similar products in a modal.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children) node.append(child);
  return node;
}

const CLOSE_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2"/></svg>';

// Personalised ranking of similar products: scores every pairing on the main thread.
function rankSimilar(product) {
  const start = performance.now();
  let score = 0;
  while (performance.now() - start < 350) score += product.price % 7;
  return score;
}

function buildModal(product) {
  const close = el("button", { type: "button", className: "qv-close" });
  close.insertAdjacentHTML("beforeend", CLOSE_ICON);
  const dialog = el(
    "div",
    { className: "qv-backdrop" },
    el(
      "div",
      { className: "qv-panel" },
      close,
      el("img", { src: product.image, className: "qv-image" }),
      el("h2", { id: "qv-title", textContent: product.name }),
      el("p", { className: "meta", textContent: `${product.category} · ${product.colour} · £${product.price}` }),
      el("p", { className: "qv-availability", textContent: "Checking stock…" }),
      el("ul", { className: "qv-similar" }),
    ),
  );
  close.addEventListener("click", () => dialog.remove());
  return dialog;
}

async function loadAvailability(product, dialog) {
  const response = await fetch(`/api/quickview/${product.sku}`);
  const view = await response.json();
  const line = view.availability === "in_stock" ? `${view.totalStock} in stock across stores` : `Order in: ${view.orderInDays} days`;
  dialog.querySelector(".qv-availability").textContent = line;
  dialog.querySelector(".qv-similar").replaceChildren(...view.similar.map((p) => el("li", { textContent: p.name })));
}

export function openQuickView(product) {
  rankSimilar(product);
  const dialog = buildModal(product);
  document.body.append(dialog);
  loadAvailability(product, dialog);
}

// Seasonal promotion banner, inserted once the page has loaded.
window.addEventListener("load", () => {
  setTimeout(() => {
    const promo = document.getElementById("promo");
    promo.append(el("img", { src: "/img/promo.svg", alt: "Winter sale: 20% off insulated jackets", className: "promo-image" }));
  }, 600);
});
