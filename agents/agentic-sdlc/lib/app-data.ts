// What the web app reads from disk: the recorded offline results, the agent pack and the mock MCP
// servers. Paths come from process.cwd() (the example folder) so they also work inside Next.js.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { parse } from "yaml";
import type { TicketRun } from "./orchestrator";
import type { AuditEvent, Finding } from "./types";

const ROOT = process.cwd();

export interface Results {
  generatedAt: string;
  mode: string;
  note: string;
  environment: { node: string; platform: string; chromium: string; perfRuns: number };
  totals: { planted: number; caught: number; fixed: number; rotationPending?: number; falseAlarms: number; controlFalseAlarms: number; usd: number; durationMs: number };
  tickets: (TicketRun & { audit: AuditEvent[] })[];
  control: { findings: Finding[]; checks: { agent: string; verdict: string }[] };
  template: { gaps: { missingFiles: string[]; missingJobs: string[]; presentJobs: string[] }; pr: number | null; branch: string | null; commit: string | null };
}

export function loadResults(): Results {
  return JSON.parse(readFileSync(join(ROOT, "results", "offline.json"), "utf8"));
}

export interface ShelfItem {
  id: string;
  name: string;
  description: string;
  path: string;
  content: string;
  badge?: string;
  meta?: string;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function frontmatter(text: string): Record<string, unknown> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  return m ? ((parse(m[1]) ?? {}) as Record<string, unknown>) : {};
}

export function loadShelves(): Record<"agents" | "skills" | "prompts" | "mcp", ShelfItem[]> {
  const pack = join(ROOT, "agent-pack");
  const item = (file: string, extra: (fm: Record<string, unknown>) => Partial<ShelfItem>): ShelfItem => {
    const content = readFileSync(file, "utf8");
    const fm = frontmatter(content);
    return { id: relative(ROOT, file), name: String(fm.name ?? ""), description: String(fm.description ?? ""), path: relative(ROOT, file), content, ...extra(fm) };
  };
  const agents = walk(join(pack, "agents"))
    .sort()
    .map((f) =>
      item(f, (fm) => {
        const servers = Object.keys((fm["mcp-servers"] ?? {}) as Record<string, unknown>);
        const provenance = String((fm.metadata as Record<string, string> | undefined)?.provenance ?? "");
        return {
          badge: provenance.startsWith("visible file name") ? "File name on the slide" : provenance.startsWith("named") ? "Named in the talk; file name inferred" : "From the talk's lessons",
          meta: `MCP: ${servers.join(", ") || "none"}`,
        };
      }),
    );
  const skills = walk(join(pack, "skills")).sort().map((f) => item(f, () => ({ badge: "Skill" })));
  const prompts = walk(join(pack, "prompts"))
    .sort()
    .map((f) => item(f, (fm) => ({ name: f.split("/").pop()!.replace(".prompt.md", ""), badge: `For @${fm.agent}` })));
  const mcpDescriptions: Record<string, string> = {
    atlassian: "Jira and Confluence, with the tool names from the requirements-agent slide. Fixture data.",
    github: "Local git: read files, search code, branches, commits, pull requests and comments. No merge tool.",
    "new-relic": "Pre-flight, golden metrics and deployment impact, named after New Relic's hosted MCP tools. Simulated telemetry.",
    figma: "Design tokens (get_variable_defs) for the associate app.",
  };
  const mcp = Object.entries(mcpDescriptions).map(([name, description]) => {
    const path = join("lib", "mcp", `${name}.ts`);
    return { id: path, name, description, path, content: readFileSync(join(ROOT, path), "utf8"), badge: "Mock MCP server", meta: "Official MCP TypeScript SDK" };
  });
  return { agents, skills, prompts, mcp };
}

export interface AgentCard {
  name: string;
  title: string;
  purpose: string;
  provenance: string;
  card: { trigger: string; input: string; action: string; output: string; handoff: string };
}

/** The five-question card from each agent file's body. */
export function loadAgentCards(): AgentCard[] {
  const dir = join(ROOT, "agent-pack", "agents");
  return readdirSync(dir)
    .sort()
    .map((file) => {
      const text = readFileSync(join(dir, file), "utf8");
      const fm = frontmatter(text);
      const body = text.replace(/^---[\s\S]*?\n---\n/, "");
      const row = (label: string) => new RegExp(`\\| ${label} \\| (.+) \\|`).exec(body)?.[1].replace(/`/g, "") ?? "";
      const lines = body.trim().split("\n");
      return {
        name: String(fm.name),
        title: lines[0].replace(/^# /, ""),
        purpose: lines[2] ?? "",
        provenance: String((fm.metadata as Record<string, string> | undefined)?.provenance ?? ""),
        card: { trigger: row("01 Trigger"), input: row("02 Input"), action: row("03 Action"), output: row("04 Output"), handoff: row("05 Handoff") },
      };
    });
}
