// Gate 5 (security-reviewer), always last: secret scan of the tree and the branch history, HTTP
// security headers on the running app, injection sinks in the added code, and a browser probe that
// tries a harmless payload. Findings are ordered by severity.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { addedLines, git } from "../git.ts";
import { getBrowser } from "../browser.ts";
import { SEVERITY_ORDER, type Finding } from "../types.ts";
import { result, type CheckContext } from "./context.ts";

export const REQUIRED_HEADERS = ["content-security-policy", "x-content-type-options", "x-frame-options", "referrer-policy"];

const SECRET = /\b([A-Za-z0-9_]*(?:key|secret|token|password)[A-Za-z0-9_]*)\s*[:=]\s*["'`]([A-Za-z0-9_\-]{20,})["'`]/i;

export function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const c of counts.values()) h -= (c / value.length) * Math.log2(c / value.length);
  return h;
}

export function findSecret(line: string): { name: string; value: string } | null {
  const m = SECRET.exec(line);
  if (!m || entropy(m[2]) < 3.5) return null;
  return { name: m[1], value: m[2] };
}

export const mask = (value: string) => `${value.slice(0, 6)}…${value.slice(-2)} (${value.length} chars)`;

/** Data reaching an HTML sink: a template literal with ${…} or string concatenation. */
const SINKS: { rule: string; pattern: RegExp; message: string; standard: string }[] = [
  { rule: "xss-sink", pattern: /\.(innerHTML|outerHTML)\s*=\s*.*(\$\{|\+\s*\w)/, message: "Data is written to innerHTML", standard: "OWASP A03:2021 Injection (CWE-79)" },
  { rule: "xss-sink", pattern: /\.(innerHTML|outerHTML)\s*=\s*\w+\s*$/, message: "A variable is written to innerHTML", standard: "OWASP A03:2021 Injection (CWE-79)" },
  { rule: "xss-sink", pattern: /insertAdjacentHTML\([^,]+,\s*[^"'\s][^)]*\$\{|document\.write\(/, message: "Data is written as HTML", standard: "OWASP A03:2021 Injection (CWE-79)" },
  { rule: "code-eval", pattern: /\beval\(|new Function\(/, message: "Code built from a string is executed", standard: "OWASP A03:2021 Injection (CWE-95)" },
  { rule: "sql-concat", pattern: /["'`]\s*(SELECT|INSERT|UPDATE|DELETE)\b[^;]*["'`]\s*\+\s*\w|`[^`]*(SELECT|INSERT|UPDATE|DELETE)[^`]*\$\{/i, message: "SQL is built by concatenation", standard: "OWASP A03:2021 Injection (CWE-89)" },
];

export function scanSinks(file: string, lines: { n: number; text: string }[]): Finding[] {
  const out: Finding[] = [];
  for (const { n, text } of lines) {
    for (const sink of SINKS) {
      if (!sink.pattern.test(text)) continue;
      out.push({ agent: "security-reviewer", rule: sink.rule, severity: "high", file, line: n, message: `${sink.message} (${file}:${n})`, evidence: text.trim(), standard: sink.standard });
      break;
    }
  }
  return out;
}

async function secretScan(ctx: CheckContext): Promise<Finding[]> {
  const findings: Finding[] = [];
  const tracked = (await git(ctx.work, ["ls-files"])).split("\n").filter((f) => /\.(ts|js|mjs|json|ya?ml|env|html)$/.test(f));
  const inTree = new Set<string>();
  for (const file of tracked) {
    const lines = readFileSync(join(ctx.work, file), "utf8").split("\n");
    lines.forEach((text, i) => {
      const hit = findSecret(text);
      if (!hit) return;
      inTree.add(hit.value);
      findings.push({
        agent: "security-reviewer",
        rule: "hardcoded-secret",
        severity: "critical",
        file,
        line: i + 1,
        message: `Hard-coded credential ${hit.name} in ${file}:${i + 1}`,
        evidence: `value ${mask(hit.value)}`,
        standard: "OWASP A07:2021 (CWE-798)",
      });
    });
  }
  // Secrets removed from the tree are still in the branch history: a human must rotate them.
  const history = await git(ctx.work, ["log", "-p", "--format=%h", `${ctx.base}..HEAD`]);
  for (const line of history.split("\n")) {
    if (!line.startsWith("+")) continue;
    const hit = findSecret(line);
    if (hit && !inTree.has(hit.value)) {
      inTree.add(hit.value);
      findings.push({
        agent: "security-reviewer",
        rule: "secret-in-history",
        severity: "info",
        needsHuman: true,
        message: `${hit.name} was removed from the code but is still in this branch's history, which was pushed. It is not fixed until a human rotates it.`,
        evidence: `value ${mask(hit.value)}`,
        standard: "OWASP A07:2021 (CWE-798)",
      });
    }
  }
  return findings;
}

async function headerCheck(url: string): Promise<{ findings: Finding[]; observed: Record<string, string[]> }> {
  const observed: Record<string, string[]> = {};
  for (const path of ["/", "/app.js", "/api/products"]) {
    const response = await fetch(url + path);
    observed[path] = REQUIRED_HEADERS.filter((h) => !response.headers.has(h));
  }
  const missing = Object.entries(observed).filter(([, list]) => list.length > 0);
  if (missing.length === 0) return { findings: [], observed };
  return {
    observed,
    findings: [
      {
        agent: "security-reviewer",
        rule: "missing-security-headers",
        severity: "medium",
        message: `Security headers missing: ${missing.map(([path, list]) => `${path} lacks ${list.join(", ")}`).join("; ")}`,
        standard: "OWASP A05:2021 Security Misconfiguration",
      },
    ],
  };
}

/** Types a harmless payload into every free-text field and reports whether it became markup. */
export async function xssProbe(url: string): Promise<{ injected: boolean; executed: boolean; form: string } | null> {
  const browser = await getBrowser();
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: "load" });
    const form = page.locator("form:has(textarea)").first();
    if ((await form.count()) === 0) return null;
    const id = (await form.getAttribute("id")) ?? "form";
    for (const input of await form.locator("input").all()) {
      const type = await input.getAttribute("type");
      await input.fill(type === "email" ? "probe@example.com" : "FH-101");
    }
    await form.locator("textarea").first().fill('<img src="x" id="xss-probe" onerror="window.__xssProbe = 1">');
    await form.locator("button[type=submit]").click();
    await page.waitForTimeout(600);
    const outcome = await page.evaluate(() => ({ injected: !!document.getElementById("xss-probe"), executed: (window as unknown as { __xssProbe?: number }).__xssProbe === 1 }));
    return { ...outcome, form: id };
  } finally {
    await context.close();
  }
}

export async function checkSecurity(ctx: CheckContext) {
  const start = performance.now();
  const findings: Finding[] = [...(await secretScan(ctx))];
  const added = await addedLines(ctx.work, ctx.base);
  for (const [file, numbers] of added) {
    if (!/\.(ts|js|mjs|html)$/.test(file) || file.startsWith("tests/")) continue;
    const source = readFileSync(join(ctx.work, file), "utf8").split("\n");
    findings.push(...scanSinks(file, [...numbers].map((n) => ({ n, text: source[n - 1] ?? "" }))));
  }
  let headers: Record<string, string[]> = {};
  let probe: Awaited<ReturnType<typeof xssProbe>> = null;
  if (ctx.url) {
    const h = await headerCheck(ctx.url);
    headers = h.observed;
    findings.push(...h.findings);
    probe = await xssProbe(ctx.url);
    if (probe?.injected) {
      const sink = findings.find((f) => f.rule === "xss-sink");
      const proof = `Browser probe: a test payload typed into #${probe.form} became a real <img> element${probe.executed ? " and its script ran" : "; the Content-Security-Policy stopped its script from running, but the injection is real"}.`;
      if (sink) sink.evidence = `${sink.evidence}\n${proof}`;
      else findings.push({ agent: "security-reviewer", rule: "xss-sink", severity: "high", message: "User input is rendered as HTML", evidence: proof, standard: "OWASP A03:2021 Injection (CWE-79)" });
    }
  }
  findings.sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  const blocking = findings.filter((f) => f.severity !== "info");
  const human = findings.filter((f) => f.needsHuman);
  const counts = SEVERITY_ORDER.map((s) => [s, blocking.filter((f) => f.severity === s).length] as const).filter(([, n]) => n > 0);
  const verdict =
    blocking.length === 0
      ? human.length
        ? `No secrets in the code, injection sinks or missing headers, but a leaked key is still in the pushed history: the gate stays red until a human rotates it.`
        : `No secrets, injection sinks or missing headers${findings.length ? "; one note needs a human (see below)" : ""}.`
      : `${blocking.length} security finding${blocking.length === 1 ? "" : "s"}: ${counts.map(([s, n]) => `${n} ${s}`).join(", ")}.`;
  return result("security-reviewer", 5, start, findings, verdict, { headersMissing: headers, xssProbe: probe });
}
