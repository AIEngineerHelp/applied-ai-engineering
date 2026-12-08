// Scores what the agents found against the recorded ground truth of planted problems.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES_DIR } from "./paths.ts";
import type { AgentCheck, Finding, GroundTruthItem } from "./types.ts";

export function loadGroundTruth(ticket: string): GroundTruthItem[] {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, "prs", ticket, "ground-truth.json"), "utf8"));
}

export function matches(item: GroundTruthItem, f: Finding): boolean {
  return f.rule === item.rule && f.agent === item.agent && (!f.file || f.file === item.file || item.rule === "missing-security-headers");
}

export interface ScoredItem extends GroundTruthItem {
  caught: boolean;
  caughtBy: string | null;
  fixed: boolean;
  /** A hard-coded secret the agents removed from the code that is still in the pushed history: not fixed until rotated. */
  rotationPending?: boolean;
}

export interface Score {
  items: ScoredItem[];
  caught: number;
  fixed: number;
  planted: number;
  /** Secrets removed from the code but still in pushed history; a person must rotate them. Not counted as fixed. */
  rotationPending: number;
  /** Findings that match no planted problem (info-level notes excluded). */
  falseAlarms: Finding[];
}

/** `found`: what each agent reported when it ran; `after`: the final verification on the merged head. */
export function score(truth: GroundTruthItem[], found: AgentCheck[], after: AgentCheck[]): Score {
  const foundFindings = found.flatMap((c) => c.findings);
  const afterFindings = after.flatMap((c) => c.findings);
  const leakedInHistory = afterFindings.some((f) => f.rule === "secret-in-history" && f.needsHuman);
  const items = truth.map((item) => {
    const hit = foundFindings.find((f) => matches(item, f));
    const gone = !!hit && !afterFindings.some((f) => matches(item, f));
    const rotationPending = gone && item.rule === "hardcoded-secret" && leakedInHistory;
    return { ...item, caught: !!hit, caughtBy: hit?.agent ?? null, fixed: gone && !rotationPending, ...(rotationPending ? { rotationPending } : {}) };
  });
  const falseAlarms = foundFindings.filter((f) => f.severity !== "info" && !truth.some((t) => matches(t, f)));
  return { items, caught: items.filter((i) => i.caught).length, fixed: items.filter((i) => i.fixed).length, planted: items.length, rotationPending: items.filter((i) => i.rotationPending).length, falseAlarms };
}

/** Planted problems still reported by a set of checks. */
export function remaining(truth: GroundTruthItem[], checks: AgentCheck[]): GroundTruthItem[] {
  const findings = checks.flatMap((c) => c.findings);
  return truth.filter((t) => findings.some((f) => matches(t, f)));
}
