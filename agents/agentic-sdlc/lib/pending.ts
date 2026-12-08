// Runs waiting at a human gate (a local `npm run sdlc` started without --approve flags).
// runs/ is local state, so the bundler is told not to trace it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const runsDir = () => process.env.SDLC_RUNS_DIR ?? join(/*turbopackIgnore: true*/ process.cwd(), "runs");

export interface PendingRun {
  runId: string;
  gate: string;
  since: string;
  ticket: string;
  pr: number;
  title: string;
  openQuestions?: string[];
  gatesGreen?: boolean;
}

export function pendingRuns(): PendingRun[] {
  const dir = runsDir();
  if (!existsSync(/*turbopackIgnore: true*/ dir)) return [];
  return readdirSync(/*turbopackIgnore: true*/ dir)
    .filter((id) => existsSync(/*turbopackIgnore: true*/ join(dir, id, "pending.json")))
    .map((runId) => {
      const p = JSON.parse(readFileSync(/*turbopackIgnore: true*/ join(dir, runId, "pending.json"), "utf8"));
      return { runId, gate: p.gate, since: p.since, ticket: p.info.ticket, pr: p.info.pr, title: p.info.title, openQuestions: p.info.openQuestions, gatesGreen: p.info.gatesGreen };
    });
}
