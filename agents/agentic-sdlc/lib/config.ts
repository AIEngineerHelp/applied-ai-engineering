// Every model, price, threshold and limit in one place. Model ids were checked against the
// Gemini API on 2026-11-10; change them here, not in the agents.
export const MODELS = {
  /** Agents that write: requirements, specs, plans and fixes. */
  agent: process.env.SDLC_AGENT_MODEL ?? "gemini-3.8-flash",
  /** Cheap checks: ambiguity screening and summaries. */
  cheap: process.env.SDLC_CHEAP_MODEL ?? "gemini-3.5-flash-lite",
} as const;

/** US dollars per one million tokens (input, output). */
export const PRICES: Record<string, { input: number; output: number }> = {
  "gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
};

export const LLM_LIMITS = {
  /** Per call. Writing a fix with thinking took over 60 s in the live run of 2026-11-14 (FH-101), so 60 s was too short. */
  timeoutMs: 180_000,
  /** Attempts per call, including the first. */
  maxAttempts: 3,
  initialBackoffMs: 1_000,
  /** Hard stop for one run, so a loop can never spend without bound. */
  maxCallsPerRun: 80,
  maxUsdPerRun: 1.0,
} as const;

/** Core Web Vitals "good" thresholds (web.dev). INP here is measured from one scripted click. */
export const VITALS_THRESHOLDS = { lcpMs: 2500, inpMs: 200, cls: 0.1 } as const;

/** axe-core tags for WCAG 2.2 AA (axe tags each success criterion with the version that introduced it). */
export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

export const PERF_RUNS = Number(process.env.SDLC_PERF_RUNS ?? 3);

/** Who signs the human decisions in the audit log when the CLI flags are used. */
export const HUMAN_REVIEWER = process.env.SDLC_REVIEWER ?? "you (human reviewer)";

export const APP_PORT = 4334;
