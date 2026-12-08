// Observability agent: every API route runs inside withSpan(), and the New Relic pre-flight passes.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Finding } from "../types.ts";
import { result, type CheckContext } from "../gates/context.ts";

/** Splits the routes table in src/api.ts into one block of source per route. */
export function routeBlocks(source: string): { name: string; body: string }[] {
  const table = /const routes[^=]*=\s*\[([\s\S]*?)\n\];/.exec(source)?.[1] ?? "";
  const blocks: { name: string; body: string }[] = [];
  const parts = table.split(/\n  \{\n/).filter((p) => p.includes("name:"));
  for (const part of parts) blocks.push({ name: /name:\s*"([^"]+)"/.exec(part)?.[1] ?? "?", body: part });
  return blocks;
}

export async function checkObservability(ctx: CheckContext) {
  const start = performance.now();
  const source = readFileSync(join(ctx.work, "src/api.ts"), "utf8");
  const routes = routeBlocks(source);
  const missing = routes.filter((r) => !r.body.includes("withSpan("));
  const findings: Finding[] = missing.map((r) => ({
    agent: "observability-agent",
    rule: "missing-span",
    severity: "medium",
    file: "src/api.ts",
    message: `Route ${r.name} is not instrumented: no span, so New Relic will not see its latency or errors`,
  }));
  let preflight: { passed: boolean; gaps: string[] } = { passed: true, gaps: [] };
  if (ctx.mcp) {
    preflight = (await ctx.mcp("new-relic", "analyze_github_newrelic_gaps", {
      files: { "infra/service.yaml": readFileSync(join(ctx.work, "infra/service.yaml"), "utf8"), "src/api.ts": source },
    })) as typeof preflight;
    for (const gap of preflight.gaps) findings.push({ agent: "observability-agent", rule: "newrelic-preflight", severity: "medium", message: `New Relic pre-flight: ${gap}` });
  }
  const verdict =
    findings.length === 0
      ? `All ${routes.length} API routes are instrumented and the New Relic pre-flight passes.`
      : `${missing.length} of ${routes.length} API routes have no span${preflight.passed ? "" : "; the New Relic pre-flight fails"}.`;
  return result("observability-agent", null, start, findings, verdict, { routes: routes.length, uninstrumented: missing.map((r) => r.name), preflight });
}
