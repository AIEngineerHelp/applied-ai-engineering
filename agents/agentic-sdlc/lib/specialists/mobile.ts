// Mobile specialist: the web app manifest must be installable, and controls must meet the touch
// target size from the design tokens (fetched from the Figma MCP server).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Finding } from "../types.ts";
import { result, type CheckContext } from "../gates/context.ts";

const REQUIRED = ["name", "short_name", "start_url", "display", "icons"];

export function checkManifest(manifest: Record<string, unknown>): string[] {
  const problems = REQUIRED.filter((k) => !manifest[k] || (Array.isArray(manifest[k]) && (manifest[k] as unknown[]).length === 0)).map((k) => `manifest has no ${k}`);
  for (const s of (manifest.shortcuts as { name?: string; url?: string }[] | undefined) ?? []) if (!s.name || !s.url) problems.push("a shortcut has no name or url");
  return problems;
}

/** Smallest `min-height` (px) set on button/input/select/textarea rules. */
export function smallestControl(css: string): number {
  let min = Infinity;
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!/\b(button|input|select|textarea)\b/.test(m[1])) continue;
    const h = /min-height:\s*(\d+)px/.exec(m[2]);
    if (h) min = Math.min(min, Number(h[1]));
  }
  return min;
}

export async function checkMobile(ctx: CheckContext) {
  const start = performance.now();
  const manifest = JSON.parse(readFileSync(join(ctx.work, "mobile/manifest.webmanifest"), "utf8"));
  const css = readFileSync(join(ctx.work, "public/styles.css"), "utf8");
  const tokens = ctx.mcp ? ((await ctx.mcp("figma", "get_variable_defs", { nodeId: "associate-app" })) as Record<string, string>) : {};
  const target = Number(String(tokens["size/touch-target"] ?? "44").replace("px", ""));
  const problems = checkManifest(manifest);
  const smallest = smallestControl(css);
  if (smallest < target) problems.push(`controls are ${smallest}px high; the touch-target token is ${target}px`);
  const findings: Finding[] = problems.map((p) => ({ agent: "mobile-agent", rule: "mobile", severity: "medium", message: p }));
  const verdict = findings.length === 0 ? `The manifest is installable and every control is at least ${target}px (the Figma touch-target token).` : `${findings.length} handheld problem(s).`;
  return result("mobile-agent", null, start, findings, verdict, { touchTarget: target, smallestControl: smallest });
}
