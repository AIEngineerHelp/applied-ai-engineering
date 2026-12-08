// Mock Atlassian MCP server: Jira and Confluence tools named as on the talk's requirements-agent
// slide (searchJiraIssuesUsingJql, createJiraIssue, updateJiraIssue, the Confluence page tools),
// plus getJiraIssue. State starts from fixtures/ and lives in memory (optionally saved to a file).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { FIXTURES_DIR } from "../paths.ts";
import type { Ticket } from "../types.ts";
import { fail, json } from "./util.ts";

export interface AtlassianState {
  issues: (Ticket & { comments: { author: string; body: string }[]; fields: Record<string, unknown> })[];
  spaces: { id: string; key: string; name: string }[];
  pages: { id: string; spaceId: string; title: string; body: string; version?: number }[];
}

export function loadAtlassianFixtures(): AtlassianState {
  const issues = JSON.parse(readFileSync(join(FIXTURES_DIR, "jira", "issues.json"), "utf8")) as Ticket[];
  const confluence = JSON.parse(readFileSync(join(FIXTURES_DIR, "confluence", "pages.json"), "utf8"));
  return { issues: issues.map((i) => ({ ...i, comments: [], fields: {} })), spaces: confluence.spaces, pages: confluence.pages };
}

/** A small JQL subset: `field = value` clauses joined by AND (key, project, status, priority, labels). */
export function matchJql(issue: AtlassianState["issues"][number], jql: string): boolean {
  const clauses = jql.split(/\s+AND\s+/i).map((c) => c.trim()).filter(Boolean);
  return clauses.every((clause) => {
    const m = /^(\w+)\s*(=|!=|in)\s*(.+)$/i.exec(clause);
    if (!m) return false;
    const field = m[1].toLowerCase();
    const op = m[2].toLowerCase();
    const values = m[3].replace(/^\(|\)$/g, "").split(",").map((v) => v.trim().replace(/^["']|["']$/g, "").toLowerCase());
    const actual =
      field === "key" ? [issue.key] : field === "project" ? [issue.key.split("-")[0]] : field === "status" ? [issue.status] : field === "priority" ? [issue.priority] : field === "labels" ? issue.labels : [];
    const hit = actual.some((a) => values.includes(a.toLowerCase()));
    return op === "!=" ? !hit : hit;
  });
}

export function createAtlassianServer(state: AtlassianState = loadAtlassianFixtures(), actor = "agent", saveTo?: string) {
  const server = new McpServer({ name: "atlassian (mock)", version: "1.0.0" });
  const save = () => saveTo && writeFileSync(saveTo, JSON.stringify(state, null, 2));
  const find = (key: string) => state.issues.find((i) => i.key === key);

  server.registerTool(
    "searchJiraIssuesUsingJql",
    { description: "Search Jira issues with JQL (subset: field = value joined by AND).", inputSchema: z.object({ cloudId: z.string().optional(), jql: z.string(), maxResults: z.number().optional() }) },
    async ({ jql, maxResults }) => json({ issues: state.issues.filter((i) => matchJql(i, jql)).slice(0, maxResults ?? 50) }),
  );
  server.registerTool(
    "getJiraIssue",
    { description: "Get one Jira issue by key.", inputSchema: z.object({ cloudId: z.string().optional(), issueIdOrKey: z.string() }) },
    async ({ issueIdOrKey }) => {
      const issue = find(issueIdOrKey);
      return issue ? json(issue) : fail(`issue ${issueIdOrKey} not found`);
    },
  );
  server.registerTool(
    "createJiraIssue",
    {
      description: "Create a Jira issue (a draft for a human to triage).",
      inputSchema: z.object({ cloudId: z.string().optional(), projectKey: z.string(), issueTypeName: z.string().optional(), summary: z.string(), description: z.string() }),
    },
    async ({ projectKey, summary, description }) => {
      const next = Math.max(...state.issues.filter((i) => i.key.startsWith(projectKey)).map((i) => Number(i.key.split("-")[1])), 100) + 1;
      const issue = {
        key: `${projectKey}-${next}`,
        summary,
        description,
        acceptanceCriteria: [],
        priority: "Medium" as const,
        status: "Needs triage",
        reporter: actor,
        labels: ["from-telemetry"],
        reach: 0,
        impact: 0,
        confidence: 0,
        effort: 0,
        slug: "",
        prTitle: "",
        comments: [],
        fields: {},
      };
      state.issues.push(issue);
      save();
      return json({ key: issue.key, status: issue.status });
    },
  );
  server.registerTool(
    "updateJiraIssue",
    {
      description: "Update fields on a Jira issue, or add a comment.",
      inputSchema: z.object({ cloudId: z.string().optional(), issueIdOrKey: z.string(), fields: z.record(z.string(), z.unknown()).optional(), comment: z.string().optional() }),
    },
    async ({ issueIdOrKey, fields, comment }) => {
      const issue = find(issueIdOrKey);
      if (!issue) return fail(`issue ${issueIdOrKey} not found`);
      Object.assign(issue.fields, fields ?? {});
      if (comment) issue.comments.push({ author: actor, body: comment });
      save();
      return json({ key: issue.key, fields: issue.fields, comments: issue.comments.length });
    },
  );
  server.registerTool("getConfluenceSpaces", { description: "List Confluence spaces.", inputSchema: z.object({ cloudId: z.string().optional() }) }, async () => json({ spaces: state.spaces }));
  server.registerTool(
    "getConfluencePage",
    { description: "Get a Confluence page by id.", inputSchema: z.object({ cloudId: z.string().optional(), pageId: z.string() }) },
    async ({ pageId }) => {
      const page = state.pages.find((p) => p.id === pageId);
      return page ? json(page) : fail(`page ${pageId} not found`);
    },
  );
  server.registerTool(
    "createConfluencePage",
    { description: "Create a Confluence page.", inputSchema: z.object({ cloudId: z.string().optional(), spaceId: z.string(), title: z.string(), body: z.string() }) },
    async ({ spaceId, title, body }) => {
      if (!state.spaces.some((s) => s.id === spaceId)) return fail(`space ${spaceId} not found`);
      const page = { id: String(1001 + state.pages.length), spaceId, title, body, version: 1 };
      state.pages.push(page);
      save();
      return json({ id: page.id, title });
    },
  );
  server.registerTool(
    "updateConfluencePage",
    { description: "Replace a Confluence page's body.", inputSchema: z.object({ cloudId: z.string().optional(), pageId: z.string(), title: z.string().optional(), body: z.string() }) },
    async ({ pageId, title, body }) => {
      const page = state.pages.find((p) => p.id === pageId);
      if (!page) return fail(`page ${pageId} not found`);
      page.body = body;
      if (title) page.title = title;
      page.version = (page.version ?? 1) + 1;
      save();
      return json({ id: page.id, version: page.version });
    },
  );
  return server;
}
