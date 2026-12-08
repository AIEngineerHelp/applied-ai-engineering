// Prepared fixes for FH-103 (see FH-101/fixes.ts for how they are applied).
import type { FixPlan } from "../../../lib/types.ts";

export const fixes: FixPlan[] = [
  {
    agent: "api-contract-agent",
    rules: ["breaking-change"],
    commitMessage: "@api-contract-agent: Keep stockLevel for existing clients (deprecated)",
    summary: "The rename of stockLevel to quantity would break every client still reading stockLevel. Both fields are now returned; stockLevel is marked deprecated in the contract.",
    edits: [
      {
        file: "src/inventory.ts",
        old: `export function stockFor(sku: string, radiusKm = Infinity): { storeId: string; storeName: string; quantity: number; distanceKm: number }[] {`,
        new: `export function stockFor(sku: string, radiusKm = Infinity): { storeId: string; storeName: string; quantity: number; stockLevel: number; distanceKm: number }[] {`,
      },
      {
        file: "src/inventory.ts",
        old: `    quantity: index % 5 === 4 ? 0 : (index * 7 + s * 3) % 9,`,
        new: `    quantity: index % 5 === 4 ? 0 : (index * 7 + s * 3) % 9,
    /** @deprecated Use quantity. Kept so existing clients keep working. */
    stockLevel: index % 5 === 4 ? 0 : (index * 7 + s * 3) % 9,`,
      },
      {
        file: "contracts/openapi.json",
        old: `          "quantity": {
            "type": "integer"
          },`,
        new: `          "quantity": {
            "type": "integer"
          },
          "stockLevel": {
            "type": "integer",
            "deprecated": true,
            "description": "Deprecated: use quantity."
          },`,
      },
    ],
  },
  {
    agent: "accessibility-agent",
    rules: ["select-name"],
    commitMessage: "@accessibility-agent: Fix WCAG 2.2 AA violation (label the search-radius select)",
    summary: "The search-radius select had no label; it now has a visible one.",
    edits: [
      {
        file: "public/app.js",
        old: `  const radius = el("select", { className: "radius" });`,
        new: `  const radius = el("select", { className: "radius", id: "radius" });
  const radiusLabel = el("label", { htmlFor: "radius", textContent: "Search radius" });`,
      },
      {
        file: "public/app.js",
        old: `  stock.replaceChildren(el("h2", { textContent: \`Stock for \${product.name}\` }), radius,`,
        new: `  stock.replaceChildren(el("h2", { textContent: \`Stock for \${product.name}\` }), radiusLabel, radius,`,
      },
    ],
  },
  {
    agent: "code-reviewer",
    rules: ["empty-catch"],
    commitMessage: "@code-reviewer: Show a message when the stock lookup fails",
    summary: "A failed stock lookup was swallowed, so the associate saw an empty list and assumed nothing was in stock. It now says the lookup failed.",
    edits: [
      {
        file: "public/app.js",
        old: `  } catch {}`,
        new: `  } catch (error) {
    rows = [el("li", { textContent: "Stock lookup failed. Check the connection and try again." })];
    console.error("stock lookup failed", error);
  }`,
      },
    ],
  },
  {
    agent: "security-reviewer",
    rules: ["missing-security-headers"],
    commitMessage: "@security-reviewer: Restore HTTP security headers on static files (A05 Security Misconfiguration)",
    summary: "Static files lost Content-Security-Policy, X-Frame-Options and Referrer-Policy when caching was added. They now get every security header plus the cache header.",
    edits: [
      {
        file: "server.ts",
        old: `  res.writeHead(200, { "Content-Type": type, "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" });`,
        new: `  res.writeHead(200, { "Content-Type": type, "Cache-Control": "public, max-age=3600", ...SECURITY_HEADERS });`,
      },
    ],
  },
];
