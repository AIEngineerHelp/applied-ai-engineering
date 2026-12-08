// Mock Figma MCP server: get_variable_defs returns the design tokens from fixtures/figma/.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { FIXTURES_DIR } from "../paths.ts";
import { fail, json } from "./util.ts";

export function createFigmaServer() {
  const tokens = JSON.parse(readFileSync(join(FIXTURES_DIR, "figma", "tokens.json"), "utf8")) as Record<string, Record<string, string>>;
  const server = new McpServer({ name: "figma (mock)", version: "1.0.0" });
  server.registerTool(
    "get_variable_defs",
    { description: "Design variables (tokens) used by a node.", inputSchema: z.object({ fileKey: z.string().optional(), nodeId: z.string() }) },
    async ({ nodeId }) => (tokens[nodeId] ? json(tokens[nodeId]) : fail(`node ${nodeId} not found`)),
  );
  server.registerTool(
    "get_design_context",
    { description: "A short description of a node's design.", inputSchema: z.object({ fileKey: z.string().optional(), nodeId: z.string() }) },
    async ({ nodeId }) => (tokens[nodeId] ? json({ nodeId, summary: "Associate app: warm paper, ink text, one forest-green accent, 44px controls.", tokens: tokens[nodeId] }) : fail(`node ${nodeId} not found`)),
  );
  return server;
}
