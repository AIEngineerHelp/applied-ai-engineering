// Runs the five quality gates (plus the routed specialists and observability) on the current
// checkout against a base ref, and writes a Markdown summary. Check-only: it never commits.
// This is the command agent-pack/workflows/agentic-review.yml calls. The checks are written for
// repositories shaped like sample-app/ (server.ts, src/, public/, contracts/, src/db/).
//
//   npx tsx scripts/review-pr.ts --repo <checkout> --base origin/main --summary summary.md
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { closeBrowser } from "../lib/browser.ts";
import { checkAccessibility } from "../lib/gates/accessibility.ts";
import { checkCodeReview } from "../lib/gates/code-review.ts";
import type { CheckContext } from "../lib/gates/context.ts";
import { checkPerformance } from "../lib/gates/performance.ts";
import { checkSecurity } from "../lib/gates/security.ts";
import { checkTests } from "../lib/gates/tests.ts";
import { changedFiles } from "../lib/git.ts";
import { McpHub } from "../lib/mcp/hub.ts";
import { routeSpecialists } from "../lib/routing.ts";
import { startApp } from "../lib/sample-server.ts";
import { checkApiContract } from "../lib/specialists/api-contract.ts";
import { checkDatabase } from "../lib/specialists/database.ts";
import { checkInfrastructure } from "../lib/specialists/infrastructure.ts";
import { checkMobile } from "../lib/specialists/mobile.ts";
import { checkObservability } from "../lib/specialists/observability.ts";
import type { AgentCheck } from "../lib/types.ts";

const args = process.argv.slice(2);
const value = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
const work = resolve(value("--repo") ?? process.cwd());
const base = value("--base") ?? "origin/main";
const summaryFile = value("--summary") ?? "summary.md";

const specialists: Record<string, (ctx: CheckContext) => Promise<AgentCheck>> = {
  "database-agent": checkDatabase,
  "api-contract-agent": checkApiContract,
  "mobile-agent": checkMobile,
  "infrastructure-agent": checkInfrastructure,
};

const changed = await changedFiles(work, base);
const hub = new McpHub({ work, pullsFile: join(work, ".agentic-review-pulls.json") });
const app = await startApp(work);
const checks: AgentCheck[] = [];
try {
  const ctx = (agent: string): CheckContext => ({ work, base, changed, url: app.url, mcp: hub.forAgent(agent) });
  for (const route of routeSpecialists(changed).filter((r) => r.run)) checks.push(await specialists[route.agent](ctx(route.agent)));
  checks.push(await checkTests(ctx("qa-testrunner")));
  checks.push(await checkAccessibility(ctx("accessibility-agent")));
  checks.push(await checkPerformance(ctx("performance-agent")));
  checks.push(await checkCodeReview(ctx("code-reviewer")));
  checks.push(await checkSecurity(ctx("security-reviewer")));
  checks.push(await checkObservability(ctx("observability-agent")));
} finally {
  await app.stop();
  await hub.close();
  await closeBrowser();
}

const green = checks.every((c) => c.passed);
const lines = [`## Agentic review (check only)`, "", green ? "All gates pass. A human reviews and merges." : "Some gates fail. Agents never merge; a human decides.", ""];
for (const c of checks) {
  lines.push(`### @${c.agent}${c.gate ? ` (gate ${c.gate})` : ""}: ${c.passed ? "pass" : "fail"}`, "", c.verdict, ...c.findings.map((f) => `- [${f.severity}] ${f.message}`), "");
}
writeFileSync(summaryFile, lines.join("\n"));
console.log(lines.join("\n"));
process.exit(green ? 0 : 1);
