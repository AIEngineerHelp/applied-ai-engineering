import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkBlocks, countTokens, MAX_TOKENS } from "../lib/ingest/chunk.ts";
import { parseCsvText, parseDocx, parseHtml, parseMarkdown, parsePdf } from "../lib/ingest/parse.ts";
import { renderDocx, renderPdf } from "../scripts/render.ts";

const POLICY = `---
title: Paid Time Off Policy (2026)
---
# Paid Time Off Policy (2026)

## 1. Purpose
This policy explains how employees earn and use paid time off (PTO).

## 2. Accrual

### 2.1 Accrual tiers
Full-time employees accrue PTO each pay period according to years of service.

| Years of service | Days per year | Maximum carryover |
| --- | --- | --- |
| Less than 5 years | 18 | 5 |
| 5 to 9 years | 22 | 8 |
| 10 years or more | 26 | 10 |

### 2.2 Part-time employees
Part-time employees accrue PTO in proportion to scheduled hours.

## 3. Requesting time off
- Submit requests in Workday at least 10 business days in advance.
- Managers respond within 3 business days.
`;

const meta = { title: "Paid Time Off Policy (2026)", access: ["employee"], policyNumber: "POL-HR-014", version: 2, effectiveDate: "2026-01-01" };

test("markdown keeps headings, tables and lists", () => {
  const p = parseMarkdown(POLICY);
  assert.equal(p.meta.title, "Paid Time Off Policy (2026)");
  const table = p.blocks.find((b) => b.kind === "table");
  assert.ok(table && table.kind === "table");
  assert.deepEqual(table.header, ["Years of service", "Days per year", "Maximum carryover"]);
  assert.deepEqual(table.rows[1], ["5 to 9 years", "22", "8"]);
  assert.ok(p.blocks.some((b) => b.kind === "list" && b.items.length === 2));
});

test("PDF parsing recovers headings from font size and table rows from column gaps", async () => {
  const pdf = await renderPdf(parseMarkdown(POLICY).blocks, meta);
  const p = await parsePdf(pdf);
  const headings = p.blocks.filter((b) => b.kind === "heading").map((b) => b.kind === "heading" && b.text);
  assert.ok(headings.includes("2.1 Accrual tiers"), `headings: ${headings.join(" / ")}`);
  const table = p.blocks.find((b) => b.kind === "table");
  assert.ok(table && table.kind === "table", "a table was recovered");
  assert.deepEqual(table.rows.find((r) => r[0] === "5 to 9 years"), ["5 to 9 years", "22", "8"]);
  // The running footer is not indexed.
  assert.ok(!p.blocks.some((b) => b.kind === "text" && /Page \d/.test(b.text)));
});

test("DOCX parsing keeps heading styles and tables", async () => {
  const docx = await renderDocx(parseMarkdown(POLICY).blocks, meta);
  const p = await parseDocx(docx);
  assert.ok(p.blocks.some((b) => b.kind === "heading" && b.text === "2.2 Part-time employees"));
  const table = p.blocks.find((b) => b.kind === "table");
  assert.ok(table && table.kind === "table" && table.rows.some((r) => r.join("|") === "10 years or more|26|10"));
});

test("HTML parsing reads tables and ignores navigation and scripts", () => {
  const p = parseHtml(`<html><head><title>Trail tent</title></head><body><nav>Home Shop</nav><h1>Ridgeline 2 tent</h1>
    <p>A <b>two-person</b> tent.</p><table><tr><th>Spec</th><th>Value</th></tr><tr><td>Weight</td><td>1.9 kg</td></tr></table><script>x()</script></body></html>`);
  assert.equal(p.meta.title, "Trail tent");
  assert.ok(!p.blocks.some((b) => b.kind === "text" && /Home Shop|x\(\)/.test(b.text)));
  assert.ok(p.blocks.some((b) => b.kind === "text" && b.text === "A two-person tent."));
  const t = p.blocks.find((b) => b.kind === "table");
  assert.ok(t && t.kind === "table" && t.rows[0][1] === "1.9 kg");
});

test("chunks never cross sections, tables stay whole with their header", () => {
  const chunks = chunkBlocks(parseMarkdown(POLICY).blocks, { title: meta.title, type: "policy" });
  const table = chunks.find((c) => c.kind === "table");
  assert.ok(table);
  assert.match(table.text, /\| Years of service \| Days per year/);
  assert.equal(table.section, "2. Accrual > 2.1 Accrual tiers");
  for (const c of chunks) assert.ok(c.tokens <= MAX_TOKENS);
  assert.ok(chunks.some((c) => c.section.startsWith("3. Requesting time off") && c.text.includes("Workday")));
});

test("long spreadsheets split into row groups that repeat the header", () => {
  const rows = Array.from({ length: 40 }, (_, i) => `City ${i},${100 + i},${60 + i}`).join("\n");
  const p = parseCsvText(`City,Lodging cap (USD),Meals per diem (USD)\n${rows}`, "Per diem rates");
  const chunks = chunkBlocks(p.blocks, { title: "Per diem rates", type: "spreadsheet" });
  assert.equal(chunks.length, 3);
  for (const c of chunks) assert.match(c.text, /^Per diem rates\nTable \(rows \d+–\d+ of 40\)\n\| City \| Lodging cap/);
});

test("FAQ entries stay one question per chunk", () => {
  const faq = parseMarkdown("# HR FAQ\n\n## How do I update my address?\nIn Workday.\n\n## When is payday?\nEvery other Friday.\n");
  const chunks = chunkBlocks(faq.blocks, { title: "HR FAQ", type: "faq" });
  assert.equal(chunks.length, 2);
  assert.ok(chunks.every((c) => c.kind === "faq"));
});

test("token estimate is in the right range", () => {
  assert.equal(countTokens("one two three"), 4);
});
