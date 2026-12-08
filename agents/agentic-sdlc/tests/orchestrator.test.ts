// The flow up to the first human gate, with real git, and the rules around the two gates.
// (The full flow with the browser gates runs in `npm run results`.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "../lib/git.ts";
import { runTicket, TicketRunner } from "../lib/orchestrator.ts";
import { RUNS_DIR } from "../lib/paths.ts";
import { createWorkspace, newRunId } from "../lib/workspace.ts";
import { Llm } from "../lib/llm.ts";
import { LLM_LIMITS } from "../lib/config.ts";
import { planInstall } from "../scripts/install-pack.ts";

test("rejecting the Spec Approval PR stops the run before anything is built", async () => {
  const gates: string[] = [];
  const run = await runTicket("FH-102", {
    ticket: "FH-102",
    decide: async (gate, info) => {
      gates.push(gate);
      assert.ok(info.openQuestions?.length, "the human sees the open questions");
      return { approved: false, by: "test reviewer", note: "Answer the TBD first" };
    },
  });
  assert.deepEqual(gates, ["spec"]);
  assert.equal(run.status, "spec-rejected");
  const work = join(RUNS_DIR, run.runId, "work");
  const branches = await git(work, ["branch", "--list"]);
  assert.match(branches, /sdd\/holds-with-notes/);
  assert.doesNotMatch(branches, /copilot\//, "no build without an approved spec");
  assert.equal(await git(work, ["log", "--format=%s", "-1", "origin/main"]), "chore: Fernhill Associate 1.4.0", "main is untouched");
  const sddLog = await git(work, ["log", "--format=%an|%s", "main..sdd/holds-with-notes"]);
  assert.match(sddLog, /requirements-agent\|feat: add spec for/);
  assert.match(sddLog, /spec-agent\|test: add acceptance tests/);
  assert.match(sddLog, /implementation-planner\|docs: add implementation plan/);
  const spec = await git(work, ["show", "sdd/holds-with-notes:sdd/holds-with-notes/spec.md"]);
  assert.match(spec, /## 6\. Open questions\n\n1\. The ticket leaves this open/);
  const audit = readFileSync(join(RUNS_DIR, run.runId, "audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const human = audit.filter((e) => e.actor.kind === "human");
  assert.deepEqual(human.map((e) => e.action), ["reject"]);
  assert.equal(human[0].detail.note, "Answer the TBD first");
  assert.ok(audit.some((e) => e.action === "mcp.call" && e.detail.tool === "createConfluencePage"));
  assert.equal(run.timeline.filter((s) => s.kind === "human").length, 1);
  assert.equal(run.usage.usd, 0);
});

test("only a human decision can merge", async () => {
  const ws = await createWorkspace(newRunId("test-merge"));
  const runner = new TicketRunner(ws, "FH-101", { ticket: "FH-101", decide: async () => ({ approved: true, by: "x" }) });
  await assert.rejects(() => runner.humanMerge("main", 1, { approved: false, by: "agent" }, "x"), /needs an approving human decision/);
  await runner.hub.close();
});

test("install-pack plans org and repo layouts and only adds the workflow when asked", () => {
  const target = mkdtempSync(join(tmpdir(), "pack-"));
  const org = planInstall(target, "org");
  assert.ok(org.some((p) => p.to === join(target, "agents", "requirements.agent.md")));
  assert.ok(!org.some((p) => p.to.includes("workflows")));
  const repo = planInstall(target, "repo", { workflow: true, starterKit: true });
  assert.ok(repo.some((p) => p.to === join(target, ".github", "agents", "security-reviewer.agent.md")));
  assert.ok(repo.some((p) => p.to === join(target, ".github", "workflows", "agentic-review.yml")));
  assert.ok(repo.some((p) => p.to === join(target, "AGENTS.md")));
  assert.equal(readdirSync(target).length, 0, "planning writes nothing");
  assert.ok(!existsSync(join(target, "agents")));
});

test("a bad model reply or a spent budget leaves the finding for the human instead of ending the run", async () => {
  const ws = await createWorkspace(newRunId("test-badreply"));
  const llm = new Llm(async () => ({ text: "this is not JSON", inputTokens: 10, outputTokens: 10 }), { ...LLM_LIMITS, maxCallsPerRun: 1, initialBackoffMs: 0 });
  const runner = new TicketRunner(ws, "FH-101", { ticket: "FH-101", live: true, llm, decide: async () => ({ approved: true, by: "x" }) });
  const finding = { agent: "code-reviewer", rule: "x", severity: "high" as const, message: "m" };
  try {
    assert.equal(await runner.propose("code-reviewer", [finding]), null, "malformed JSON -> no fix");
    assert.equal(runner.budgetExhausted, null);
    assert.equal(await runner.propose("security-reviewer", [finding]), null, "over budget -> no fix");
    assert.match(runner.budgetExhausted ?? "", /run budget reached/);
    assert.equal(await runner.propose("performance-agent", [finding]), null, "later agents skip the model");
    assert.equal(llm.usage.calls, 1);
    const audit = readFileSync(join(ws.dir, "audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((e) => e.action === "fix.propose");
    assert.equal(audit.length, 3);
    assert.ok(audit[0].detail.error);
    assert.ok(audit[2].detail.skipped);
  } finally {
    await runner.hub.close();
  }
});
