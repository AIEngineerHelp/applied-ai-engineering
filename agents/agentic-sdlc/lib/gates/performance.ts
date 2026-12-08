// Gate 3 (performance-agent): Core Web Vitals measured in Chromium with Google's web-vitals
// library (attribution build). Median of several fresh page loads; INP comes from one scripted
// click, so it is a lab proxy for field INP.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { getBrowser } from "../browser.ts";
import { PERF_RUNS, VITALS_THRESHOLDS } from "../config.ts";
import type { Finding, Vitals } from "../types.ts";
import { result, type CheckContext } from "./context.ts";

const require = createRequire(import.meta.url);
let webVitalsSource: string | null = null;
function webVitals(): string {
  // The IIFE build is not in the package's exports map, so locate it next to the exported UMD build.
  webVitalsSource ??= readFileSync(join(dirname(require.resolve("web-vitals/attribution")), "web-vitals.attribution.iife.js"), "utf8");
  return webVitalsSource;
}

const COLLECT = `
  window.__vitals = { lcp: 0, cls: 0, inp: null, lcpElement: "", shiftTarget: "", inpTarget: "", blocking: [] };
  const opts = { reportAllChanges: true };
  webVitals.onLCP((m) => { window.__vitals.lcp = m.value; window.__vitals.lcpElement = m.attribution?.target || ""; }, opts);
  webVitals.onCLS((m) => { window.__vitals.cls = m.value; window.__vitals.shiftTarget = m.attribution?.largestShiftTarget || ""; }, opts);
  webVitals.onINP((m) => { window.__vitals.inp = m.value; window.__vitals.inpTarget = m.attribution?.interactionTarget || ""; }, { ...opts, durationThreshold: 16 });
`;

interface RawVitals {
  lcp: number;
  cls: number;
  inp: number | null;
  lcpElement: string;
  shiftTarget: string;
  inpTarget: string;
}

interface Sample extends Vitals {
  lcpElement: string;
  shiftTarget: string;
  inpTarget: string;
  blocking: string[];
  interaction: string;
}

async function measureOnce(url: string): Promise<Sample> {
  const browser = await getBrowser();
  const context = await browser.newContext({ bypassCSP: true, viewport: { width: 1280, height: 800 } });
  await context.addInitScript({ content: `${webVitals()}\n${COLLECT}` });
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: "load" });
    await page.locator("#results li").first().waitFor({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    const blocking = await page.evaluate(() =>
      [...document.querySelectorAll("head script[src]")]
        .filter((s) => !s.hasAttribute("defer") && !s.hasAttribute("async") && s.getAttribute("type") !== "module")
        .map((s) => s.getAttribute("src") ?? ""),
    );
    const name = (await page.getByRole("button", { name: "Quick view" }).count()) > 0 ? "Quick view" : "Check stock";
    await page.getByRole("button", { name }).first().click();
    await page.waitForTimeout(900);
    const v = await page.evaluate(() => (window as unknown as { __vitals: RawVitals }).__vitals);
    return {
      lcpElement: v.lcpElement,
      shiftTarget: v.shiftTarget,
      inpTarget: v.inpTarget,
      blocking,
      interaction: name,
      lcpMs: Math.round(v.lcp ?? 0),
      inpMs: v.inp === null ? null : Math.round(v.inp),
      cls: Math.round((v.cls ?? 0) * 1000) / 1000,
    };
  } finally {
    await context.close();
  }
}

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

export interface VitalsReport extends Vitals {
  runs: Vitals[];
  lcpElement: string;
  shiftTarget: string;
  inpTarget: string;
  blocking: string[];
  interaction: string;
}

export async function measureVitals(url: string, runs = PERF_RUNS): Promise<VitalsReport> {
  const samples: Sample[] = [];
  for (let i = 0; i < runs; i++) samples.push(await measureOnce(url));
  const inps = samples.map((s) => s.inpMs ?? 0);
  const last = samples[samples.length - 1];
  return {
    lcpMs: median(samples.map((s) => s.lcpMs)),
    cls: median(samples.map((s) => s.cls)),
    inpMs: samples.every((s) => s.inpMs === null) ? null : median(inps),
    runs: samples.map(({ lcpMs, cls, inpMs }) => ({ lcpMs, cls, inpMs })),
    lcpElement: last.lcpElement,
    shiftTarget: last.shiftTarget,
    inpTarget: last.inpTarget,
    blocking: last.blocking,
    interaction: last.interaction,
  };
}

export function vitalsFindings(v: VitalsReport): Finding[] {
  const findings: Finding[] = [];
  const t = VITALS_THRESHOLDS;
  if (v.lcpMs > t.lcpMs)
    findings.push({
      agent: "performance-agent",
      rule: "lcp",
      severity: "high",
      message: `Largest Contentful Paint is ${(v.lcpMs / 1000).toFixed(2)} s (good is ${t.lcpMs / 1000} s or less)`,
      evidence: v.blocking.length ? `Render-blocking script in <head>: ${v.blocking.join(", ")}` : `LCP element: ${v.lcpElement}`,
      standard: "Core Web Vitals: LCP",
    });
  if (v.cls > t.cls)
    findings.push({
      agent: "performance-agent",
      rule: "cls",
      severity: "medium",
      message: `Cumulative Layout Shift is ${v.cls.toFixed(3)} (good is ${t.cls} or less)`,
      evidence: `Largest shift: ${v.shiftTarget || "unknown element"}`,
      standard: "Core Web Vitals: CLS",
    });
  if (v.inpMs !== null && v.inpMs > t.inpMs)
    findings.push({
      agent: "performance-agent",
      rule: "inp",
      severity: "high",
      message: `Clicking "${v.interaction}" takes ${v.inpMs} ms to the next paint (good is ${t.inpMs} ms or less)`,
      evidence: `Interaction target: ${v.inpTarget}`,
      standard: "Core Web Vitals: INP (one scripted interaction)",
    });
  return findings;
}

export function describeVitals(v: Vitals): string {
  return `LCP ${(v.lcpMs / 1000).toFixed(2)} s, INP ${v.inpMs === null ? "under 16 ms" : `${v.inpMs} ms`}, CLS ${v.cls.toFixed(3)}`;
}

export async function checkPerformance(ctx: CheckContext, runs = PERF_RUNS) {
  const start = performance.now();
  if (!ctx.url) throw new Error("performance check needs the running app");
  const vitals = await measureVitals(ctx.url, runs);
  const findings = vitalsFindings(vitals);
  const verdict =
    findings.length === 0
      ? `All three Core Web Vitals are good: ${describeVitals(vitals)} (median of ${runs} runs).`
      : `${findings.length} of 3 Core Web Vitals miss the "good" threshold: ${describeVitals(vitals)} (median of ${runs} runs).`;
  return result("performance-agent", 3, start, findings, verdict, { vitals });
}
