// Applying fixes. Offline, each agent applies the fix prepared for its findings in
// fixtures/prs/<ticket>/fixes.ts. Live, the agent's own .agent.md body is the system prompt and
// Gemini proposes the same kind of search/replace edits. Either way the edits are applied the
// same way, and an edit whose text is no longer there fails loudly instead of guessing.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { getAgent } from "./agent-pack.ts";
import { MODELS } from "./config.ts";
import type { Llm } from "./llm.ts";
import { FIXTURES_DIR } from "./paths.ts";
import type { Edit, Finding, FixPlan } from "./types.ts";

export class EditNotApplicableError extends Error {}

/**
 * Resolves a file named by an agent (in live mode, by the model) inside the work tree.
 * Model output is untrusted: an absolute path, a path that climbs out with "..", or anything
 * inside .git (where a config change can make the next git command run a program) is refused.
 */
export function safePath(work: string, file: string): string {
  const root = resolve(work);
  const full = resolve(root, file);
  const rel = relative(root, full);
  if (!file || isAbsolute(file) || rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new EditNotApplicableError(`refused path outside the work tree: ${file}`);
  if (rel.split(sep).some((part) => part === ".git" || part === "node_modules")) throw new EditNotApplicableError(`refused path inside ${rel.split(sep).find((p) => p === ".git" || p === "node_modules")}: ${file}`);
  return full;
}

export function applyEdits(work: string, plan: FixPlan): void {
  // Check every edit first, so a plan is applied completely or not at all.
  const next = new Map<string, string>();
  for (const e of plan.edits) {
    const path = safePath(work, e.file);
    if (!next.has(e.file) && !existsSync(path)) throw new EditNotApplicableError(`${plan.agent}: ${e.file} does not exist`);
    let text = next.get(e.file) ?? readFileSync(path, "utf8");
    const at = text.indexOf(e.old);
    if (at < 0) throw new EditNotApplicableError(`${plan.agent}: the text to replace is no longer in ${e.file}`);
    if (text.indexOf(e.old, at + 1) >= 0) throw new EditNotApplicableError(`${plan.agent}: the text to replace appears more than once in ${e.file}`);
    text = text.slice(0, at) + e.new + text.slice(at + e.old.length);
    next.set(e.file, text);
  }
  const creates = (plan.creates ?? []).map((c) => ({ path: safePath(work, c.file), content: c.content }));
  for (const c of creates) {
    mkdirSync(dirname(c.path), { recursive: true });
    writeFileSync(c.path, c.content);
  }
  for (const [file, text] of next) writeFileSync(safePath(work, file), text);
}

export interface Fixer {
  mode: "offline" | "live";
  /** Returns the fix for these findings, or null when the agent has none. */
  propose(agent: string, findings: Finding[], work: string): Promise<FixPlan | null>;
}

const prepared = new Map<string, FixPlan[]>();

export async function preparedFixes(ticket: string): Promise<FixPlan[]> {
  if (!prepared.has(ticket)) {
    const mod = (await import(pathToFileURL(join(FIXTURES_DIR, "prs", ticket, "fixes.ts")).href)) as { fixes: FixPlan[] };
    prepared.set(ticket, mod.fixes);
  }
  return prepared.get(ticket)!;
}

/** Offline stand-in: the prepared fix for the rules this agent actually found, nothing more. */
export function offlineFixer(ticket: string): Fixer {
  return {
    mode: "offline",
    async propose(agent, findings) {
      const rules = new Set(findings.map((f) => f.rule));
      return (await preparedFixes(ticket)).find((p) => p.agent === agent && p.rules.some((r) => rules.has(r))) ?? null;
    },
  };
}

export const FIX_SCHEMA = {
  type: "object",
  properties: {
    edits: {
      type: "array",
      items: { type: "object", properties: { file: { type: "string" }, old: { type: "string" }, new: { type: "string" } }, required: ["file", "old", "new"] },
    },
    commitMessage: { type: "string" },
    summary: { type: "string" },
  },
  required: ["edits", "commitMessage", "summary"],
};

export function buildFixPrompt(agent: string, findings: Finding[], files: Record<string, string>): string {
  return [
    `You are ${agent}. Fix these findings in the pull request. Make the smallest change that fixes each one.`,
    "",
    "Findings:",
    ...findings.map((f, i) => `${i + 1}. [${f.severity}] ${f.rule}: ${f.message}${f.evidence ? `\n   Evidence: ${f.evidence}` : ""}`),
    "",
    "Reply with JSON: edits (file, old, new), commitMessage and summary.",
    `- "old" must be copied exactly from the file and appear exactly once in it.`,
    `- commitMessage starts with "@${agent}: ".`,
    "- summary is two sentences for the person reviewing the pull request.",
    "",
    ...Object.entries(files).map(([path, text]) => `--- ${path}\n${text}`),
  ].join("\n");
}

/** Files the model needs to see: the ones named in findings, else the ones the PR changed. */
export function relevantFiles(findings: Finding[], changed: string[]): string[] {
  const named = [...new Set(findings.map((f) => f.file).filter((f): f is string => !!f))];
  return named.length ? named : changed.filter((f) => !f.startsWith("tests/") && !f.endsWith(".svg")).slice(0, 6);
}

export function liveFixer(llm: Llm, changed: string[]): Fixer {
  return {
    mode: "live",
    async propose(agent, findings, work) {
      const files = Object.fromEntries(relevantFiles(findings, changed).filter((f) => { try { return existsSync(safePath(work, f)); } catch { return false; } }).map((f) => [f, readFileSync(safePath(work, f), "utf8")]));
      const { json } = await llm.call({ model: MODELS.agent, system: getAgent(agent).body, prompt: buildFixPrompt(agent, findings, files), schema: FIX_SCHEMA });
      const reply = json as { edits?: Edit[]; commitMessage?: string; summary?: string };
      if (!reply?.edits?.length) return null;
      const message = reply.commitMessage ?? "fix findings";
      const commitMessage = message.startsWith(`@${agent}:`) ? message : `@${agent}: ${message}`;
      return { agent, rules: [...new Set(findings.map((f) => f.rule))], edits: reply.edits, commitMessage, summary: reply.summary ?? "" };
    },
  };
}
