// npm run sdlc -- --ticket FH-101 [options]
//
// Runs one ticket (or --all three) through the agentic SDLC on a temporary git clone in runs/.
// Offline by default: no model calls, no keys. The two human gates stop and wait:
//   --approve-spec / --reject-spec, --approve-merge / --reject-merge  decide up front
//     (--approve-merge applies only when every gate is green; see lib/human-gate.ts for
//      --confirm-rotated and --approve-merge-even-if-red)
//   an interactive terminal                                            asks you
//   otherwise                                                          waits for the web app's buttons
//
// Options: --strategy sequential|parallel|comment  --compare-strategies  --perf-runs N
//          --no-deploy  --live (paid Gemini calls)  --write-results (with --all, offline only)
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { getBrowser } from "../lib/browser.ts";
import { HUMAN_REVIEWER, MODELS, PERF_RUNS } from "../lib/config.ts";
import { flagDecision } from "../lib/human-gate.ts";
import { closeBrowser, controlRun, runTicket, templateHelperRun, type Decision, type DecideFn, type TicketRun } from "../lib/orchestrator.ts";
import { RESULTS_FILE, RUNS_DIR } from "../lib/paths.ts";
import type { AuditEvent, Strategy } from "../lib/types.ts";

const args = process.argv.slice(2);
const has = (flag: string) => args.includes(flag);
const value = (flag: string) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

const TICKETS = ["FH-101", "FH-102", "FH-103"];
const tickets = has("--all") ? TICKETS : [value("--ticket") ?? ""];
if (!tickets[0]) {
  console.error("usage: npm run sdlc -- --ticket FH-101 | --all [--approve-spec] [--approve-merge] [--strategy sequential|parallel|comment] [--compare-strategies] [--live]");
  process.exit(2);
}
const strategy = (value("--strategy") ?? "sequential") as Strategy;
if (!["sequential", "parallel", "comment"].includes(strategy)) throw new Error(`unknown strategy ${strategy}`);
const live = has("--live") || process.env.SDLC_LIVE === "1";
if (live && has("--write-results")) throw new Error("--write-results records the offline run; do not combine it with --live");
const perfRuns = Number(value("--perf-runs") ?? PERF_RUNS);
const waitMinutes = Number(value("--wait-minutes") ?? 30);

/** Waits for the web app's Approve/Reject buttons, which write runs/<id>/decision-<gate>.json. */
async function waitForApp(gate: "spec" | "merge", runId: string, info: unknown): Promise<Decision> {
  const dir = join(RUNS_DIR, runId);
  const pending = join(dir, "pending.json");
  const decisionFile = join(dir, `decision-${gate}.json`);
  writeFileSync(pending, JSON.stringify({ gate, info, since: new Date().toISOString() }, null, 2));
  console.log(`\nWaiting for a human at the ${gate === "spec" ? "Spec Approval PR" : "merge"} gate.`);
  console.log(`  Decide in the app: npm run dev, then http://127.0.0.1:4334/lifecycle?run=${runId}`);
  console.log(`  or stop this and re-run with --approve-${gate} or --reject-${gate}.`);
  const deadline = Date.now() + waitMinutes * 60_000;
  while (Date.now() < deadline) {
    if (existsSync(decisionFile)) {
      const decision = JSON.parse(readFileSync(decisionFile, "utf8")) as Decision;
      rmSync(pending, { force: true });
      return decision;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  rmSync(pending, { force: true });
  return { approved: false, by: "timeout", note: `no human decision within ${waitMinutes} minutes` };
}

const flags = new Set(args.filter((a) => a.startsWith("--")));
const decide: DecideFn = async (gate, info) => {
  const { decision: fromFlag, warn } = flagDecision(gate, info, flags);
  if (fromFlag) return fromFlag;
  if (warn) console.log(`\n${warn}`);
  if (process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    console.log(`\n=== Human gate: ${gate === "spec" ? "Spec Approval PR" : "review and merge"} #${info.pr} (${info.ticket}) ===`);
    if (gate === "spec" && info.openQuestions?.length) console.log(`Open questions:\n${info.openQuestions.map((q) => `  - ${q}`).join("\n")}`);
    if (gate === "merge") console.log(info.gatesGreen ? "All five gates are green." : "Some gates are NOT green.");
    if (gate === "merge" && info.needsHuman?.length) console.log(`Needs a human:\n${info.needsHuman.map((m) => `  - ${m}`).join("\n")}`);
    const answer = (await rl.question(`Approve and merge? [y/N] `)).trim().toLowerCase();
    const note = answer === "y" ? "" : (await rl.question("Reason (sent back to the agents): ")).trim();
    rl.close();
    return { approved: answer === "y", by: HUMAN_REVIEWER, note };
  }
  return waitForApp(gate, info.runId, info);
};

function readAudit(runId: string): AuditEvent[] {
  const file = join(RUNS_DIR, runId, "audit.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
}

const runs: (TicketRun & { audit: AuditEvent[] })[] = [];
const start = performance.now();
console.log(`Agentic SDLC, ${live ? `LIVE mode (paid Gemini calls: ${MODELS.agent}, ${MODELS.cheap})` : "offline mode (deterministic stand-in agents, no model calls, $0)"}`);
try {
  for (const ticket of tickets) {
    console.log(`\n--- ${ticket} ---`);
    const run = await runTicket(ticket, {
      ticket,
      strategy,
      live,
      decide,
      compareStrategies: has("--compare-strategies"),
      perfRuns,
      deploy: !has("--no-deploy"),
      log: (line) => console.log(`  ${line}`),
    });
    runs.push({ ...run, audit: readAudit(run.runId) });
    console.log(`\n${ticket}: ${run.status}. Planted problems caught ${run.score.caught}/${run.score.planted}, fixed ${run.score.fixed}/${run.score.planted}${run.score.rotationPending ? ` (+${run.score.rotationPending} removed from code, rotation left to a human)` : ""}, false alarms ${run.score.falseAlarms.length}.`);
    for (const s of run.strategies) console.log(`  ${s.strategy.padEnd(10)} conflicts ${s.conflicts}, fixed ${s.issuesFixed}/${s.plannedIssues}, commits ${s.commits}, ${(s.durationMs / 1000).toFixed(1)} s`);
    if (live) console.log(`  model cost: $${run.usage.usd.toFixed(4)} (${run.usage.calls} calls)`);
    console.log(`  run folder: runs/${run.runId}/ (git repos, audit.jsonl, run.json)`);
  }

  if (has("--write-results")) {
    console.log("\n--- control run on the unchanged app (false-alarm check) ---");
    const control = await controlRun(perfRuns);
    console.log(`  ${control.findings.length} findings on the unchanged app`);
    console.log("--- repo template helper ---");
    const template = await templateHelperRun();
    console.log(`  missing CI jobs: ${template.gaps.missingJobs.join(", ") || "none"}; draft PR #${template.pr}`);
    const browser = await getBrowser();
    const planted = runs.reduce((n, r) => n + r.score.planted, 0);
    const caught = runs.reduce((n, r) => n + r.score.caught, 0);
    const fixed = runs.reduce((n, r) => n + r.score.fixed, 0);
    const results = {
      generatedAt: new Date().toISOString(),
      mode: "offline",
      note: "Offline run: deterministic stand-in agents with prepared fixes; real git, real tests, real Playwright + axe-core and Web Vitals measurements in Chromium. No model calls; cost $0.",
      environment: { node: process.version, platform: `${process.platform}-${process.arch}`, chromium: browser.version(), perfRuns },
      totals: { planted, caught, fixed, rotationPending: runs.reduce((n, r) => n + r.score.rotationPending, 0), falseAlarms: runs.reduce((n, r) => n + r.score.falseAlarms.length, 0), controlFalseAlarms: control.findings.length, usd: 0, durationMs: Math.round(performance.now() - start) },
      tickets: runs,
      control,
      template,
    };
    mkdirSync(join(RESULTS_FILE, ".."), { recursive: true });
    writeFileSync(RESULTS_FILE, JSON.stringify(results, null, 2) + "\n");
    console.log(`\nWrote ${RESULTS_FILE}: caught ${caught}/${planted}, fixed ${fixed}/${planted}.`);
  }
} finally {
  await closeBrowser();
}
