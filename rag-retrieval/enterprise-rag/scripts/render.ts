// Renders a Markdown source into the PDF or DOCX file a company would actually
// store, so the ingestion pipeline parses real binary formats rather than Markdown
// pretending to be them. PDFs get a letterhead, running footer and positioned
// tables (no structure tags), which is what makes PDF parsing hard in practice.

import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType, AlignmentType, Footer, PageNumber, LevelFormat } from "docx";
import PDFDocument from "pdfkit";
import type { Block } from "../lib/ingest/parse";

export interface RenderMeta {
  title: string;
  policyNumber?: string;
  effectiveDate?: string;
  version?: number | string;
  access: string[];
  department?: string;
}

const classification = (access: string[]) =>
  access.includes("public") ? "Public" : access.includes("employee") ? "Internal" : `Confidential — ${access.map((a) => a[0].toUpperCase() + a.slice(1)).join(", ")} only`;

const metaLine = (m: RenderMeta) =>
  [m.policyNumber, m.version ? `Version ${m.version}` : "", m.effectiveDate ? `Effective ${m.effectiveDate}` : "", m.department, classification(m.access)].filter(Boolean).join("  ·  ");

export function renderPdf(blocks: Block[], m: RenderMeta): Promise<Buffer> {
  const doc = new PDFDocument({ size: "LETTER", margins: { top: 64, bottom: 64, left: 64, right: 64 }, bufferPages: true, info: { Title: m.title, Author: "Fernhill Outfitters, Inc." } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));
  const width = doc.page.width - 128;
  const BODY = 10.5;

  doc.font("Helvetica-Bold").fontSize(9).fillColor("#2f5d50").text("FERNHILL OUTFITTERS, INC.", { characterSpacing: 1.5 });
  doc.moveDown(0.6);
  doc.font("Helvetica-Bold").fontSize(20).fillColor("#111").text(m.title);
  doc.moveDown(0.3);
  doc.font("Helvetica").fontSize(8.5).fillColor("#555").text(metaLine(m));
  doc.moveDown(1.2);

  const skipTitle = (b: Block) => b.kind === "heading" && b.level === 1 && b.text.toLowerCase() === m.title.toLowerCase();
  for (const b of blocks) {
    if (skipTitle(b)) continue;
    if (b.kind === "heading") {
      const size = b.level <= 1 ? 20 : b.level === 2 ? 15 : 13;
      if (doc.y > doc.page.height - 140) doc.addPage();
      doc.moveDown(0.6).font("Helvetica-Bold").fontSize(size).fillColor("#111").text(b.text, { width });
      doc.moveDown(0.25);
    } else if (b.kind === "text") {
      doc.font("Helvetica").fontSize(BODY).fillColor("#222").text(b.text, { width, lineGap: 2 });
      doc.moveDown(0.5);
    } else if (b.kind === "list") {
      for (const item of b.items) doc.font("Helvetica").fontSize(BODY).fillColor("#222").text(`•  ${item}`, { width, indent: 0, lineGap: 2 });
      doc.moveDown(0.5);
    } else if (b.kind === "table") {
      drawTable(doc, b.header, b.rows, width);
      doc.moveDown(0.8);
    }
  }
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.font("Helvetica").fontSize(8).fillColor("#777").text(`Fernhill Outfitters — ${m.title} | Page ${i + 1}`, 64, doc.page.height - 44, { width, align: "center", lineBreak: false });
  }
  doc.end();
  return done;
}

function drawTable(doc: PDFKit.PDFDocument, header: string[], rows: string[][], width: number) {
  const cols = header.length;
  const all = [header, ...rows];
  const GAP = 22;
  let size = 9.5;
  const measure = (s: number) => {
    doc.fontSize(s);
    return Array.from({ length: cols }, (_, c) => Math.max(...all.map((r) => doc.font(r === header ? "Helvetica-Bold" : "Helvetica").widthOfString(r[c] ?? ""))));
  };
  let widths = measure(size);
  while (widths.reduce((a, b) => a + b, 0) + GAP * (cols - 1) > width && size > 7) widths = measure((size -= 0.5));
  // If the table is still too wide, cap the widest columns; their text wraps inside the cell.
  const total = () => widths.reduce((a, b) => a + b, 0) + GAP * (cols - 1);
  while (total() > width) {
    const i = widths.indexOf(Math.max(...widths));
    widths[i] -= Math.min(widths[i] - 60, total() - width);
    if (widths[i] <= 60) break;
  }
  const x0 = doc.page.margins.left;
  const drawRow = (cells: string[], bold: boolean) => {
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size).fillColor("#222");
    const heights = cells.map((c, i) => doc.heightOfString(c ?? "", { width: widths[i] }));
    const h = Math.max(...heights, size);
    if (doc.y + h > doc.page.height - 72) doc.addPage();
    const y = doc.y;
    let x = x0;
    cells.forEach((c, i) => {
      doc.text(c ?? "", x, y, { width: widths[i], lineBreak: true });
      x += widths[i] + GAP;
    });
    doc.x = x0;
    doc.y = y + h + 4;
  };
  drawRow(header, true);
  doc.moveTo(x0, doc.y - 2).lineTo(x0 + Math.min(width, total()), doc.y - 2).lineWidth(0.5).strokeColor("#999").stroke();
  doc.y += 2;
  for (const r of rows) drawRow(Array.from({ length: cols }, (_, i) => r[i] ?? ""), false);
  doc.x = x0;
}

export async function renderDocx(blocks: Block[], m: RenderMeta): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [
    new Paragraph({ children: [new TextRun({ text: "FERNHILL OUTFITTERS, INC.", bold: true, size: 18, color: "2F5D50" })] }),
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: m.title })] }),
    new Paragraph({ children: [new TextRun({ text: metaLine(m), size: 17, color: "555555" })] }),
  ];
  const levels = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];
  for (const b of blocks) {
    if (b.kind === "heading") {
      if (b.level === 1 && b.text.toLowerCase() === m.title.toLowerCase()) continue;
      children.push(new Paragraph({ heading: levels[Math.min(b.level, 4)], children: [new TextRun(b.text)] }));
    } else if (b.kind === "text") children.push(new Paragraph({ children: [new TextRun(b.text)], spacing: { after: 120 } }));
    else if (b.kind === "list") for (const it of b.items) children.push(new Paragraph({ numbering: { reference: "bullets", level: 0 }, children: [new TextRun(it)] }));
    else if (b.kind === "table") {
      const row = (cells: string[], bold: boolean) =>
        new TableRow({ tableHeader: bold, children: cells.map((c) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: c, bold })] })] })) });
      children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [row(b.header, true), ...b.rows.map((r) => row(b.header.map((_, i) => r[i] ?? ""), false))] }));
      children.push(new Paragraph({ text: "" }));
    }
  }
  const doc = new Document({
    creator: "Fernhill Outfitters, Inc.",
    title: m.title,
    numbering: { config: [{ reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT }] }] },
    sections: [
      {
        footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [`${m.title} — page `, PageNumber.CURRENT], size: 16, color: "777777" })] })] }) },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
}
