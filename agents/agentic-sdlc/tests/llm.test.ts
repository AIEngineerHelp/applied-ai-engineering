// Live mode is never called in tests: a fake `generate` stands in for Gemini.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { draftSpecLive, followsTemplate } from "../lib/agents/planning.ts";
import { buildFixPrompt, liveFixer } from "../lib/fixes.ts";
import { BudgetExceededError, costOf, Llm, stripFence, type GenerateFn, type GenerateRequest } from "../lib/llm.ts";
import { readFileSync } from "node:fs";
import { FIXTURES_DIR } from "../lib/paths.ts";
import type { Ticket } from "../lib/types.ts";

const limits = { timeoutMs: 1000, maxAttempts: 3, initialBackoffMs: 1, maxCallsPerRun: 5, maxUsdPerRun: 1 };
const noSleep = async () => {};

function scripted(replies: (string | Error)[]): { fn: GenerateFn; calls: GenerateRequest[] } {
  const calls: GenerateRequest[] = [];
  const fn: GenerateFn = async (req) => {
    calls.push(req);
    const next = replies.shift();
    if (next instanceof Error) throw next;
    return { text: next ?? "", inputTokens: 1000, outputTokens: 200 };
  };
  return { fn, calls };
}

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

test("cost comes from token usage and the configured prices", () => {
  assert.equal(costOf("gemini-3.8-flash", 1_000_000, 1_000_000), 4.5);
  assert.equal(costOf("gemini-3.5-flash-lite", 1_000_000, 0), 0.3);
  assert.throws(() => costOf("unknown-model", 1, 1), /no price/);
});

test("retries rate limits and server errors, then succeeds", async () => {
  const { fn, calls } = scripted([httpError(429), httpError(503), "ok"]);
  const llm = new Llm(fn, limits, noSleep);
  const res = await llm.call({ model: "gemini-3.8-flash", system: "s", prompt: "p" });
  assert.equal(res.text, "ok");
  assert.equal(calls.length, 3);
  assert.equal(llm.usage.calls, 1);
  assert.equal(llm.usage.usd, costOf("gemini-3.8-flash", 1000, 200));
});

test("does not retry client errors, and gives up after the attempt limit", async () => {
  const bad = scripted([httpError(400), "never"]);
  await assert.rejects(() => new Llm(bad.fn, limits, noSleep).call({ model: "gemini-3.8-flash", system: "", prompt: "" }), /HTTP 400/);
  assert.equal(bad.calls.length, 1);
  const flaky = scripted([httpError(500), httpError(500), httpError(500), "late"]);
  await assert.rejects(() => new Llm(flaky.fn, limits, noSleep).call({ model: "gemini-3.8-flash", system: "", prompt: "" }), /HTTP 500/);
  assert.equal(flaky.calls.length, 3);
});

test("a call that runs past its timeout is not retried (it would only time out again)", async () => {
  for (const name of ["TimeoutError", "AbortError"]) {
    const timeout = Object.assign(new Error("This operation was aborted"), { name });
    const { fn, calls } = scripted([timeout, "ok"]);
    await assert.rejects(() => new Llm(fn, limits, noSleep).call({ model: "gemini-3.8-flash", system: "", prompt: "" }), /aborted/);
    assert.equal(calls.length, 1, name);
  }
});

test("the run budget stops further calls", async () => {
  const { fn } = scripted(Array(10).fill("ok"));
  const llm = new Llm(fn, { ...limits, maxCallsPerRun: 2 }, noSleep);
  await llm.call({ model: "gemini-3.5-flash-lite", system: "", prompt: "" });
  await llm.call({ model: "gemini-3.5-flash-lite", system: "", prompt: "" });
  await assert.rejects(() => llm.call({ model: "gemini-3.5-flash-lite", system: "", prompt: "" }), BudgetExceededError);
});

test("JSON replies are parsed, with or without a code fence", async () => {
  assert.equal(stripFence('```json\n{"a":1}\n```'), '{"a":1}');
  const { fn } = scripted(['```json\n{"edits":[]}\n```']);
  const res = await new Llm(fn, limits, noSleep).call({ model: "gemini-3.8-flash", system: "", prompt: "", schema: { type: "object" } });
  assert.deepEqual(res.json, { edits: [] });
});

test("the live fixer uses the agent file as the system prompt and labels the commit", async () => {
  const work = mkdtempSync(join(tmpdir(), "fixer-"));
  writeFileSync(join(work, "a.js"), "list.innerHTML = notes;\n");
  const reply = JSON.stringify({ edits: [{ file: "a.js", old: "list.innerHTML = notes;", new: "list.textContent = notes;" }], commitMessage: "Render notes as text", summary: "Notes are text now." });
  const { fn, calls } = scripted([reply]);
  const fixer = liveFixer(new Llm(fn, limits, noSleep), ["a.js"]);
  const plan = await fixer.propose("security-reviewer", [{ agent: "security-reviewer", rule: "xss-sink", severity: "high", message: "innerHTML", file: "a.js" }], work);
  assert.equal(plan?.commitMessage, "@security-reviewer: Render notes as text");
  assert.match(calls[0].system, /# Security reviewer/);
  assert.equal(calls[0].model, "gemini-3.8-flash");
  assert.match(calls[0].prompt, /--- a\.js\nlist\.innerHTML = notes;/);
  assert.match(buildFixPrompt("x", [], {}), /appear exactly once/);
});

test("the live requirements agent screens with the cheap model, and is asked again when it changes the template's sections", async () => {
  const ticket = (JSON.parse(readFileSync(join(FIXTURES_DIR, "jira", "issues.json"), "utf8")) as Ticket[])[1];
  const good = [
    "# Spec: x",
    "## 1. Summary",
    "s",
    "## 2. Source",
    "## 3. Requirements (EARS)",
    "| ID | Pattern | Requirement |",
    "| --- | --- | --- |",
    "| REQ-1 | Event-driven | When a hold is placed, the associate app shall save it. |",
    "## 4. Non-functional requirements",
    "## 5. Dependencies",
    "## 6. Open questions",
    "1. Can customers see the note?",
    "## 7. Out of scope",
  ].join("\n");
  const { fn, calls } = scripted(['{"questions":["Can customers see the note?"]}', "# Spec\n## Overview\n", good]);
  const draft = await draftSpecLive(ticket, new Llm(fn, limits, noSleep));
  assert.equal(calls.length, 3);
  assert.equal(calls[0].model, "gemini-3.5-flash-lite", "the cheap model screens for ambiguity");
  assert.equal(calls[1].model, "gemini-3.8-flash");
  assert.match(calls[1].prompt, /include them under Open questions:\n- Can customers see the note\?/);
  assert.match(calls[2].prompt, /changed the template's sections/);
  assert.ok(followsTemplate(draft.markdown).ok);
  assert.equal(draft.requirements[0].id, "REQ-1");
  assert.deepEqual(draft.openQuestions, ["Can customers see the note?"]);
});
