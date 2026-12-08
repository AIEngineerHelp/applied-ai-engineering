// Gate 1 (qa-testrunner): run the unit tests with coverage, then report lines the pull request
// added that no test runs (diff coverage). Uses Node's own test runner and type stripping, so the
// coverage line numbers match the source exactly.
import { spawn } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { addedLines } from "../git.ts";
import type { Finding } from "../types.ts";
import { getBrowser } from "../browser.ts";
import { ranges, result, type CheckContext } from "./context.ts";
import { childEnv } from "../child-env.ts";

export interface TestRun {
  passed: number;
  failed: number;
  failures: string[];
  uncovered: Map<string, number[]>;
  output: string;
}

export async function runTests(work: string): Promise<TestRun> {
  const lcov = join(work, ".lcov.info");
  const args = [
    "--experimental-strip-types",
    "--no-warnings",
    "--test",
    "--experimental-test-coverage",
    "--test-coverage-include=src/**",
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    "--test-reporter=lcov",
    `--test-reporter-destination=${lcov}`,
    "tests/*.test.ts",
  ];
  const output = await new Promise<string>((resolve) => {
    const child = spawn(process.execPath, args, { cwd: work, env: childEnv({ LOG_SPANS: "0" }) });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    const timer = setTimeout(() => child.kill(), 120_000);
    child.on("close", () => {
      clearTimeout(timer);
      resolve(out);
    });
  });
  const passed = Number(/ℹ pass (\d+)/.exec(output)?.[1] ?? 0);
  const failed = Number(/ℹ fail (\d+)/.exec(output)?.[1] ?? 0);
  const failures = [...output.matchAll(/^\s*✖ (.+?) \(\d/gm)].map((m) => m[1]).filter((name, i, all) => all.indexOf(name) === i);
  const uncovered = new Map<string, number[]>();
  try {
    let file = "";
    for (const line of readFileSync(lcov, "utf8").split("\n")) {
      if (line.startsWith("SF:")) file = line.slice(3).replace(/^\.\//, "").replace(work + "/", "");
      const da = /^DA:(\d+),(\d+)/.exec(line);
      if (da && da[2] === "0") uncovered.set(file, [...(uncovered.get(file) ?? []), Number(da[1])]);
    }
    rmSync(lcov, { force: true });
  } catch {
    // No coverage file means the run failed before coverage; the failure count says why.
  }
  return { passed, failed, failures, uncovered, output };
}

export async function smokeJourney(url: string): Promise<string[]> {
  const browser = await getBrowser();
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("favicon")) errors.push(m.text());
  });
  try {
    await page.goto(url, { waitUntil: "load" });
    await page.locator("#results li").first().waitFor({ timeout: 10_000 });
    await page.fill("#q", "jacket");
    await page.click("#search button[type=submit]");
    await page.waitForTimeout(300);
    if ((await page.locator("#results li").count()) === 0) errors.push("searching for 'jacket' showed no products");
  } catch (error) {
    errors.push(`smoke journey failed: ${(error as Error).message.split("\n")[0]}`);
  } finally {
    await context.close();
  }
  return errors;
}

export async function checkTests(ctx: CheckContext) {
  const start = performance.now();
  const run = await runTests(ctx.work);
  const added = await addedLines(ctx.work, ctx.base);
  const findings: Finding[] = [];
  for (const name of run.failures) findings.push({ agent: "qa-testrunner", rule: "test-failure", severity: "high", message: `Test fails: ${name}` });
  if (run.passed + run.failed === 0) findings.push({ agent: "qa-testrunner", rule: "test-failure", severity: "high", message: "No tests ran", evidence: run.output.slice(-400) });
  for (const [file, lines] of run.uncovered) {
    const mine = lines.filter((l) => added.get(file)?.has(l));
    if (mine.length === 0) continue;
    findings.push({
      agent: "qa-testrunner",
      rule: "uncovered-lines",
      severity: "medium",
      file,
      line: mine[0],
      message: `${mine.length} line${mine.length === 1 ? "" : "s"} this pull request added ${mine.length === 1 ? "is" : "are"} never run by a test (${file}: ${ranges(mine)})`,
      evidence: readFileSync(join(ctx.work, file), "utf8").split("\n").slice(mine[0] - 1, mine[mine.length - 1]).join("\n"),
    });
  }
  const smoke = ctx.url ? await smokeJourney(ctx.url) : [];
  for (const error of smoke) findings.push({ agent: "qa-testrunner", rule: "smoke-failure", severity: "high", message: error });
  const verdict =
    findings.length === 0
      ? `All ${run.passed} tests pass and every line this pull request added is covered.`
      : `${run.passed} tests pass, ${run.failed} fail; ${findings.filter((f) => f.rule === "uncovered-lines").length} file(s) have new lines no test runs.`;
  return result("qa-testrunner", 1, start, findings, verdict, { passed: run.passed, failed: run.failed, smokeErrors: smoke.length });
}
