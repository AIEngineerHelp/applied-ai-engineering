import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FILENAME_PATTERN, isToolAllowed, loadAgents, MAX_BODY_CHARS, parseAgent, splitFrontmatter, validateAgent } from "../lib/agent-pack.ts";
import { AGENTS_DIR, PACK_DIR } from "../lib/paths.ts";
import { parse } from "yaml";

const agents = loadAgents();

// The 17 from the talk, plus the orchestrator and the comment-then-fix helper from its lessons.
const SEVENTEEN = [
  "product-planner",
  "requirements-agent",
  "spec-agent",
  "implementation-planner",
  "database-agent",
  "api-contract-agent",
  "mobile-agent",
  "infrastructure-agent",
  "test-author",
  "qa-testrunner",
  "accessibility-agent",
  "performance-agent",
  "code-reviewer",
  "security-reviewer",
  "observability-agent",
  "deployment-agent",
  "github-repo-template-helper",
];

test("the pack has the 17 specialists, the orchestrator and the fix helper", () => {
  const names = agents.map((a) => a.name).sort();
  assert.deepEqual(names, [...SEVENTEEN, "orchestrator-agent", "fix-helper"].sort());
});

for (const agent of agents) {
  test(`${agent.file} is a valid custom agent`, () => {
    assert.match(agent.file, FILENAME_PATTERN, "filename may only contain . - _ a-z A-Z 0-9");
    assert.ok(agent.description.length > 20, "description is required");
    assert.ok(agent.body.length < MAX_BODY_CHARS, "body is under 30,000 characters");
    assert.ok(agent.model, "model is set");
    assert.ok(agent.argumentHint, "argument-hint is set");
    assert.deepEqual(validateAgent(agent), []);
    for (const [server, config] of Object.entries(agent.mcpServers)) {
      assert.ok(Array.isArray(config.tools) && config.tools.length > 0, `${server} lists its allowed tools`);
      assert.ok(config.url || config.command, `${server} has a url or a command`);
    }
    for (const section of ["## What this agent can do", "## What this agent cannot do", "## The card", "## Labelled commits"]) assert.ok(agent.body.includes(section), `body has "${section}"`);
    for (const row of ["01 Trigger", "02 Input", "03 Action", "04 Output", "05 Handoff"]) assert.ok(agent.body.includes(row), `card has ${row}`);
  });
}

test("every server/tool entry in tools is on that server's allow-list", () => {
  for (const agent of agents) {
    for (const entry of agent.tools.filter((t) => t.includes("/") && !t.endsWith("/*"))) {
      const [server, tool] = entry.split("/");
      assert.ok(isToolAllowed(agent, server, tool), `${agent.name}: ${entry}`);
    }
  }
});

test("no agent can merge or approve a pull request", () => {
  const forbidden = ["merge_pull_request", "update_pull_request_branch", "create_pull_request_review", "submit_pending_pull_request_review"];
  for (const agent of agents) {
    for (const [server, config] of Object.entries(agent.mcpServers)) {
      for (const tool of forbidden) assert.ok(!config.tools.includes(tool), `${agent.name} lists ${server}/${tool}`);
      assert.ok(!(server === "github" && config.tools.includes("*")), `${agent.name} must not get every GitHub tool`);
    }
    assert.ok(agent.body.includes("Never approve or merge"), `${agent.name} states it never approves or merges`);
  }
});

test("the requirements agent keeps the frontmatter shape shown on the slide", () => {
  const raw = readFileSync(join(AGENTS_DIR, "requirements.agent.md"), "utf8");
  const data = parse(splitFrontmatter(raw).frontmatter);
  assert.equal(data.name, "requirements-agent");
  assert.match(data.description, /spec-template\.md structure EXACTLY/);
  assert.equal(data["argument-hint"], "Create spec from template - NO custom sections");
  assert.equal(data.model, "GPT-5.4");
  assert.equal(data["mcp-servers"].atlassian.url, "https://mcp.atlassian.com/v1/sse");
  assert.deepEqual(data["mcp-servers"].atlassian.tools, [
    "createConfluencePage",
    "getConfluencePage",
    "updateConfluencePage",
    "getConfluenceSpaces",
    "searchJiraIssuesUsingJql",
    "createJiraIssue",
    "updateJiraIssue",
  ]);
  assert.deepEqual(data["mcp-servers"].github.tools.slice(0, 3), ["push_files", "get_file_contents", "search_code"]);
});

test("validation catches the mistakes it is meant to catch", () => {
  const bad = parseAgent(
    "bad name.agent.md",
    `---\nname: x\ndescription: ''\nmcp-servers:\n  jira:\n    type: 'http'\n    tools: ["a"]\ntools: ["jira/b", "nope/c"]\n---\n${"x".repeat(MAX_BODY_CHARS + 1)}`,
  );
  const problems = validateAgent(bad).join("\n");
  assert.match(problems, /illegal filename/);
  assert.match(problems, /description is required/);
  assert.match(problems, /body is/);
  assert.match(problems, /remote but has no url/);
  assert.match(problems, /jira\/b is not on the jira allow-list/);
  assert.match(problems, /nope\/c names a server that is not declared/);
  assert.throws(() => parseAgent("a.agent.md", "no frontmatter"), /frontmatter/);
});

test("skills, the spec template, prompts, starter kit and the review workflow exist", () => {
  for (const skill of ["security", "accessibility", "performance", "observability"]) {
    const text = readFileSync(join(PACK_DIR, "skills", skill, "SKILL.md"), "utf8");
    assert.equal(parse(splitFrontmatter(text).frontmatter).name, skill);
  }
  const template = readFileSync(join(PACK_DIR, "templates", "spec-template.md"), "utf8");
  assert.match(template, /Requirements \(EARS\)/);
  assert.ok(readdirSync(join(PACK_DIR, "prompts")).every((f) => f.endsWith(".prompt.md")));
  const ci = parse(readFileSync(join(PACK_DIR, "starter-kit", ".github/workflows/ci.yml"), "utf8"));
  assert.deepEqual(Object.keys(ci.jobs), ["dependency-review", "test", "coverage", "new-relic-preflight"]);
  const review = readFileSync(join(PACK_DIR, "workflows", "agentic-review.yml"), "utf8");
  assert.match(review, /SHIPPED, NOT ENABLED/);
  assert.ok(parse(review).on.pull_request);
});
