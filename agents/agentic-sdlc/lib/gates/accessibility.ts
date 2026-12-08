// Gate 2 (accessibility-agent): WCAG 2.2 AA in a real browser. axe-core checks each state of the
// page, and a keyboard check covers what axe cannot: focus handling in dialogs.
import { AxeBuilder } from "@axe-core/playwright";
import type { Page } from "playwright";
import { getBrowser } from "../browser.ts";
import { WCAG_TAGS } from "../config.ts";
import type { Finding } from "../types.ts";
import { result, type CheckContext } from "./context.ts";

export interface AxeViolation {
  id: string;
  impact: string;
  help: string;
  wcag: string[];
  state: string;
  targets: string[];
}

const IMPACT: Record<string, Finding["severity"]> = { critical: "high", serious: "high", moderate: "medium", minor: "low" };

async function axe(page: Page, state: string): Promise<AxeViolation[]> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  return results.violations.map((v) => ({
    id: v.id,
    impact: v.impact ?? "moderate",
    help: v.help,
    wcag: v.tags.filter((t) => /^wcag\d{3,}$/.test(t)).map((t) => t.replace(/^wcag(\d)(\d)(\d+)$/, "$1.$2.$3")),
    state,
    targets: v.nodes.map((n) => n.target.join(" ")),
  }));
}

/** Opens a dialog with `trigger` and checks the keyboard contract. Returns the problems found. */
export async function dialogKeyboardCheck(page: Page, trigger: string): Promise<string[]> {
  const button = page.getByRole("button", { name: trigger }).first();
  await button.focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  const state = await page.evaluate(() => {
    const byRole = document.querySelector('[role="dialog"], dialog[open]');
    const overlay =
      byRole ??
      [...document.body.querySelectorAll("*")].find((el) => {
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.position === "fixed" && rect.width * rect.height >= window.innerWidth * window.innerHeight * 0.5;
      });
    if (!overlay) return null;
    const dialog = byRole ?? overlay;
    return {
      hasRole: !!byRole,
      modal: dialog.getAttribute("aria-modal") === "true" || dialog.tagName === "DIALOG",
      named: !!(dialog.getAttribute("aria-labelledby") || dialog.getAttribute("aria-label")),
      focusInside: overlay.contains(document.activeElement),
    };
  });
  if (!state) return [];
  const problems: string[] = [];
  if (!state.hasRole) problems.push('the dialog has no role="dialog"');
  else {
    if (!state.modal) problems.push('the dialog is not marked aria-modal="true"');
    if (!state.named) problems.push("the dialog has no accessible name");
  }
  if (!state.focusInside) problems.push("focus stays behind the dialog when it opens");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const after = await page.evaluate(() => {
    const open = !!document.querySelector('[role="dialog"], dialog[open], .qv-backdrop');
    return { open, focusedText: (document.activeElement as HTMLElement | null)?.innerText ?? "" };
  });
  if (after.open) {
    problems.push("Escape does not close the dialog");
    await page.reload({ waitUntil: "load" });
  } else if (!after.focusedText.includes(trigger)) problems.push("focus does not return to the button that opened it");
  return problems;
}

export async function checkAccessibility(ctx: CheckContext) {
  const start = performance.now();
  if (!ctx.url) throw new Error("accessibility check needs the running app");
  const browser = await getBrowser();
  const context = await browser.newContext({ bypassCSP: true });
  const page = await context.newPage();
  const violations: AxeViolation[] = [];
  const states: string[] = [];
  let dialogProblems: string[] = [];
  try {
    await page.goto(ctx.url, { waitUntil: "load" });
    await page.locator("#results li").first().waitFor({ timeout: 10_000 });
    violations.push(...(await axe(page, "search results")));
    states.push("search results");
    if ((await page.getByRole("button", { name: "Quick view" }).count()) > 0) {
      await page.getByRole("button", { name: "Quick view" }).first().click();
      await page.waitForTimeout(600);
      violations.push(...(await axe(page, "quick view open")));
      states.push("quick view open");
      await page.reload({ waitUntil: "load" });
      await page.locator("#results li").first().waitFor({ timeout: 10_000 });
      dialogProblems = await dialogKeyboardCheck(page, "Quick view");
      states.push("quick view keyboard");
      await page.reload({ waitUntil: "load" });
      await page.locator("#results li").first().waitFor({ timeout: 10_000 });
    }
    if ((await page.getByRole("button", { name: "Check stock" }).count()) > 0) {
      await page.getByRole("button", { name: "Check stock" }).first().click();
      await page.locator("#stock h2").waitFor({ timeout: 5_000 });
      violations.push(...(await axe(page, "stock panel")));
      states.push("stock panel");
    }
    if ((await page.locator("#hold-form").count()) > 0) {
      await page.fill("#hold-sku", "FH-101");
      await page.fill("#hold-email", "ana@fernhill.example");
      await page.fill("#hold-note", "Size M, collecting Saturday");
      await page.click("#hold-form button[type=submit]");
      await page.waitForTimeout(400);
      violations.push(...(await axe(page, "hold placed")));
      states.push("hold placed");
    }
  } finally {
    await context.close();
  }
  // One finding per axe rule, listing every state and element it appeared in.
  const byRule = new Map<string, AxeViolation[]>();
  for (const v of violations) byRule.set(v.id, [...(byRule.get(v.id) ?? []), v]);
  const findings: Finding[] = [...byRule.entries()].map(([id, list]) => ({
    agent: "accessibility-agent",
    rule: id,
    severity: IMPACT[list[0].impact] ?? "medium",
    message: `${list[0].help} (${[...new Set(list.map((v) => v.state))].join(", ")})`,
    evidence: [...new Set(list.flatMap((v) => v.targets))].slice(0, 4).join("; "),
    standard: `WCAG 2.2 SC ${[...new Set(list.flatMap((v) => v.wcag))].join(", ") || "AA"}`,
  }));
  if (dialogProblems.length)
    findings.push({
      agent: "accessibility-agent",
      rule: "dialog-focus",
      severity: "high",
      message: `Quick view dialog fails the keyboard check: ${dialogProblems.join("; ")}`,
      standard: "WCAG 2.2 SC 2.1.2, 2.4.3, 4.1.2",
    });
  const verdict =
    findings.length === 0
      ? `No WCAG 2.2 AA violations in ${states.length} page states, and dialogs pass the keyboard check.`
      : `${findings.length} accessibility problem${findings.length === 1 ? "" : "s"} across ${states.length} page states.`;
  return result("accessibility-agent", 2, start, findings, verdict, {
    states,
    axeViolations: violations.map((v) => ({ id: v.id, impact: v.impact, state: v.state, targets: v.targets.slice(0, 3), help: v.help })),
    dialogProblems,
  });
}
