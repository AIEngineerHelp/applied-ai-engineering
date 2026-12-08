// From retrieved chunks to a cited answer.
//
// Context builder: keeps the best chunks within a token budget, at most three per
// document so one long document cannot crowd out the rest, and labels each one
// [S1], [S2]... with its title, section, version and effective date. Dates and
// versions are in the context so the model can prefer current rules and say which
// version it used.
//
// Generation: the model must answer only from the sources, cite them inline, and say
// plainly when the documents it was given do not contain the answer. It is never told
// that other documents exist, so a refusal cannot leak that a restricted one does.
//
// Citation check: every [S#] in the answer must refer to a source that was actually
// in the context. Unknown markers are removed; an answer that claims to be found but
// cites nothing is marked unsupported.

import { config } from "../config";
import { models, type Usage } from "../gemini";
import type { ChunkRow } from "../search/search";
import type { CachedAnswer } from "../cache/semantic";

export const CONTEXT_BUDGET = 3500;
const PER_DOCUMENT = 3;

export interface Context {
  sources: (ChunkRow & { n: number })[];
  tokens: number;
  dropped: number;
  text: string;
}

export function buildContext(chunks: ChunkRow[], budget = CONTEXT_BUDGET): Context {
  const perDoc = new Map<string, number>();
  const sources: (ChunkRow & { n: number })[] = [];
  let tokens = 0;
  let dropped = 0;
  for (const c of chunks) {
    const used = perDoc.get(c.document_id) ?? 0;
    if (used >= PER_DOCUMENT || tokens + c.tokens > budget) {
      dropped++;
      continue;
    }
    perDoc.set(c.document_id, used + 1);
    tokens += c.tokens;
    sources.push({ ...c, n: sources.length + 1 });
  }
  const text = sources
    .map((s) => {
      const meta = [s.title, s.section, s.effective_date ? `effective ${s.effective_date}` : "", `version ${s.version}`, s.page ? `page ${s.page}` : ""].filter(Boolean).join(" · ");
      return `[S${s.n}] ${meta}\n${s.text}`;
    })
    .join("\n\n---\n\n");
  return { sources, tokens, dropped, text };
}

export const ANSWER_SYSTEM = `You answer questions from employees and customers of Fernhill Outfitters using only the company documents provided.

Rules:
- Use only the sources below. Do not use outside knowledge, and do not guess numbers, dates or names.
- Cite every factual statement with the source label in square brackets, e.g. [S2]. Use several labels when a statement combines sources, e.g. [S1][S3].
- If sources disagree, prefer the one with the latest effective date or higher version, and say which one you used.
- If the sources do not contain the answer, set "found" to false and say you could not find it in the documents available to you. Do not speculate about other documents.
- Be direct: lead with the answer in one or two sentences, then any conditions or exceptions that matter. Use a short list only when there are several items. No preamble.`;

const SCHEMA = {
  type: "object",
  properties: {
    answer: { type: "string", description: "The answer in Markdown, with [S#] citations." },
    found: { type: "boolean", description: "False when the sources do not contain the answer." },
  },
  required: ["answer", "found"],
};

export interface Generated {
  answer: CachedAnswer;
  usage: Usage;
  removedCitations: string[];
  unsupported: boolean;
  /** The model's reply before the citation check removed anything. */
  raw?: { answer: string; found: boolean };
}

export async function generateAnswer(question: string, ctx: Context): Promise<Generated> {
  const prompt = ctx.sources.length
    ? `Sources:\n\n${ctx.text}\n\n---\n\nQuestion: ${question}`
    : `Sources: (none were found for this question)\n\nQuestion: ${question}`;
  const { value, usage } = await models().json<{ answer: string; found: boolean }>({
    model: config().ANSWER_MODEL,
    system: ANSWER_SYSTEM,
    prompt,
    schema: SCHEMA,
    thinking: "low",
  });
  return { ...verifyCitations(value.answer, value.found, ctx), usage, raw: value };
}

export function verifyCitations(text: string, found: boolean, ctx: Context): Omit<Generated, "usage"> {
  const valid = new Map(ctx.sources.map((s) => [s.n, s]));
  const removed: string[] = [];
  const cleaned = text.replace(/\[S(\d+)\]/g, (m, n) => {
    if (valid.has(Number(n))) return m;
    removed.push(m);
    return "";
  });
  const cited = [...new Set([...cleaned.matchAll(/\[S(\d+)\]/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  const sources = cited.map((n) => {
    const s = valid.get(n)!;
    return { n, chunkId: s.id, documentId: s.document_id, title: s.title, section: s.section, page: s.page, effectiveDate: s.effective_date, version: s.version, access: s.access };
  });
  return {
    answer: { answer: cleaned.trim(), found: found && cited.length > 0, sources },
    removedCitations: removed,
    unsupported: found && cited.length === 0,
  };
}
