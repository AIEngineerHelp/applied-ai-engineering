import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import type { McpServer } from "@modelcontextprotocol/server";
import { createAtlassianServer, loadAtlassianFixtures, matchJql } from "../lib/mcp/atlassian.ts";
import { createFigmaServer } from "../lib/mcp/figma.ts";
import { createGithubServer, readPulls } from "../lib/mcp/github.ts";
import { McpHub, ToolNotAllowedError } from "../lib/mcp/hub.ts";
import { createNewRelicServer, preflight } from "../lib/mcp/new-relic.ts";
import { ROOT } from "../lib/paths.ts";
import { createWorkspace, newRunId } from "../lib/workspace.ts";

async function connect(server: McpServer) {
  const [c, s] = InMemoryTransport.createLinkedPair();
  await server.connect(s);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(c);
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { error: !!res.isError, data: res.isError ? res.content[0].text : JSON.parse(res.content[0].text) };
  };
  return { client, call };
}

test("atlassian: the slide's Jira and Confluence tools work on fixtures", async () => {
  const { client, call } = await connect(createAtlassianServer(loadAtlassianFixtures(), "test-agent"));
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  for (const n of ["searchJiraIssuesUsingJql", "createJiraIssue", "updateJiraIssue", "createConfluencePage", "getConfluencePage", "updateConfluencePage", "getConfluenceSpaces"]) assert.ok(names.includes(n), n);
  const todo = await call("searchJiraIssuesUsingJql", { jql: 'project = FH AND status = "To Do"' });
  assert.equal(todo.data.issues.length, 3);
  assert.equal((await call("searchJiraIssuesUsingJql", { jql: "key = FH-102" })).data.issues[0].summary, "Hold a product for a customer, with a note");
  const created = await call("createJiraIssue", { projectKey: "FH", summary: "Follow-up", description: "From telemetry" });
  assert.equal(created.data.key, "FH-104");
  const updated = await call("updateJiraIssue", { issueIdOrKey: "FH-101", comment: "question", fields: { rank: 1 } });
  assert.equal(updated.data.comments, 1);
  const page = await call("createConfluencePage", { spaceId: "ASSOC", title: "Spec", body: "x" });
  assert.equal((await call("getConfluencePage", { pageId: page.data.id })).data.title, "Spec");
  assert.equal((await call("createConfluencePage", { spaceId: "NOPE", title: "x", body: "x" })).error, true);
  await client.close();
});

test("atlassian: the JQL subset", () => {
  const issue = loadAtlassianFixtures().issues[0];
  assert.ok(matchJql(issue, "key = FH-101"));
  assert.ok(matchJql(issue, 'project = FH AND labels = "endless-aisle"'));
  assert.ok(!matchJql(issue, "status != 'To Do'"));
  assert.ok(matchJql(issue, "key in (FH-101, FH-103)"));
});

test("new-relic: pre-flight, golden metrics and deployment impact (simulated)", async () => {
  const { client, call } = await connect(createNewRelicServer());
  assert.deepEqual(preflight({ "infra/service.yaml": "NEW_RELIC_APP_NAME\n  - name: NEW_RELIC_LICENSE_KEY\n    secretRef: x" }), { passed: true, gaps: [] });
  assert.equal(preflight({ "infra/service.yaml": "" }).gaps.length, 2);
  const golden = await call("analyze_golden_metrics", { entity_name: "fernhill-associate" });
  assert.equal(golden.data["stock.get"].p75Ms, 212);
  const impact = await call("analyze_deployment_impact", { entity_name: "fernhill-associate", deployment: "FH-102" });
  assert.match(impact.data.followUp.summary, /trim spaces/);
  assert.equal((await call("execute_nrql_query", { nrql: "SELECT * FROM PageViewTiming WHERE feature = 'FH-101'" })).data.results[0].inpP75Ms, 168);
  await client.close();
});

test("figma: design tokens", async () => {
  const { client, call } = await connect(createFigmaServer());
  assert.equal((await call("get_variable_defs", { nodeId: "associate-app" })).data["size/touch-target"], "44px");
  assert.equal((await call("get_variable_defs", { nodeId: "nope" })).error, true);
  await client.close();
});

test("github: local git operations, and there is no merge tool", async () => {
  const ws = await createWorkspace(newRunId("test-github"));
  const pullsFile = join(ws.dir, "pulls.json");
  const { client, call } = await connect(createGithubServer({ work: ws.work, pullsFile, actor: "spec-agent" }));
  const tools = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(!tools.some((t) => /merge/.test(t)), "agents get no way to merge");
  assert.match((await call("get_file_contents", { path: "src/api.ts" })).data.content, /withSpan/);
  assert.ok((await call("search_code", { query: "stockLevel" })).data.items.some((i: { path: string }) => i.path === "src/inventory.ts"));
  await call("create_branch", { branch: "sdd/x" });
  const pushed = await call("push_files", { branch: "sdd/x", message: "test: add file", files: [{ path: "sdd/x/spec.md", content: "# Spec" }] });
  assert.match(pushed.data.sha, /^[0-9a-f]{7,}$/);
  const pr = await call("create_pull_request", { title: "Spec", head: "sdd/x", base: "main" });
  await call("add_issue_comment", { issue_number: pr.data.number, body: "hello" });
  const pulls = readPulls(pullsFile);
  assert.equal(pulls[0].comments[0].author, "spec-agent");
  assert.equal(pulls[0].state, "open");
  await client.close();
});

test("hub: each agent may call only the tools on its allow-list, and every call is recorded", async () => {
  const ws = await createWorkspace(newRunId("test-hub"));
  const seen: string[] = [];
  const hub = new McpHub({ work: ws.work, pullsFile: join(ws.dir, "pulls.json"), onCall: (c) => seen.push(`${c.agent}:${c.tool}:${c.ok}`) });
  const req = hub.forAgent("requirements-agent");
  const res = (await req("atlassian", "searchJiraIssuesUsingJql", { jql: "key = FH-101" })) as { issues: unknown[] };
  assert.equal(res.issues.length, 1);
  await assert.rejects(() => req("new-relic", "execute_nrql_query", { nrql: "x" }), ToolNotAllowedError);
  await assert.rejects(() => hub.forAgent("code-reviewer")("github", "create_pull_request", { title: "x", head: "a", base: "main" }), ToolNotAllowedError);
  await assert.rejects(() => hub.forAgent("deployment-agent")("github", "push_files", { branch: "main", message: "x", files: [] }), ToolNotAllowedError);
  assert.deepEqual(seen, ["requirements-agent:searchJiraIssuesUsingJql:true", "requirements-agent:execute_nrql_query:false", "code-reviewer:create_pull_request:false", "deployment-agent:push_files:false"]);
  await hub.close();
});

test("stdio: a mock server runs as a real process over stdio", async () => {
  const client = new Client({ name: "stdio-test", version: "1.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: ["--import=tsx", join(ROOT, "scripts", "mcp-server.ts"), "figma"], cwd: ROOT, stderr: "ignore" }));
  const res = (await client.callTool({ name: "get_variable_defs", arguments: { nodeId: "associate-app" } })) as { content: { text: string }[] };
  assert.equal(JSON.parse(res.content[0].text)["color/accent"], "#2f5d50");
  await client.close();
});
