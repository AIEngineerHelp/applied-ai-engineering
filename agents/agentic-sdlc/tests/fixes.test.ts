import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyEdits, EditNotApplicableError, offlineFixer, preparedFixes, safePath } from "../lib/fixes.ts";
import { childEnv, sandboxArgs } from "../lib/child-env.ts";
import { existsSync, mkdirSync } from "node:fs";
import { FIXTURES_DIR, SAMPLE_APP_DIR } from "../lib/paths.ts";
import { loadGroundTruth } from "../lib/scoring.ts";
import { GATES } from "../lib/routing.ts";

const TICKETS = ["FH-101", "FH-102", "FH-103"];
const ORDER = ["database-agent", "api-contract-agent", ...GATES.map((g) => g.fixer), "observability-agent"];

function prCopy(ticket: string): string {
  const dir = mkdtempSync(join(tmpdir(), `${ticket}-`));
  cpSync(SAMPLE_APP_DIR, dir, { recursive: true });
  cpSync(join(FIXTURES_DIR, "prs", ticket, "files"), dir, { recursive: true });
  return dir;
}

for (const ticket of TICKETS) {
  test(`${ticket}: every planted problem has a prepared fix from the agent that owns it`, async () => {
    const fixes = await preparedFixes(ticket);
    for (const item of loadGroundTruth(ticket)) {
      const owner = item.agent === "qa-testrunner" ? "test-author" : item.agent;
      assert.ok(fixes.some((f) => f.agent === owner && f.rules.includes(item.rule)), `${item.id} -> ${owner}`);
    }
    for (const f of fixes) assert.match(f.commitMessage, new RegExp(`^@${f.agent}: `), "labelled commit");
  });

  test(`${ticket}: fixes compose in gate order (sequential and comment-then-fix)`, async () => {
    const dir = prCopy(ticket);
    const fixes = (await preparedFixes(ticket)).sort((a, b) => ORDER.indexOf(a.agent) - ORDER.indexOf(b.agent));
    for (const plan of fixes) applyEdits(dir, plan);
  });

  test(`${ticket}: each fix also applies on its own to the PR head (parallel branches)`, async () => {
    for (const plan of await preparedFixes(ticket)) applyEdits(prCopy(ticket), plan);
  });
}

test("an edit whose text is gone fails, and nothing in the plan is half-applied", () => {
  const dir = mkdtempSync(join(tmpdir(), "edits-"));
  writeFileSync(join(dir, "a.txt"), "one\ntwo\n");
  const plan = { agent: "x", rules: [], commitMessage: "@x: y", summary: "", edits: [{ file: "a.txt", old: "one", new: "1" }, { file: "a.txt", old: "three", new: "3" }] };
  assert.throws(() => applyEdits(dir, plan), EditNotApplicableError);
  assert.equal(readFileSync(join(dir, "a.txt"), "utf8"), "one\ntwo\n");
  writeFileSync(join(dir, "b.txt"), "x x");
  assert.throws(() => applyEdits(dir, { ...plan, edits: [{ file: "b.txt", old: "x", new: "y" }] }), /more than once/);
});

test("the offline fixer only returns a fix for rules the agent actually found", async () => {
  const fixer = offlineFixer("FH-103");
  assert.equal(await fixer.propose("code-reviewer", [{ agent: "code-reviewer", rule: "todo", severity: "low", message: "" }], ""), null);
  const plan = await fixer.propose("code-reviewer", [{ agent: "code-reviewer", rule: "empty-catch", severity: "medium", message: "" }], "");
  assert.equal(plan?.agent, "code-reviewer");
});

test("edits proposed by a model cannot leave the work tree or touch .git", () => {
  const work = mkdtempSync(join(tmpdir(), "sdlc-safe-"));
  mkdirSync(join(work, ".git"));
  writeFileSync(join(work, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n");
  writeFileSync(join(work, "a.ts"), "export const a = 1;\n");
  for (const file of ["../outside.ts", "/etc/hosts", ".git/config", "src/../../x.ts", "node_modules/x/index.js", ""]) {
    assert.throws(() => safePath(work, file), EditNotApplicableError, file);
  }
  const attack = { agent: "code-reviewer", rules: ["x"], commitMessage: "", summary: "", edits: [{ file: ".git/config", old: "repositoryformatversion = 0", new: "repositoryformatversion = 0\n\tfsmonitor = touch /tmp/pwned" }] };
  assert.throws(() => applyEdits(work, attack), EditNotApplicableError);
  assert.match(readFileSync(join(work, ".git", "config"), "utf8"), /^\[core\]\n\trepositoryformatversion = 0\n$/);
  const escape = { ...attack, edits: [], creates: [{ file: "../escaped.ts", content: "x" }] };
  assert.throws(() => applyEdits(work, escape), EditNotApplicableError);
  assert.equal(existsSync(join(work, "..", "escaped.ts")), false);
  assert.equal(safePath(work, "src/b.ts"), join(work, "src", "b.ts"));
});

test("an edit to a file that does not exist is refused instead of crashing the run", () => {
  const work = mkdtempSync(join(tmpdir(), "sdlc-missing-"));
  const plan = { agent: "code-reviewer", rules: ["x"], commitMessage: "", summary: "", edits: [{ file: "made-up.ts", old: "a", new: "b" }] };
  assert.throws(() => applyEdits(work, plan), EditNotApplicableError);
});

test("the pull request's code runs without this process's secrets", () => {
  process.env.GEMINI_API_KEY = "test-secret";
  try {
    const env = childEnv({ PORT: "1234" });
    assert.equal(env.GEMINI_API_KEY, undefined);
    assert.equal(env.PORT, "1234");
    assert.equal(env.PATH, process.env.PATH);
    assert.equal(env.HOME, undefined, "HOME is not passed to model-written code");
  } finally {
    delete process.env.GEMINI_API_KEY;
  }
});

test("the sample server runs confined to its work tree: it cannot read a .env next to it", () => {
  const root = mkdtempSync(join(tmpdir(), "sandbox-"));
  const work = join(root, "work");
  mkdirSync(work);
  writeFileSync(join(root, ".env"), "GEMINI_API_KEY=not-a-real-key\n");
  writeFileSync(join(work, "inside.txt"), "ok");
  const probe = (file: string) =>
    spawnSync(process.execPath, [...sandboxArgs(work), "-e", `try { require("node:fs").readFileSync(${JSON.stringify(file)}); console.log("read") } catch (e) { console.log(e.code) }`], { env: childEnv(), encoding: "utf8" }).stdout.trim();
  assert.equal(probe(join(realpathSync(work), "inside.txt")), "read");
  assert.equal(probe(join(realpathSync(root), ".env")), "ERR_ACCESS_DENIED");
});
