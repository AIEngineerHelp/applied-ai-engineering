// Shared shapes for the orchestrator, the CLI, the recorded results and the web app.

export type Severity = "critical" | "high" | "medium" | "low" | "info";
export const SEVERITY_ORDER: Severity[] = ["critical", "high", "medium", "low", "info"];

/** One problem an agent found. `rule` ties it to a prepared fix and to the ground truth. */
export interface Finding {
  agent: string;
  rule: string;
  severity: Severity;
  message: string;
  file?: string;
  line?: number;
  evidence?: string;
  /** Standard it comes from, e.g. "WCAG 2.2 SC 1.1.1" or "OWASP A03:2021". */
  standard?: string;
  /**
   * Something no agent can fix (rotating a leaked key). The fix agents ignore it like any "info"
   * note, but the gate stays red until a person deals with it at the merge gate.
   */
  needsHuman?: boolean;
}

export interface Vitals {
  lcpMs: number;
  inpMs: number | null;
  cls: number;
}

export interface AgentCheck {
  agent: string;
  /** 1-5 for the quality gates, null for specialists and observability. */
  gate: number | null;
  passed: boolean;
  findings: Finding[];
  durationMs: number;
  /** Measured numbers (Web Vitals, test counts, axe totals) for the summary. */
  measurements?: Record<string, unknown>;
  /** One plain sentence for people. */
  verdict: string;
}

export interface Edit {
  file: string;
  old: string;
  new: string;
}

export interface FileCreate {
  file: string;
  content: string;
}

/** A fix one agent proposes for its findings: search/replace edits, so fixes compose and conflict like real ones. */
export interface FixPlan {
  agent: string;
  rules: string[];
  edits: Edit[];
  creates?: FileCreate[];
  commitMessage: string;
  summary: string;
}

export interface Ticket {
  key: string;
  summary: string;
  description: string;
  acceptanceCriteria: string[];
  priority: "Highest" | "High" | "Medium" | "Low";
  status: string;
  reporter: string;
  labels: string[];
  /** Product-planner inputs (RICE). */
  reach: number;
  impact: number;
  confidence: number;
  effort: number;
  slug: string;
  prTitle: string;
}

export interface GroundTruthItem {
  id: string;
  rule: string;
  file: string;
  /** The agent expected to catch it. */
  agent: string;
  kind: string;
  description: string;
}

export interface Commit {
  sha: string;
  author: string;
  message: string;
  files: string[];
}

export type TimelineKind = "agent" | "human" | "signal" | "commit" | "pr" | "system";

/** One step of the lifecycle, in the order it happened. The web app replays these. */
export interface TimelineStep {
  id: number;
  kind: TimelineKind;
  actor: string;
  title: string;
  text: string;
  stage: string;
  data?: Record<string, unknown>;
}

export interface AuditEvent {
  ts: string;
  runId: string;
  actor: { kind: "agent" | "human" | "system"; name: string };
  action: string;
  detail: Record<string, unknown>;
}

export type Strategy = "sequential" | "parallel" | "comment";

export interface StrategyResult {
  strategy: Strategy;
  conflicts: number;
  conflictDetails: { agent: string; files: string[] }[];
  plannedIssues: number;
  issuesFixed: number;
  issuesRemaining: string[];
  commits: number;
  durationMs: number;
  /** Total findings after the run (planted or not). */
  findingsAfter: number;
  verdict: string;
}

export interface UsageTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  usd: number;
}
