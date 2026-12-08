// Loads and validates the agent pack: *.agent.md files with YAML frontmatter, as GitHub's
// custom agents use them. The same parsed definitions drive the runtime allow-lists.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { AGENTS_DIR } from "./paths.ts";

export interface McpServerConfig {
  type: string;
  url?: string;
  command?: string;
  args?: string[];
  headers?: Record<string, string>;
  env?: Record<string, string>;
  tools: string[];
}

export interface AgentDefinition {
  file: string;
  name: string;
  description: string;
  argumentHint?: string;
  model?: string;
  tools: string[];
  mcpServers: Record<string, McpServerConfig>;
  metadata: Record<string, string>;
  body: string;
  raw: string;
}

/** GitHub: "the filename may only contain the following characters: ., -, _, a-z, A-Z, 0-9". */
export const FILENAME_PATTERN = /^[A-Za-z0-9._-]+\.agent\.md$/;
export const MAX_BODY_CHARS = 30_000;
const REMOTE_TYPES = new Set(["http", "sse"]);
const LOCAL_TYPES = new Set(["local", "stdio"]);

export function splitFrontmatter(raw: string): { frontmatter: string; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!match) throw new Error("missing YAML frontmatter between --- lines");
  return { frontmatter: match[1], body: match[2] };
}

export function parseAgent(file: string, raw: string): AgentDefinition {
  const { frontmatter, body } = splitFrontmatter(raw);
  const data = (parse(frontmatter) ?? {}) as Record<string, unknown>;
  const tools = data.tools;
  return {
    file,
    name: String(data.name ?? file.replace(/\.agent\.md$/, "")),
    description: String(data.description ?? ""),
    argumentHint: data["argument-hint"] as string | undefined,
    model: data.model as string | undefined,
    tools: Array.isArray(tools) ? tools.map(String) : typeof tools === "string" ? tools.split(",").map((t) => t.trim()) : [],
    mcpServers: (data["mcp-servers"] ?? {}) as Record<string, McpServerConfig>,
    metadata: (data.metadata ?? {}) as Record<string, string>,
    body,
    raw,
  };
}

/** Returns a list of problems; empty means the file is valid. */
export function validateAgent(agent: AgentDefinition): string[] {
  const problems: string[] = [];
  if (!FILENAME_PATTERN.test(agent.file)) problems.push(`illegal filename ${agent.file}`);
  if (!agent.description.trim()) problems.push("description is required");
  if (!agent.name.trim()) problems.push("name is empty");
  if (agent.body.length > MAX_BODY_CHARS) problems.push(`body is ${agent.body.length} characters (max ${MAX_BODY_CHARS})`);
  for (const [server, config] of Object.entries(agent.mcpServers)) {
    if (!config || typeof config !== "object") {
      problems.push(`mcp-servers.${server} must be an object`);
      continue;
    }
    if (!Array.isArray(config.tools) || config.tools.length === 0) problems.push(`mcp-servers.${server}.tools must list the allowed tools`);
    if (REMOTE_TYPES.has(config.type)) {
      if (!config.url) problems.push(`mcp-servers.${server} is remote but has no url`);
    } else if (LOCAL_TYPES.has(config.type)) {
      if (!config.command) problems.push(`mcp-servers.${server} is local but has no command`);
    } else {
      problems.push(`mcp-servers.${server}.type "${config.type}" is not local, stdio, http or sse`);
    }
  }
  for (const tool of agent.tools) {
    const slash = tool.indexOf("/");
    if (slash < 0) continue;
    const server = tool.slice(0, slash);
    const name = tool.slice(slash + 1);
    const config = agent.mcpServers[server];
    if (!config) {
      problems.push(`tools entry ${tool} names a server that is not declared`);
      continue;
    }
    if (name !== "*" && !config.tools.includes("*") && !config.tools.includes(name)) problems.push(`tools entry ${tool} is not on the ${server} allow-list`);
  }
  return problems;
}

/** True when this agent may call `tool` on `server` (the runtime check behind the allow-list). */
export function isToolAllowed(agent: AgentDefinition, server: string, tool: string): boolean {
  const config = agent.mcpServers[server];
  if (!config) return false;
  const listed = config.tools.includes("*") || config.tools.includes(tool);
  const enabled = agent.tools.length === 0 || agent.tools.includes("*") || agent.tools.includes(`${server}/*`) || agent.tools.includes(`${server}/${tool}`);
  return listed && enabled;
}

let cache: AgentDefinition[] | null = null;

export function loadAgents(dir = AGENTS_DIR): AgentDefinition[] {
  if (dir === AGENTS_DIR && cache) return cache;
  const agents = readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((file) => parseAgent(file, readFileSync(join(dir, file), "utf8")));
  if (dir === AGENTS_DIR) cache = agents;
  return agents;
}

export function getAgent(name: string): AgentDefinition {
  const agent = loadAgents().find((a) => a.name === name);
  if (!agent) throw new Error(`no agent named ${name} in the pack`);
  return agent;
}
