import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { acceptanceTests, draftSpecOffline, findAmbiguities, followsTemplate, rankBacklog, toEars } from "../lib/agents/planning.ts";
import { findGaps, mergeWorkflow, recommendDeployment } from "../lib/agents/delivery.ts";
import { FIXTURES_DIR, SAMPLE_APP_DIR } from "../lib/paths.ts";
import { fixerFor, GATES, routeSpecialists } from "../lib/routing.ts";
import { prFixtureFiles } from "../lib/workspace.ts";
import type { Ticket } from "../lib/types.ts";
import { parse } from "yaml";

const tickets = JSON.parse(readFileSync(join(FIXTURES_DIR, "jira", "issues.json"), "utf8")) as Ticket[];
const byKey = (k: string) => tickets.find((t) => t.key === k)!;
const run = (changed: string[]) => routeSpecialists(changed).filter((r) => r.run).map((r) => r.agent);

test("specialists are chosen only by the paths a pull request changes", () => {
  assert.deepEqual(run(["public/app.js", "README.md"]), []);
  assert.deepEqual(run(["src/db/schema.sql"]), ["database-agent"]);
  assert.deepEqual(run(["migrations/0002_holds.sql"]), ["database-agent"]);
  assert.deepEqual(run(["contracts/openapi.json"]), ["api-contract-agent"]);
  assert.deepEqual(run(["src/api.ts"]), ["api-contract-agent"]);
  assert.deepEqual(run(["mobile/manifest.webmanifest"]), ["mobile-agent"]);
  assert.deepEqual(run(["infra/service.yaml", "Dockerfile", ".github/workflows/ci.yml"]), ["infrastructure-agent"]);
  const decision = routeSpecialists(["src/db/queries.sql"]).find((d) => d.agent === "database-agent")!;
  assert.match(decision.reason, /src\/db\/queries\.sql/);
});

test("the three PR fixtures route to the specialists they need", () => {
  assert.deepEqual(run(prFixtureFiles("FH-101")), ["api-contract-agent"]);
  assert.deepEqual(run(prFixtureFiles("FH-102")), ["database-agent", "api-contract-agent", "infrastructure-agent"]);
  assert.deepEqual(run(prFixtureFiles("FH-103")), ["api-contract-agent", "mobile-agent"]);
});

test("the five gates run in a fixed order with security last", () => {
  assert.deepEqual(GATES.map((g) => g.label), ["Tests", "Accessibility", "Performance", "Code review", "Security"]);
  assert.equal(GATES.at(-1)!.agent, "security-reviewer");
  assert.equal(fixerFor("qa-testrunner"), "test-author");
  assert.equal(fixerFor("database-agent"), "database-agent");
});

test("acceptance criteria become EARS requirements", () => {
  assert.deepEqual(toEars("When the associate taps Quick view, show the product"), { pattern: "Event-driven", text: "When the associate taps Quick view, the associate app shall show the product." });
  assert.equal(toEars("If the SKU is unknown, then reject the hold").pattern, "Unwanted behaviour");
  assert.equal(toEars("While offline, queue the hold").pattern, "State-driven");
  assert.equal(toEars("Where the customer is a member, keep it for seven days").pattern, "Optional feature");
  assert.deepEqual(toEars("The handheld app shall offer a shortcut"), { pattern: "Ubiquitous", text: "The handheld app shall offer a shortcut." });
  assert.equal(toEars("Show the winter sale banner").text, "The associate app shall show the winter sale banner.");
});

test("the requirements agent asks instead of guessing", () => {
  assert.deepEqual(findAmbiguities(byKey("FH-101")), []);
  const holds = findAmbiguities(byKey("FH-102"));
  assert.equal(holds.length, 2);
  assert.match(holds[0], /see the note on their confirmation email/);
  assert.match(holds[1], /TBD/);
  const stock = findAmbiguities(byKey("FH-103"));
  assert.ok(stock.some((q) => /How fast is fast enough/.test(q)));
  assert.ok(stock.some((q) => /old name keep working/.test(q)));
});

test("the offline spec copies the template's sections exactly", () => {
  for (const t of tickets) {
    const spec = draftSpecOffline(t);
    assert.ok(followsTemplate(spec.markdown).ok, t.key);
    assert.doesNotMatch(spec.markdown, /\{\{/);
    assert.equal(spec.requirements.length, t.acceptanceCriteria.length);
    assert.match(spec.verification, /^TEMPLATE VERIFICATION: loaded spec-template\.md, 7 sections$/);
    const tests = acceptanceTests(t, spec.requirements);
    assert.equal((tests.match(/^### TC-/gm) ?? []).length, t.acceptanceCriteria.length + 2);
  }
  assert.equal(followsTemplate("# Spec\n## 1. Summary\n## Extra\n").ok, false);
});

test("the product planner ranks by RICE and boosts areas production says are slow", () => {
  const ranked = rankBacklog(tickets, { "stock.get": { p75Ms: 212, errorRate: 0.002 }, "products.search": { p75Ms: 44, errorRate: 0 } });
  assert.deepEqual(ranked.map((r) => r.key), ["FH-101", "FH-103", "FH-102"]);
  assert.equal(ranked[0].rice, 480);
  assert.equal(ranked[1].boost, 1.25);
  assert.match(ranked[1].reason, /stock/);
});

test("the deployment agent recommends, by what changed", () => {
  assert.equal(recommendDeployment(["src/db/schema.sql", "public/holds.js"], 0).strategy, "Migrate, then canary");
  assert.equal(recommendDeployment(["contracts/openapi.json"], 0).strategy, "API first, then canary");
  assert.equal(recommendDeployment(["public/app.js"], 0).strategy, "Feature flag, one store first");
  assert.match(recommendDeployment(["public/app.js"], 2).why, /2 finding\(s\) still open/);
});

test("the template helper finds the CI gates the sample app is missing and keeps its own job", () => {
  const gaps = findGaps(SAMPLE_APP_DIR);
  assert.deepEqual(gaps.missingFiles, []);
  assert.deepEqual(gaps.missingJobs, ["dependency-review", "coverage", "new-relic-preflight"]);
  const merged = parse(mergeWorkflow(SAMPLE_APP_DIR, gaps.missingJobs));
  assert.deepEqual(Object.keys(merged.jobs), ["test", "dependency-review", "coverage", "new-relic-preflight"]);
});
