// npm run chaos            run every fault against the product and the naive baseline
// npm run results          the same, and write results/chaos.json (the console replays it)
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runChaosSuite } from "../lib/chaos-suite.ts";

const write = process.argv.includes("--write");
const started = Date.now();
console.log("chaos suite: 2 worker processes on a throwaway Postgres; scripted model, $0\n");
const report = await runChaosSuite();

const pad = (s: string, n: number) => (s.length >= n ? s : s + " ".repeat(n - s.length));
console.log(`\n${pad("scenario", 16)}${pad("product", 10)}${pad("dupes", 7)}${pad("redone", 8)}${pad("naive", 10)}${pad("dupes", 7)}${pad("redone", 8)}naive $`);
for (const s of report.scenarios) {
  console.log(
    `${pad(s.id, 16)}${pad(s.product.outcome, 10)}${pad(String(s.product.duplicateSideEffects), 7)}${pad(String(s.product.stepsRedone), 8)}${pad(s.naive.outcome, 10)}${pad(String(s.naive.duplicateSideEffects), 7)}${pad(String(s.naive.stepsRedone), 8)}${s.naive.usd.toFixed(4)}`,
  );
}
const productCorrect = report.scenarios.filter((s) => s.product.outcome === "correct").length;
console.log(`\nproduct correct in ${productCorrect} of ${report.scenarios.length}; naive correct in ${report.scenarios.filter((s) => s.naive.outcome === "correct").length}. ${((Date.now() - started) / 1000).toFixed(0)} s`);

if (write) {
  mkdirSync(join(process.cwd(), "results"), { recursive: true });
  writeFileSync(join(process.cwd(), "results", "chaos.json"), JSON.stringify(report, null, 2) + "\n");
  console.log("wrote results/chaos.json");
}
// Exit naturally (process.exit would skip the embedded Postgres shutdown hooks).
process.exitCode = productCorrect === report.scenarios.length ? 0 : 1;
