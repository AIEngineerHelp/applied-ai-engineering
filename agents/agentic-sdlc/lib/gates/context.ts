// What every check receives: the working tree, the base it is compared with, and a way to call
// MCP tools under the calling agent's allow-list.
import type { AgentCheck, Finding } from "../types.ts";

export type McpCall = (server: string, tool: string, args: Record<string, unknown>) => Promise<unknown>;

export interface CheckContext {
  work: string;
  /** The ref the pull request is compared with (usually "main"). */
  base: string;
  /** Files the pull request changes. */
  changed: string[];
  /** The running app, for browser-based checks. */
  url?: string;
  /** MCP access for this agent; throws if the tool is not on its allow-list. */
  mcp?: McpCall;
}

export function result(agent: string, gate: number | null, start: number, findings: Finding[], verdict: string, measurements?: Record<string, unknown>): AgentCheck {
  return { agent, gate, passed: findings.every((f) => f.severity === "info" && !f.needsHuman), findings, durationMs: Math.round(performance.now() - start), verdict, measurements };
}

/** "lines 19-22" style ranges from a sorted list of line numbers. */
export function ranges(lines: number[]): string {
  const sorted = [...lines].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++;
    parts.push(start === sorted[i] ? `${start}` : `${start}-${sorted[i]}`);
  }
  return parts.join(", ");
}
