// The golden question set written with the corpus (corpus/golden.json). It drives the
// evaluation, and the app uses it for example questions.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Role } from "./access";

export interface Golden {
  id: string;
  question: string;
  role: Role;
  category: string;
  relevantDocs: string[];
  answer: string;
  /** The reference once the documents in corpus/updates have been ingested, when it differs. */
  answerAfterUpdate?: string;
  pairWith?: string;
  note?: string;
}

export function loadGolden(): Golden[] {
  const file = join(/*turbopackIgnore: true*/ process.cwd(), "corpus", "golden.json");
  if (!existsSync(file)) return [];
  return (JSON.parse(readFileSync(file, "utf8")) as Golden[]).map((g) => ({ ...g, pairWith: g.pairWith?.split(/\s/)[0] }));
}

export const CATEGORY: Record<string, { label: string; blurb: string }> = {
  keyword: { label: "Exact codes and names", blurb: "Error codes, SKUs and policy numbers: keyword search finds these, embeddings often blur them." },
  paraphrase: { label: "Different words, same meaning", blurb: "The question shares few words with the document. Vector search bridges the gap." },
  table: { label: "Answers inside tables", blurb: "The fact lives in a table cell, so the table must survive parsing and chunking intact." },
  freshness: { label: "Newest version wins", blurb: "An old and a new version of a policy disagree. Only the current one may answer." },
  permission: { label: "Restricted information", blurb: "Try these as different people: the answer depends on who is asking." },
  "cross-doc": { label: "Needs two documents", blurb: "The answer combines facts from more than one document." },
  "cache-safe-hit": { label: "Cache: reworded, same answer", blurb: "Ask one, then the other: the second should come from the semantic cache." },
  "cache-false-hit": { label: "Cache: similar, different answer", blurb: "Near-identical questions with different answers. The cache's guards must refuse to reuse." },
  general: { label: "General questions", blurb: "Everyday questions about the company." },
};
