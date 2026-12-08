// Parsing turns five file formats into one shape: a list of blocks (headings,
// paragraphs, lists, tables), each with the page it came from where the format has
// pages. Everything downstream (chunking, embedding, search) only sees blocks.
//
// The formats lose different things, and recovering them is most of the work:
// - Markdown and HTML keep their headings and tables, so they parse cleanly.
// - DOCX keeps headings as styles; mammoth converts it to HTML, then the HTML path runs.
// - PDF keeps neither: it is positioned text. Headings are recovered from font size,
//   and table rows from wide horizontal gaps between pieces of text on one line.
// - CSV is all table: a header row and data rows.

import { parse as parseCsv } from "csv-parse/sync";
import { marked, type Token, type Tokens } from "marked";
import { parse as parseHtmlDoc, type HTMLElement, type Node as HtmlNode } from "node-html-parser";
import YAML from "yaml";

export type Block =
  | { kind: "heading"; level: number; text: string; page?: number }
  | { kind: "text"; text: string; page?: number }
  | { kind: "list"; items: string[]; page?: number }
  | { kind: "table"; header: string[]; rows: string[][]; caption?: string; page?: number };

export interface Parsed {
  blocks: Block[];
  pages?: number;
  /** Front matter or meta tags, when the file carries its own metadata. */
  meta: Record<string, unknown>;
}

const clean = (s: string) => s.replace(/ /g, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, " ").trim();

// ---------- Markdown ----------

export function parseMarkdown(source: string): Parsed {
  let meta: Record<string, unknown> = {};
  let body = source;
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(source);
  if (fm) {
    meta = (YAML.parse(fm[1]) as Record<string, unknown>) ?? {};
    body = source.slice(fm[0].length);
  }
  const blocks: Block[] = [];
  const inline = (t: string) => clean(t.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\*([^*]+)\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1"));
  const walk = (tokens: Token[]) => {
    for (const t of tokens) {
      if (t.type === "heading") blocks.push({ kind: "heading", level: (t as Tokens.Heading).depth, text: inline((t as Tokens.Heading).text) });
      else if (t.type === "paragraph") blocks.push({ kind: "text", text: inline((t as Tokens.Paragraph).text) });
      else if (t.type === "list") blocks.push({ kind: "list", items: (t as Tokens.List).items.map((i) => inline(i.text)) });
      else if (t.type === "table") {
        const tb = t as Tokens.Table;
        blocks.push({ kind: "table", header: tb.header.map((h) => inline(h.text)), rows: tb.rows.map((r) => r.map((c) => inline(c.text))) });
      } else if (t.type === "blockquote") walk((t as Tokens.Blockquote).tokens);
      else if (t.type === "code") blocks.push({ kind: "text", text: (t as Tokens.Code).text });
    }
  };
  walk(marked.lexer(body));
  return { blocks: mergeText(blocks), meta };
}

// ---------- HTML (and DOCX through mammoth) ----------

const BLOCK_TAGS = new Set(["p", "li", "td", "th", "dt", "dd", "blockquote", "figcaption", "caption", "address"]);

export function parseHtml(source: string): Parsed {
  const root = parseHtmlDoc(source, { comment: false });
  const meta: Record<string, unknown> = {};
  for (const m of root.querySelectorAll("meta")) {
    const name = m.getAttribute("name");
    if (name?.startsWith("fernhill:")) meta[name.slice(9)] = m.getAttribute("content");
  }
  const title = root.querySelector("title")?.text;
  if (title) meta.title ??= clean(title);
  const blocks: Block[] = [];
  const body = root.querySelector("body") ?? root;
  const visit = (node: HtmlNode) => {
    if (node.nodeType !== 1) {
      const text = clean(node.text);
      if (text) blocks.push({ kind: "text", text });
      return;
    }
    const el = node as HTMLElement;
    const tag = el.tagName?.toLowerCase() ?? "";
    if (["script", "style", "nav", "noscript", "head"].includes(tag)) return;
    const h = /^h([1-6])$/.exec(tag);
    if (h) {
      blocks.push({ kind: "heading", level: Number(h[1]), text: clean(el.text) });
      return;
    }
    if (tag === "table") {
      const rows = el.querySelectorAll("tr").map((tr) => tr.querySelectorAll("th,td").map((c) => clean(c.text)));
      const headRow = el.querySelector("thead tr") ? rows[0] : el.querySelector("tr")?.querySelector("th") ? rows[0] : undefined;
      const caption = el.querySelector("caption")?.text;
      blocks.push({ kind: "table", header: headRow ?? rows[0] ?? [], rows: rows.slice(1).filter((r) => r.some(Boolean)), caption: caption ? clean(caption) : undefined });
      return;
    }
    if (tag === "ul" || tag === "ol") {
      const items = el.childNodes.filter((c) => (c as HTMLElement).tagName?.toLowerCase() === "li").map((li) => clean(li.text)).filter(Boolean);
      if (items.length) blocks.push({ kind: "list", items });
      return;
    }
    if (BLOCK_TAGS.has(tag)) {
      const text = clean(el.text);
      if (text) blocks.push({ kind: "text", text });
      return;
    }
    for (const c of el.childNodes) visit(c);
  };
  for (const c of body.childNodes) visit(c);
  return { blocks: mergeText(blocks), meta };
}

export async function parseDocx(data: Buffer): Promise<Parsed> {
  const mammoth = await import("mammoth");
  const { value } = await mammoth.convertToHtml({ buffer: data });
  return parseHtml(`<body>${value}</body>`);
}

// ---------- PDF ----------

interface PdfItem { str: string; x: number; y: number; w: number; size: number }

export async function parsePdf(data: Uint8Array): Promise<Parsed> {
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(data));
  // 1. Positioned text items -> lines (same baseline) -> runs (text separated by wide gaps).
  const lines: Line[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const items: PdfItem[] = [];
    for (const raw of content.items as { str: string; transform: number[]; width: number }[]) {
      if (!raw.str?.trim()) continue;
      const size = Math.round(Math.hypot(raw.transform[0], raw.transform[1]) * 10) / 10;
      items.push({ str: raw.str, x: raw.transform[4], y: raw.transform[5], w: raw.width, size });
    }
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const grouped: PdfItem[][] = [];
    for (const it of items) {
      const line = grouped.at(-1);
      if (line && Math.abs(line[0].y - it.y) < 2) line.push(it);
      else grouped.push([it]);
    }
    for (const g of grouped) {
      g.sort((a, b) => a.x - b.x);
      const runs = splitRuns(g);
      const text = runs.map((r) => r.text).join(" ").replace(/\s+/g, " ").trim();
      if (!text || isBoilerplate(text)) continue;
      lines.push({ y: g[0].y, size: Math.max(...g.map((i) => i.size)), runs, text, page: p });
    }
  }

  // 2. Body text size: the size carrying the most characters on single-run lines (tables excluded).
  const weight = new Map<number, number>();
  for (const l of lines) if (l.runs.length === 1) weight.set(l.size, (weight.get(l.size) ?? 0) + l.text.length);
  const body = [...weight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;

  // 3. Walk the lines. A line with two or more runs starts a table whose column positions are
  //    the runs' x positions. Following lines belong to the table while they stay close
  //    vertically; a slightly larger gap starts a new row, a line gap means a wrapped cell.
  const blocks: Block[] = [];
  let table: { cols: number[]; header: string[]; rows: string[][]; size: number; lastY: number; page: number } | undefined;
  const flushTable = () => {
    if (table && table.rows.length) blocks.push({ kind: "table", header: table.header, rows: table.rows, page: table.page });
    else if (table) blocks.push({ kind: "text", text: table.header.join(" "), page: table.page });
    table = undefined;
  };
  const column = (cols: number[], x: number) => {
    let i = 0;
    while (i + 1 < cols.length && cols[i + 1] <= x + 3) i++;
    return i;
  };
  for (const l of lines) {
    if (table) {
      const lineH = table.size * 1.16;
      const gap = table.lastY - l.y;
      const ends = l.page !== table.page || gap > lineH * 2.1 || l.size > table.size * 1.15 || l.runs[0].x < table.cols[0] - 3;
      if (!ends) {
        const cells = table.cols.map(() => "");
        for (const r of l.runs) {
          const c = column(table.cols, r.x);
          cells[c] = cells[c] ? `${cells[c]} ${r.text}` : r.text;
        }
        const newRow = gap > lineH + 2;
        const target = newRow ? undefined : table.rows.at(-1) ?? table.header;
        if (target) cells.forEach((c, i) => c && (target[i] = target[i] ? `${target[i]} ${c}` : c));
        else table.rows.push(cells);
        table.lastY = l.y;
        continue;
      }
      flushTable();
    }
    if (l.runs.length >= 2) {
      table = { cols: l.runs.map((r) => r.x), header: l.runs.map((r) => r.text), rows: [], size: l.size, lastY: l.y, page: l.page };
      continue;
    }
    const { text, page, size } = l;
    if (size >= body * 1.18 && text.length < 140) {
      const level = size >= body * 1.7 ? 1 : size >= body * 1.35 ? 2 : 3;
      const last = blocks.at(-1);
      // A heading that wraps onto a second line continues the same heading.
      if (last?.kind === "heading" && last.level === level && last.page === page && !/[.:]$/.test(last.text) && lines[lines.indexOf(l) - 1]?.size === size) last.text += ` ${text}`;
      else blocks.push({ kind: "heading", level, text, page });
    } else if (/^[•\-–]\s/.test(text)) {
      const last = blocks.at(-1);
      const item = text.replace(/^[•\-–]\s+/, "");
      if (last?.kind === "list" && last.page === page) last.items.push(item);
      else blocks.push({ kind: "list", items: [item], page });
    } else {
      const last = blocks.at(-1);
      // Continue a wrapped paragraph or list item; a line ending a sentence closes it.
      if (last?.kind === "text" && last.page === page && !/[.:;!?]$/.test(last.text)) last.text += ` ${text}`;
      else if (last?.kind === "list" && last.page === page && !/[.:;!?]$/.test(last.items.at(-1) ?? "")) last.items[last.items.length - 1] += ` ${text}`;
      else blocks.push({ kind: "text", text, page });
    }
  }
  flushTable();
  return { blocks: mergeText(blocks), pages: pdf.numPages, meta: {} };
}

interface Run { text: string; x: number }
interface Line { y: number; size: number; runs: Run[]; text: string; page: number }

/** Joins items on one line into runs, breaking where the gap is wider than ~1.6 characters (a column gap). */
function splitRuns(line: PdfItem[]): Run[] {
  const runs: Run[] = [];
  let cur: Run | undefined;
  let end = -Infinity;
  for (const it of line) {
    const gap = it.x - end;
    if (!cur || gap > it.size * 1.6) {
      if (cur) runs.push(cur);
      cur = { text: it.str, x: it.x };
    } else {
      if (gap > it.size * 0.15 && !cur.text.endsWith(" ") && !it.str.startsWith(" ")) cur.text += " ";
      cur.text += it.str;
    }
    end = it.x + it.w;
  }
  if (cur) runs.push(cur);
  return runs.map((r) => ({ ...r, text: r.text.replace(/\s+/g, " ").trim() })).filter((r) => r.text);
}

/** Letterhead and running footers repeat on every document and carry no content. */
function isBoilerplate(text: string): boolean {
  const squashed = text.replace(/\s/g, "").toUpperCase();
  return squashed === "FERNHILLOUTFITTERS,INC." || /^Page \d+ of \d+$/i.test(text) || /^Fernhill Outfitters — .*\| Page \d+$/i.test(text);
}

// ---------- CSV ----------

export function parseCsvText(source: string, title?: string): Parsed {
  const records = parseCsv(source, { skip_empty_lines: true, relax_column_count: true, trim: true }) as string[][];
  const [header = [], ...rows] = records;
  return { blocks: [{ kind: "table", header, rows, caption: title }], meta: {} };
}

/** Drops blocks that ended up empty after whitespace cleanup. */
function mergeText(blocks: Block[]): Block[] {
  return blocks.filter((b) => (b.kind === "text" ? b.text.length > 0 : b.kind === "heading" ? b.text.length > 0 : true));
}

export async function parseFile(format: string, data: Buffer, title?: string): Promise<Parsed> {
  switch (format) {
    case "md":
      return parseMarkdown(data.toString("utf8"));
    case "html":
      return parseHtml(data.toString("utf8"));
    case "docx":
      return parseDocx(data);
    case "pdf":
      return parsePdf(data);
    case "csv":
      return parseCsvText(data.toString("utf8"), title);
    default:
      throw new Error(`Unsupported format: ${format}`);
  }
}
