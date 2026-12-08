// Prepared fixes for FH-101, applied by the offline stand-in agents. Each is a search/replace
// edit on the files Copilot wrote, so fixes compose (sequential, comment-then-fix) and collide
// (parallel branches) exactly like real edits.
import type { FixPlan } from "../../../lib/types.ts";

export const fixes: FixPlan[] = [
  {
    agent: "test-author",
    rules: ["uncovered-lines"],
    commitMessage: "@test-author: Cover the order-in branch of quick view",
    summary: "Added a test for out-of-stock products (order in after 4 days, 7 for tents).",
    edits: [
      {
        file: "tests/quickview.test.ts",
        old: `test("quick view of an unknown SKU is undefined", () => {`,
        new: `test("out-of-stock products can be ordered in, and tents take longer", () => {
  const boots = quickView("FH-201");
  assert.equal(boots?.availability, "order_in");
  assert.equal(boots?.totalStock, 0);
  assert.equal(boots?.orderInDays, 4);
  assert.equal(quickView("FH-403")?.orderInDays, 7);
});

test("quick view of an unknown SKU is undefined", () => {`,
      },
    ],
  },
  {
    agent: "accessibility-agent",
    rules: ["image-alt", "button-name", "dialog-focus"],
    commitMessage: "@accessibility-agent: Fix WCAG 2.2 AA violations (dialog structure and focus, close button name, image alt text)",
    summary: "Named the close button, gave the product image alt text, made the quick view a real modal dialog: focus moves in, Tab stays inside, Escape and a backdrop click close it, focus returns to the button.",
    edits: [
      {
        file: "public/quickview.js",
        old: `  close.insertAdjacentHTML("beforeend", CLOSE_ICON);`,
        new: `  close.insertAdjacentHTML("beforeend", CLOSE_ICON);
  close.setAttribute("aria-label", "Close quick view");`,
      },
      {
        file: "public/quickview.js",
        old: `      el("img", { src: product.image, className: "qv-image" }),`,
        new: `      el("img", { src: product.image, alt: product.name, className: "qv-image" }),`,
      },
      {
        file: "public/quickview.js",
        old: `  close.addEventListener("click", () => dialog.remove());
  return dialog;
}`,
        new: `  const panel = dialog.querySelector(".qv-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "qv-title");
  close.addEventListener("click", () => closeDialog(dialog));
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closeDialog(dialog);
  });
  return dialog;
}

// Keyboard support: focus moves into the dialog, Tab stays inside, Escape closes it,
// and focus returns to the button that opened it.
let returnFocusTo = null;

function onDialogKey(event) {
  const dialog = document.querySelector(".qv-backdrop");
  if (!dialog) return;
  if (event.key === "Escape") closeDialog(dialog);
  if (event.key !== "Tab") return;
  const items = [...dialog.querySelectorAll("button, a[href], input, select, textarea")];
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function showDialog(dialog) {
  returnFocusTo = document.activeElement;
  document.addEventListener("keydown", onDialogKey);
  dialog.querySelector(".qv-close").focus();
}

function closeDialog(dialog) {
  dialog.remove();
  document.removeEventListener("keydown", onDialogKey);
  returnFocusTo?.focus();
}`,
      },
      {
        file: "public/quickview.js",
        old: `  document.body.append(dialog);`,
        new: `  document.body.append(dialog);
  showDialog(dialog);`,
      },
    ],
  },
  {
    agent: "performance-agent",
    rules: ["lcp", "inp", "cls"],
    commitMessage: "@performance-agent: Unblock first paint, paint quick view before ranking, reserve banner space",
    summary: "Deferred the recently-viewed tag and split its work into 40 ms slices after first paint; the quick view dialog now paints before similar products are ranked; the sale banner's space is reserved, and the dialog image has an intrinsic size so it does not jump when it loads.",
    edits: [
      {
        file: "public/index.html",
        old: `    <script src="/vendor/recently-viewed.js"></script>`,
        new: `    <script src="/vendor/recently-viewed.js" defer></script>`,
      },
      {
        file: "public/vendor/recently-viewed.js",
        old: `(function () {
  const start = performance.now();
  let checksum = 0;
  while (performance.now() - start < 2800) checksum = (checksum + Math.random()) % 1000;
  window.__recentlyViewed = { items: [], checksum };
})();`,
        new: `// @performance-agent: the same work, started after the first paint and split into 40 ms
// slices, so the browser can paint and answer taps in between.
(function () {
  let checksum = 0;
  let spent = 0;
  function slice() {
    const start = performance.now();
    while (performance.now() - start < 40) checksum = (checksum + Math.random()) % 1000;
    spent += 40;
    if (spent < 2800) setTimeout(slice, 0);
    else window.__recentlyViewed = { items: [], checksum };
  }
  requestAnimationFrame(() => setTimeout(slice, 0));
})();`,
      },
      {
        file: "public/quickview.js",
        old: `  rankSimilar(product);
  const dialog = buildModal(product);`,
        new: `  const dialog = buildModal(product);
  // Paint the dialog first; rank similar products in a later task.
  requestAnimationFrame(() => setTimeout(() => rankSimilar(product), 0));`,
      },
      {
        file: "public/index.html",
        old: `      <div id="promo"></div>`,
        new: `      <div id="promo" class="promo"></div>`,
      },
      {
        file: "public/styles.css",
        old: `.promo-image { display: block; width: 100%; height: auto; border-radius: 12px; margin-bottom: 16px; }`,
        new: `.promo { aspect-ratio: 3 / 1; margin-bottom: 16px; }
.promo-image { display: block; width: 100%; height: auto; border-radius: 12px; }`,
      },
      {
        file: "public/quickview.js",
        old: `className: "qv-image" }),`,
        new: `className: "qv-image", width: 640, height: 480 }),`,
      },
      {
        file: "public/quickview.js",
        old: `className: "promo-image" }));`,
        new: `className: "promo-image", width: 960, height: 320 }));`,
      },
    ],
  },
];
