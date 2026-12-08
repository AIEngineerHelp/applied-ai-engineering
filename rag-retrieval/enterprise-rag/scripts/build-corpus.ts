// Builds corpus/files/ from corpus/source/: Markdown sources marked `format: pdf` or
// `format: docx` are rendered into those formats; Markdown, HTML and CSV files are
// copied as they are. The files in corpus/files/ are what the ingestion pipeline
// parses and what the app lets readers download. Rendering is deterministic, so
// rebuilding without source changes leaves the indexed content hashes unchanged
// (the PDF writer's creation date is pinned for this reason).
//
// Usage: npm run corpus:build

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseMarkdown } from "../lib/ingest/parse.ts";
import type { DocEntry } from "../lib/ingest/pipeline.ts";
import { renderDocx, renderPdf } from "./render.ts";

const root = join(process.cwd(), "corpus");
const out = join(root, "files");
mkdirSync(out, { recursive: true });

const lists: [string, DocEntry[]][] = [[root, JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"))]];
const updates = join(root, "updates", "updates.json");
if (existsSync(updates)) lists.push([root, JSON.parse(readFileSync(updates, "utf8"))]);

let n = 0;
for (const [base, entries] of lists) {
  for (const e of entries) {
    const src = join(base, e.file);
    const dest = join(out, `${e.id}.${e.format}`);
    mkdirSync(dirname(dest), { recursive: true });
    const isMd = src.endsWith(".md");
    if (isMd && (e.format === "pdf" || e.format === "docx")) {
      const { blocks } = parseMarkdown(readFileSync(src, "utf8"));
      const meta = { title: e.title, policyNumber: e.policyNumber, effectiveDate: e.effectiveDate, version: e.version, access: e.access, department: e.department };
      const buf = e.format === "pdf" ? await renderPdf(blocks, meta) : await renderDocx(blocks, meta);
      writeFileSync(dest, e.format === "pdf" ? pinPdfDates(buf) : buf);
    } else {
      copyFileSync(src, dest);
    }
    n++;
  }
}
console.log(`Built ${n} files in corpus/files/`);

/** PDFKit writes the current time into the file; pin it so unchanged sources give identical bytes. */
function pinPdfDates(buf: Buffer): Buffer {
  return Buffer.from(buf.toString("latin1").replace(/\/CreationDate \(D:[^)]*\)/g, "/CreationDate (D:20260101000000Z)"), "latin1");
}
