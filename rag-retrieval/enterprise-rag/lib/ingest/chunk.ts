// Structure-aware chunking. One set of rules covers every document type, because
// parsing already turned every format into headings, text, lists and tables:
//
// 1. A chunk never crosses a section heading. Sections are the units authors wrote.
// 2. Inside a section, text and lists are packed up to TARGET tokens and cut only
//    between blocks (or between sentences when one block is too long on its own).
// 3. A table is its own chunk, never mixed with prose. A long table is split into
//    groups of rows and every group repeats the header row, so "London | 85" still
//    says which column 85 is in.
// 4. Small neighbouring sections under the same parent are merged, so a heading with
//    one sentence does not become a weak chunk of its own. FAQs are the exception:
//    each question stays alone, because each one is a complete answer.
// 5. Every chunk records its section path ("Paid Time Off Policy > 4. Accrual > 4.2 Tiers").
//    That path and the document title are prepended to the text that is embedded,
//    which is how a chunk that says "20 days" still matches a question about PTO.

import type { Block } from "./parse";

export const TARGET_TOKENS = 380;
export const MAX_TOKENS = 600;
const MIN_TOKENS = 90;
const TABLE_ROWS_PER_CHUNK = 18;

export interface Chunk {
  ord: number;
  kind: "text" | "table" | "faq";
  section: string;
  page?: number;
  text: string;
  tokens: number;
}

/** Rough token count for budgeting (about 0.75 words per token for English prose). */
export const countTokens = (s: string) => Math.ceil((s.match(/\S+/g)?.length ?? 0) * 1.33);

export function tableToText(header: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.map((c) => c.replace(/\|/g, "/")).join(" | ")} |`;
  return [line(header), line(header.map(() => "---")), ...rows.map(line)].join("\n");
}

function splitSentences(text: string, max: number): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if (cur && countTokens(cur + s) > max) {
      out.push(cur.trim());
      cur = "";
    }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

interface Section { path: string[]; blocks: Block[]; page?: number }

export function chunkBlocks(blocks: Block[], opts: { title: string; type: string }): Chunk[] {
  const isFaq = opts.type === "faq";
  // 1. Cut the block list into sections at every heading.
  const sections: Section[] = [];
  const stack: { level: number; text: string }[] = [];
  let current: Section = { path: [], blocks: [] };
  let sawContent = false;
  for (const b of blocks) {
    if (b.kind === "heading") {
      if (current.blocks.length) sections.push(current);
      // Title headings (level 1, before any content) are not part of the path: the
      // document title is added to every chunk separately.
      if (b.level === 1 && !sawContent) {
        current = { path: [], blocks: [] };
        continue;
      }
      while (stack.length && stack.at(-1)!.level >= b.level) stack.pop();
      stack.push({ level: b.level, text: b.text });
      current = { path: stack.map((s) => s.text), blocks: [], page: b.page };
    } else {
      current.page ??= b.page;
      current.blocks.push(b);
      // A short metadata line under the title (policy number, version) is not yet body content.
      if (!(b.kind === "text" && current.path.length === 0 && b.text.length < 200)) sawContent = true;
    }
  }
  if (current.blocks.length) sections.push(current);

  // 2. Pack each section into chunks.
  const chunks: Omit<Chunk, "ord">[] = [];
  for (const s of sections) {
    const section = s.path.join(" > ");
    let buf: string[] = [];
    let page = s.page;
    const flush = () => {
      const text = buf.join("\n").trim();
      if (text) chunks.push({ kind: isFaq ? "faq" : "text", section, page, text, tokens: countTokens(text) });
      buf = [];
    };
    for (const b of s.blocks) {
      if (b.kind === "table") {
        flush();
        const caption = b.caption ? `${b.caption}\n` : "";
        // Groups of rows up to TARGET tokens (and at most TABLE_ROWS_PER_CHUNK rows), each with the header.
        const groups: [number, string[][]][] = [];
        let start = 0;
        let group: string[][] = [];
        const headerTokens = countTokens(tableToText(b.header, []));
        b.rows.forEach((r, i) => {
          if (group.length && (group.length >= TABLE_ROWS_PER_CHUNK || headerTokens + countTokens(tableToText([], [...group, r])) > TARGET_TOKENS)) {
            groups.push([start, group]);
            group = [];
            start = i;
          }
          group.push(r);
        });
        groups.push([start, group]);
        for (const [i, rows] of groups) {
          const range = groups.length > 1 ? ` (rows ${i + 1}–${i + rows.length} of ${b.rows.length})` : "";
          const text = `${caption}${range ? `Table${range}\n` : ""}${tableToText(b.header, rows)}`;
          chunks.push({ kind: "table", section, page: b.page ?? page, text, tokens: countTokens(text) });
        }
        continue;
      }
      const text = b.kind === "list" ? b.items.map((i) => `- ${i}`).join("\n") : b.text;
      if (countTokens(text) > MAX_TOKENS) {
        flush();
        for (const piece of splitSentences(text, TARGET_TOKENS)) {
          buf.push(piece);
          flush();
        }
        continue;
      }
      if (buf.length && countTokens([...buf, text].join("\n")) > TARGET_TOKENS) flush();
      if (!buf.length) page = b.page ?? page;
      buf.push(text);
    }
    flush();
  }

  // 3. Merge small neighbouring text chunks that share a parent section.
  const merged: Omit<Chunk, "ord">[] = [];
  const parent = (section: string) => section.split(" > ").slice(0, -1).join(" > ");
  for (const c of chunks) {
    const prev = merged.at(-1);
    if (
      !isFaq && prev && prev.kind === "text" && c.kind === "text" &&
      (prev.tokens < MIN_TOKENS || c.tokens < MIN_TOKENS) &&
      prev.tokens + c.tokens <= TARGET_TOKENS &&
      (prev.section === c.section || parent(prev.section) === parent(c.section) || parent(c.section) === prev.section)
    ) {
      const heading = c.section !== prev.section ? `${c.section.split(" > ").at(-1)}\n` : "";
      prev.text = `${prev.text}\n${heading}${c.text}`;
      prev.tokens = countTokens(prev.text);
      if (prev.section !== c.section) prev.section = parent(c.section) || prev.section;
      continue;
    }
    merged.push({ ...c });
  }
  return merged.map((c, ord) => ({ ...c, ord }));
}

/** The text that is embedded: document title and section path, then the chunk. */
export function contextualText(title: string, meta: { type: string; effectiveDate?: string | null; version?: number | string }, c: Pick<Chunk, "section" | "text">): string {
  const dated = meta.effectiveDate ? ` (effective ${meta.effectiveDate})` : "";
  return `${title}${dated}\n${c.section ? `${c.section}\n` : ""}${c.text}`;
}
