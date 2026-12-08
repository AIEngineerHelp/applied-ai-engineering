// Unit tests for the deterministic parts of each agent's check (the browser parts run in the
// end-to-end run that writes results/offline.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { reviewLines } from "../lib/gates/code-review.ts";
import { ranges, result } from "../lib/gates/context.ts";
import { vitalsFindings, type VitalsReport } from "../lib/gates/performance.ts";
import { entropy, findSecret, mask, scanSinks } from "../lib/gates/security.ts";
import { FIXTURES_DIR, SAMPLE_APP_DIR } from "../lib/paths.ts";
import { loadGroundTruth, score } from "../lib/scoring.ts";
import { diffContracts } from "../lib/specialists/api-contract.ts";
import { explain, parseQueries } from "../lib/specialists/database.ts";
import { reviewService } from "../lib/specialists/infrastructure.ts";
import { checkManifest, smallestControl } from "../lib/specialists/mobile.ts";
import { routeBlocks } from "../lib/specialists/observability.ts";
import type { AgentCheck } from "../lib/types.ts";
import { parse } from "yaml";

const read = (...p: string[]) => readFileSync(join(...p), "utf8");
const lines = (text: string) => text.split("\n").map((t, i) => ({ n: i + 1, text: t }));

test("code review flags swallowed errors and leftovers, only in code", () => {
  const found = reviewLines("public/app.js", lines("try { a() } catch {}\nconsole.log(x)\nif (a == b) {}\n// TODO later\nif (a === b) {}"));
  assert.deepEqual(found.map((f) => f.rule).sort(), ["debug-console", "empty-catch", "loose-equality", "todo"]);
  assert.deepEqual(reviewLines("tests/a.test.ts", lines("catch {}")), []);
  assert.deepEqual(reviewLines("src/a.ts", lines("const ok = a !== b && c === d; const f = () => 1;")), []);
});

test("secret scan needs a secret-like name and a high-entropy value", () => {
  assert.equal(findSecret('const LOYALTY_API_KEY = "fhl_live_7c2e91b04d5a83f6e1c09b27d4a85e3f";')?.name, "LOYALTY_API_KEY");
  assert.equal(findSecret('const API_KEY = "aaaaaaaaaaaaaaaaaaaaaaaa";'), null, "low entropy");
  assert.equal(findSecret('const NAME = "fhl_live_7c2e91b04d5a83f6e1c09b27d4a85e3f";'), null, "not a secret name");
  assert.equal(findSecret("const LOYALTY_API_KEY = process.env.LOYALTY_API_KEY;"), null);
  assert.ok(entropy("abcdefgh") > entropy("aaaaaaab"));
  assert.equal(mask("fhl_live_7c2e91b04d5a83f6e1c09b27d4a85e3f"), "fhl_li…3f (41 chars)");
});

test("injection sinks: data into HTML is flagged, constants are not", () => {
  assert.equal(scanSinks("a.js", lines("list.innerHTML = holds")).length, 1);
  assert.equal(scanSinks("a.js", lines("el.innerHTML = `<p>${note}</p>`;")).length, 1);
  assert.equal(scanSinks("a.js", lines('close.insertAdjacentHTML("beforeend", CLOSE_ICON);')).length, 0);
  assert.equal(scanSinks("a.ts", lines('db.query("SELECT * FROM holds WHERE email = \'" + email)')).map((f) => f.rule)[0], "sql-concat");
  assert.equal(scanSinks("a.js", lines("eval(code)"))[0].rule, "code-eval");
  assert.equal(scanSinks("a.js", lines("node.textContent = note;")).length, 0);
});

test("the API contract diff finds removed properties and new required parameters", () => {
  const before = JSON.parse(read(SAMPLE_APP_DIR, "contracts/openapi.json"));
  const after = JSON.parse(read(FIXTURES_DIR, "prs/FH-103/files/contracts/openapi.json"));
  assert.deepEqual(diffContracts(before, after), [{ where: "StoreStock.stockLevel", change: "property removed" }]);
  assert.deepEqual(diffContracts(before, before), []);
  const required = structuredClone(before);
  required.paths["/api/stock/{sku}"].get.parameters = [{ name: "store", required: true }];
  assert.match(diffContracts(before, required)[0].change, /new required parameter store/);
});

test("query plans show which queries need an index", () => {
  const base = explain(read(SAMPLE_APP_DIR, "src/db/schema.sql"), parseQueries(read(SAMPLE_APP_DIR, "src/db/queries.sql")));
  assert.deepEqual(base.map((p) => p.problem), [null, null]);
  const holds = explain(read(FIXTURES_DIR, "prs/FH-102/files/src/db/schema.sql"), parseQueries(read(FIXTURES_DIR, "prs/FH-102/files/src/db/queries.sql")));
  assert.match(holds.find((p) => p.query === "holds_for_customer")!.problem!, /SCAN holds/);
  const fixed = explain(`${read(FIXTURES_DIR, "prs/FH-102/files/src/db/schema.sql")}\nCREATE INDEX i ON holds (customer_email, created_at);`, parseQueries(read(FIXTURES_DIR, "prs/FH-102/files/src/db/queries.sql")));
  assert.equal(fixed.find((p) => p.query === "holds_for_customer")!.problem, null);
});

test("observability finds routes without a span", () => {
  assert.deepEqual(routeBlocks(read(SAMPLE_APP_DIR, "src/api.ts")).map((r) => r.name), ["products.search", "products.get", "stock.get"]);
  const pr = routeBlocks(read(FIXTURES_DIR, "prs/FH-102/files/src/api.ts"));
  assert.deepEqual(pr.filter((r) => !r.body.includes("withSpan(")).map((r) => r.name), ["holds.create", "holds.list"]);
});

test("infrastructure and mobile rules", () => {
  assert.deepEqual(reviewService(parse(read(SAMPLE_APP_DIR, "infra/service.yaml"))), []);
  assert.deepEqual(reviewService({ env: [{ name: "API_TOKEN", value: "x" }] }), ["no health check", "no CPU or memory limit", "API_TOKEN has a literal value; use secretRef"]);
  assert.deepEqual(checkManifest(JSON.parse(read(SAMPLE_APP_DIR, "mobile/manifest.webmanifest"))), []);
  assert.deepEqual(checkManifest({ name: "x" }).length, 4);
  assert.equal(smallestControl(read(SAMPLE_APP_DIR, "public/styles.css")), 44);
  assert.equal(smallestControl("button { min-height: 30px }"), 30);
});

test("Web Vitals thresholds decide the performance findings", () => {
  const v = (lcpMs: number, inpMs: number | null, cls: number) => ({ lcpMs, inpMs, cls, runs: [], lcpElement: "h1", shiftTarget: "#promo", inpTarget: "button", blocking: ["/vendor/x.js"], interaction: "Quick view" }) as VitalsReport;
  assert.deepEqual(vitalsFindings(v(2830, 376, 0.152)).map((f) => f.rule), ["lcp", "cls", "inp"]);
  assert.deepEqual(vitalsFindings(v(2500, 200, 0.1)), []);
  assert.deepEqual(vitalsFindings(v(100, null, 0)), []);
  assert.match(vitalsFindings(v(3000, null, 0))[0].evidence!, /Render-blocking script/);
});

test("scoring counts caught, fixed and false alarms against the ground truth", () => {
  const truth = loadGroundTruth("FH-103");
  const check = (agent: string, rule: string, file?: string): AgentCheck => ({ agent, gate: null, passed: false, durationMs: 0, verdict: "", findings: [{ agent, rule, severity: "medium", message: rule, file }] });
  const found = [check("api-contract-agent", "breaking-change", "contracts/openapi.json"), check("code-reviewer", "empty-catch", "public/app.js"), check("code-reviewer", "todo", "public/app.js")];
  const s = score(truth, found, [check("code-reviewer", "empty-catch", "public/app.js")]);
  assert.equal(s.planted, 4);
  assert.equal(s.caught, 2);
  assert.equal(s.fixed, 1);
  assert.deepEqual(s.falseAlarms.map((f) => f.rule), ["todo"]);
  assert.equal(ranges([19, 20, 21, 25]), "19-21, 25");
});

test("a secret removed from the code but still in pushed history is not fixed, and keeps gate 5 red", () => {
  const truth = loadGroundTruth("FH-102");
  const sec = (rule: string, extra: Partial<AgentCheck["findings"][number]> = {}) => ({ agent: "security-reviewer", rule, severity: "critical" as const, message: rule, file: "src/loyalty.ts", ...extra });
  const found: AgentCheck[] = [{ agent: "security-reviewer", gate: 5, passed: false, durationMs: 0, verdict: "", findings: [sec("hardcoded-secret")] }];
  const historyNote = sec("secret-in-history", { severity: "info", file: undefined, needsHuman: true });
  const after = [result("security-reviewer", 5, performance.now(), [historyNote], "")];
  assert.equal(after[0].passed, false, "a needs-a-human note keeps the gate red");
  const s = score(truth, found, after);
  const item = s.items.find((i) => i.id === "FH-102-sec-secret")!;
  assert.equal(item.fixed, false);
  assert.equal(item.rotationPending, true);
  assert.equal(s.rotationPending, 1);
  assert.equal(result("security-reviewer", 5, performance.now(), [{ ...historyNote, needsHuman: undefined }], "").passed, true, "plain info notes do not block");
  assert.equal(score(truth, found, []).items.find((i) => i.id === "FH-102-sec-secret")!.fixed, true, "removed with no trace in history counts as fixed");
});
