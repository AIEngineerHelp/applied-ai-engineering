// Gate 4 (code-reviewer): reviews only the lines the pull request added, against the repo's AGENTS.md.
// The offline stand-in uses explicit rules; in live mode the model reviews the same diff.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { addedLines } from "../git.ts";
import type { Finding } from "../types.ts";
import { result, type CheckContext } from "./context.ts";

export interface ReviewRule {
  rule: string;
  severity: Finding["severity"];
  pattern: RegExp;
  appliesTo: (file: string) => boolean;
  message: string;
}

const code = (f: string) => /\.(ts|js|mjs)$/.test(f) && !f.startsWith("tests/");

export const REVIEW_RULES: ReviewRule[] = [
  { rule: "empty-catch", severity: "medium", pattern: /catch\s*(\([^)]*\))?\s*\{\s*\}/, appliesTo: code, message: "Empty catch block: the error is swallowed and the user sees nothing" },
  { rule: "debug-console", severity: "low", pattern: /console\.log\(/, appliesTo: (f) => f.startsWith("public/"), message: "Leftover console.log in browser code" },
  { rule: "loose-equality", severity: "low", pattern: /[^=!<>]==[^=]|!=[^=]/, appliesTo: code, message: "Loose equality; use === or !==" },
  { rule: "todo", severity: "low", pattern: /\b(TODO|FIXME)\b/, appliesTo: code, message: "Unfinished work marked TODO/FIXME" },
];

export function reviewLines(file: string, lines: { n: number; text: string }[]): Finding[] {
  const findings: Finding[] = [];
  for (const rule of REVIEW_RULES) {
    if (!rule.appliesTo(file)) continue;
    for (const { n, text } of lines) {
      if (rule.pattern.test(text)) findings.push({ agent: "code-reviewer", rule: rule.rule, severity: rule.severity, file, line: n, message: `${rule.message} (${file}:${n})`, evidence: text.trim() });
    }
  }
  return findings;
}

export async function checkCodeReview(ctx: CheckContext) {
  const start = performance.now();
  const added = await addedLines(ctx.work, ctx.base);
  const findings: Finding[] = [];
  for (const [file, numbers] of added) {
    let source: string[];
    try {
      source = readFileSync(join(ctx.work, file), "utf8").split("\n");
    } catch {
      continue;
    }
    findings.push(...reviewLines(file, [...numbers].map((n) => ({ n, text: source[n - 1] ?? "" }))));
  }
  const verdict = findings.length === 0 ? "The added code meets the review rules in AGENTS.md." : `${findings.length} review comment${findings.length === 1 ? "" : "s"} on the added code.`;
  return result("code-reviewer", 4, start, findings, verdict, { linesReviewed: [...added.values()].reduce((n, s) => n + s.size, 0) });
}
