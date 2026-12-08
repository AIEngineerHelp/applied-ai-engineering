// Prepared fixes for FH-102 (see FH-101/fixes.ts for how they are applied).
import type { FixPlan } from "../../../lib/types.ts";

export const fixes: FixPlan[] = [
  {
    agent: "database-agent",
    rules: ["missing-index"],
    commitMessage: "@database-agent: Add index for holds_for_customer",
    summary: "holds_for_customer scanned the whole holds table and sorted it; a composite index on (customer_email, created_at) serves both the filter and the sort.",
    edits: [
      {
        file: "src/db/schema.sql",
        old: `  created_at TEXT NOT NULL
);`,
        new: `  created_at TEXT NOT NULL
);
CREATE INDEX idx_holds_customer_created ON holds (customer_email, created_at);`,
      },
    ],
  },
  {
    agent: "security-reviewer",
    rules: ["hardcoded-secret", "xss-sink"],
    commitMessage: "@security-reviewer: Read the loyalty key from a secret and render hold notes as text (A07, A03)",
    summary: "Critical: the loyalty API key now comes from the LOYALTY_API_KEY secret. High: hold notes are rendered with textContent, so a note can never become markup. A human must rotate the old key: it is still in this branch's history.",
    edits: [
      {
        file: "src/loyalty.ts",
        old: `const LOYALTY_API_KEY = "fhl_live_7c2e91b04d5a83f6e1c09b27d4a85e3f";`,
        new: `const LOYALTY_API_KEY = process.env.LOYALTY_API_KEY ?? "";`,
      },
      {
        file: "infra/service.yaml",
        old: `  - name: LOYALTY_API_URL
    value: https://loyalty.fernhill.example/v1`,
        new: `  - name: LOYALTY_API_URL
    value: https://loyalty.fernhill.example/v1
  - name: LOYALTY_API_KEY
    secretRef: loyalty-api-key`,
      },
      {
        file: "public/holds.js",
        old: `function renderHolds(holds) {
  list.innerHTML = holds
    .map((hold) => \`<li><strong>\${hold.sku}</strong> held for \${hold.holdDays} days<p class="note">\${hold.note}</p></li>\`)
    .join("");
}`,
        new: `// Build nodes and set textContent, so a note can never become markup (OWASP A03:2021).
function renderHolds(holds) {
  list.replaceChildren(
    ...holds.map((hold) => {
      const item = document.createElement("li");
      const sku = document.createElement("strong");
      sku.textContent = hold.sku;
      const note = document.createElement("p");
      note.className = "note";
      note.textContent = hold.note;
      item.append(sku, \` held for \${hold.holdDays} days\`, note);
      return item;
    }),
  );
}`,
      },
    ],
  },
  {
    agent: "observability-agent",
    rules: ["missing-span"],
    commitMessage: "@observability-agent: Add spans to holds.create and holds.list",
    summary: "Both holds routes now run inside a span. The customer's email is deliberately not a span attribute (personal data).",
    edits: [
      {
        file: "src/api.ts",
        old: `    handler: async (_url, _params, body) => {
      const result = createHold((body ?? {}) as { sku?: string; customerEmail?: string; note?: string });
      return "error" in result ? { status: 400, body: result } : { status: 201, body: result };
    },`,
        new: `    handler: (_url, _params, body) =>
      withSpan("holds.create", {}, () => {
        const result = createHold((body ?? {}) as { sku?: string; customerEmail?: string; note?: string });
        return "error" in result ? { status: 400, body: result } : { status: 201, body: result };
      }),`,
      },
      {
        file: "src/api.ts",
        old: `    handler: async (url) => ({ status: 200, body: { holds: listHolds(url.searchParams.get("email") ?? "") } }),`,
        new: `    handler: (url) => withSpan("holds.list", {}, () => ({ status: 200, body: { holds: listHolds(url.searchParams.get("email") ?? "") } })),`,
      },
    ],
  },
];
