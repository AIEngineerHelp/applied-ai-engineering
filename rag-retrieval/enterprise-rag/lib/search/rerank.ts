// Reranking: a small, fast model reads the question and each candidate chunk together
// and scores how well the chunk answers it. Search ranks by similarity to the
// question; a reranker ranks by usefulness for answering it, which matters when the
// best chunk shares few words or little "meaning" with the question's phrasing.
// It runs on the hybrid top 20 only, so its cost per question is fixed.

import { config } from "../config";
import { models, type Usage } from "../gemini";
import type { ChunkRow } from "./search";

export const RERANK_RUBRIC = `You score passages from a company's internal documents for how well they answer an employee's question.
Score each passage from 0 to 3:
3 = states the answer directly
2 = contains part of the answer or the exact rule the answer depends on
1 = on the topic but does not help answer
0 = unrelated
Prefer the current version of a document when two versions conflict (see "effective"). Judge only the passage text.`;

const SCHEMA = {
  type: "object",
  properties: {
    scores: {
      type: "array",
      items: { type: "object", properties: { id: { type: "integer" }, score: { type: "integer", minimum: 0, maximum: 3 } }, required: ["id", "score"] },
    },
  },
  required: ["scores"],
};

export async function rerank(question: string, chunks: ChunkRow[], keep = 8): Promise<{ order: ChunkRow[]; scores: number[]; all: number[]; usage: Usage }> {
  const prompt = [
    `Question: ${question}`,
    "",
    ...chunks.map((c, i) => `[${i}] ${c.title}${c.effective_date ? ` (effective ${c.effective_date}, v${c.version})` : ""} — ${c.section || "—"}\n${c.text.slice(0, 1400)}`),
  ].join("\n\n");
  const { value, usage } = await models().json<{ scores: { id: number; score: number }[] }>({
    model: config().RERANK_MODEL,
    system: RERANK_RUBRIC,
    prompt,
    schema: SCHEMA,
    thinking: "minimal",
    timeoutMs: 20_000,
  });
  const score = new Map(value.scores.map((s) => [s.id, s.score]));
  // Stable: ties keep their search order, so a reranker that scores everything equally changes nothing.
  const order = chunks
    .map((c, i) => ({ c, i, s: score.get(i) ?? 0 }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .filter((x, j) => j < keep && (x.s > 0 || j < 3));
  return { order: order.map((x) => x.c), scores: order.map((x) => x.s), all: chunks.map((_, i) => score.get(i) ?? 0), usage };
}
