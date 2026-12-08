// Mock New Relic MCP server. Tool names follow New Relic's hosted MCP server tool reference
// (execute_nrql_query, analyze_golden_metrics, analyze_github_newrelic_gaps,
// analyze_deployment_impact). Answers come from simulated telemetry in fixtures/newrelic/.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { FIXTURES_DIR } from "../paths.ts";
import { fail, json } from "./util.ts";

export interface Telemetry {
  appName: string;
  golden: Record<string, { throughputRpm: number; p75Ms: number; errorRate: number }>;
  browser: Record<string, { inpP75Ms: number; lcpP75Ms: number; clsP75: number; note: string }>;
  followUps: Record<string, { summary: string; why: string }>;
}

export const loadTelemetry = (): Telemetry => JSON.parse(readFileSync(join(FIXTURES_DIR, "newrelic", "telemetry.json"), "utf8"));

/** The pre-flight: the service names its New Relic app and reads the licence key from a secret. */
export function preflight(files: Record<string, string>): { passed: boolean; gaps: string[] } {
  const service = files["infra/service.yaml"] ?? "";
  const gaps: string[] = [];
  if (!/NEW_RELIC_APP_NAME/.test(service)) gaps.push("NEW_RELIC_APP_NAME is not set in infra/service.yaml");
  if (!/NEW_RELIC_LICENSE_KEY\s*\n\s*secretRef:/.test(service)) gaps.push("NEW_RELIC_LICENSE_KEY does not come from a secret");
  if (files["src/api.ts"] !== undefined && !files["src/api.ts"].includes("telemetry.ts")) gaps.push("src/api.ts does not import the telemetry module");
  return { passed: gaps.length === 0, gaps };
}

export function createNewRelicServer(telemetry: Telemetry = loadTelemetry()) {
  const server = new McpServer({ name: "new-relic (mock)", version: "1.0.0" });
  server.registerTool(
    "execute_nrql_query",
    {
      description: "Run an NRQL query (mock: recognises the feature or transaction named in the query).",
      inputSchema: z.object({ account_id: z.number().optional(), nrql: z.string() }),
    },
    async ({ nrql }) => {
      const feature = Object.keys(telemetry.browser).find((k) => nrql.includes(k));
      if (feature) return json({ results: [telemetry.browser[feature]], simulated: true });
      const tx = Object.keys(telemetry.golden).find((k) => nrql.includes(k));
      if (tx) return json({ results: [telemetry.golden[tx]], simulated: true });
      return json({ results: [], simulated: true });
    },
  );
  server.registerTool(
    "analyze_golden_metrics",
    { description: "Throughput, latency and error rate for an app's transactions.", inputSchema: z.object({ entity_name: z.string(), transaction: z.string().optional() }) },
    async ({ entity_name, transaction }) => {
      if (entity_name !== telemetry.appName) return fail(`unknown entity ${entity_name}`);
      return json(transaction ? { [transaction]: telemetry.golden[transaction] ?? null } : telemetry.golden);
    },
  );
  server.registerTool(
    "analyze_github_newrelic_gaps",
    { description: "Check project files for missing New Relic instrumentation (the pre-flight).", inputSchema: z.object({ files: z.record(z.string(), z.string()) }) },
    async ({ files }) => json(preflight(files)),
  );
  server.registerTool(
    "analyze_deployment_impact",
    { description: "How a deployment changed an entity's performance (mock: by ticket key).", inputSchema: z.object({ entity_name: z.string(), deployment: z.string() }) },
    async ({ deployment }) => {
      const browser = telemetry.browser[deployment];
      return browser ? json({ deployment, browser, followUp: telemetry.followUps[deployment], simulated: true }) : fail(`no deployment ${deployment}`);
    },
  );
  return server;
}
