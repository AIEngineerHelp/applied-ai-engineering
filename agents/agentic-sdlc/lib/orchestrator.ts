// The orchestrator: one ticket through the whole agentic SDLC, on real git repositories.
//
//   ticket -> product planner -> requirements -> spec -> implementation planner
//   -> Spec Approval PR -> HUMAN GATE 1 ("Spec merged")
//   -> build (Copilot cloud agent; offline stand-in: the PR fixture) -> draft PR ("PR ready")
//   -> specialists chosen by changed paths -> 5 gates in fixed order (security last)
//   -> observability -> deployment (optional) -> "Gates green"
//   -> HUMAN GATE 2 (review and merge) -> production telemetry -> next requirement
//
// Agents never approve or merge: only `humanMerge` merges, and it needs a human's decision.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { draftGapFixPr, recommendDeployment, type DeployRecommendation, type TemplateGaps } from "./agents/delivery.ts";
import {
  acceptanceTests,
  draftSpecLive,
  draftSpecOffline,
  followsTemplate,
  planImplementation,
  rankBacklog,
  type RankedTicket,
  type Requirement,
} from "./agents/planning.ts";
import { AuditLog } from "./audit.ts";
import { closeBrowser } from "./browser.ts";
import { HUMAN_REVIEWER, MODELS, PERF_RUNS } from "./config.ts";
import { applyEdits, EditNotApplicableError, liveFixer, offlineFixer, type Fixer } from "./fixes.ts";
import { checkAccessibility } from "./gates/accessibility.ts";
import { checkCodeReview } from "./gates/code-review.ts";
import type { CheckContext } from "./gates/context.ts";
import { checkPerformance, describeVitals, type VitalsReport } from "./gates/performance.ts";
import { checkSecurity } from "./gates/security.ts";
import { checkTests } from "./gates/tests.ts";
import { changedFiles, commitAll, git, gitTry, identityFor, log } from "./git.ts";
import { BudgetExceededError, Llm } from "./llm.ts";
import { McpHub } from "./mcp/hub.ts";
import { readPulls, writePulls } from "./mcp/github.ts";
import { RUNS_DIR } from "./paths.ts";
import { fixerFor, GATES, routeSpecialists, type RoutingDecision } from "./routing.ts";
import { startApp } from "./sample-server.ts";
import { loadGroundTruth, remaining, score, type Score } from "./scoring.ts";
import { checkApiContract } from "./specialists/api-contract.ts";
import { checkDatabase } from "./specialists/database.ts";
import { checkInfrastructure } from "./specialists/infrastructure.ts";
import { checkMobile } from "./specialists/mobile.ts";
import { checkObservability } from "./specialists/observability.ts";
import type { AgentCheck, Commit, Finding, FixPlan, Strategy, StrategyResult, Ticket, TimelineKind, TimelineStep, UsageTotals } from "./types.ts";
import { applyPrFixture, createWorkspace, newRunId, type Workspace } from "./workspace.ts";

export interface Decision {
  approved: boolean;
  by: string;
  note?: string;
}

export interface GateInfo {
  runId: string;
  ticket: string;
  pr: number;
  title: string;
  summary: string;
  openQuestions?: string[];
  gatesGreen?: boolean;
  /** Blocking findings still open on the final commit (merge gate). */
  openFindings?: number;
  /** Items only a person can resolve, such as rotating a leaked key (merge gate). */
  needsHuman?: string[];
}

export type DecideFn = (gate: "spec" | "merge", info: GateInfo) => Promise<Decision>;

export interface RunOptions {
  ticket: string;
  strategy?: Strategy;
  live?: boolean;
  /** Called at each human gate. The CLI asks a person, reads a flag, or waits for the web app. */
  decide: DecideFn;
  compareStrategies?: boolean;
  perfRuns?: number;
  deploy?: boolean;
  log?: (line: string) => void;
  /** Injected model client (tests); live mode builds a Gemini one otherwise. */
  llm?: Llm;
  runId?: string;
}

export interface AgentStep {
  agent: string;
  gate: number | null;
  check: AgentCheck;
  fix?: { agent: string; commit: string | null; message: string; summary: string; error?: string };
  recheck?: AgentCheck;
}

export interface TicketRun {
  runId: string;
  ticket: Ticket;
  mode: "offline" | "live";
  strategy: Strategy;
  status: "merged" | "spec-rejected" | "merge-rejected" | "failed";
  startedAt: string;
  finishedAt: string;
  backlog: RankedTicket[];
  spec: { path: string; markdown: string; requirements: Requirement[]; openQuestions: string[]; verification: string; followsTemplate: boolean };
  acceptanceTests: string;
  plan: { markdown: string; files: string[]; predicted: string[] };
  pulls: { spec: number; feature: number };
  routing: { changed: string[]; decisions: RoutingDecision[] };
  steps: AgentStep[];
  final: AgentCheck[];
  vitals: { before: VitalsReport | null; after: VitalsReport | null };
  commits: Commit[];
  /** Commits on the sdd/<slug> branch: spec, tests and plan. */
  specCommits: Commit[];
  summaries: { agent: string; text: string }[];
  prSummary: string;
  gatesGreen: boolean;
  deployment: DeployRecommendation | null;
  followUp: { key: string; summary: string; why: string } | null;
  strategies: StrategyResult[];
  score: Score;
  stageTimes: { stage: string; ms: number }[];
  timeline: TimelineStep[];
  decisions: { gate: string; decision: Decision; at: string }[];
  usage: UsageTotals;
  mcpCalls: { agent: string; server: string; tool: string; ok: boolean }[];
}

type CheckFn = (ctx: CheckContext) => Promise<AgentCheck>;

const BROWSER_CHECKS = new Set(["qa-testrunner", "accessibility-agent", "performance-agent", "security-reviewer"]);

export class TicketRunner {
  readonly timeline: TimelineStep[] = [];
  readonly stageTimes: { stage: string; ms: number }[] = [];
  readonly audit: AuditLog;
  readonly hub: McpHub;
  readonly llm: Llm | null;
  private checks: Record<string, CheckFn>;
  /** Files the pull request changes, set once the build is done. */
  changed: string[] = [];
  private offline: Fixer;
  private live: Fixer | null = null;

  constructor(
    readonly ws: Workspace,
    readonly ticketKey: string,
    readonly opts: RunOptions,
  ) {
    this.audit = new AuditLog(ws.runId, join(ws.dir, "audit.jsonl"));
    this.hub = new McpHub({
      work: ws.work,
      pullsFile: join(ws.dir, "pulls.json"),
      atlassianFile: join(ws.dir, "atlassian.json"),
      onCall: (c) => this.audit.agent(c.agent, "mcp.call", { server: c.server, tool: c.tool, ok: c.ok }),
    });
    this.llm = opts.live ? (opts.llm ?? null) : null;
    this.offline = offlineFixer(ticketKey);
    const perfRuns = opts.perfRuns ?? PERF_RUNS;
    this.checks = {
      "qa-testrunner": checkTests,
      "accessibility-agent": checkAccessibility,
      "performance-agent": (ctx) => checkPerformance(ctx, perfRuns),
      "code-reviewer": checkCodeReview,
      "security-reviewer": checkSecurity,
      "database-agent": checkDatabase,
      "api-contract-agent": checkApiContract,
      "mobile-agent": checkMobile,
      "infrastructure-agent": checkInfrastructure,
      "observability-agent": checkObservability,
    };
  }

  get fixer(): Fixer {
    if (!this.llm) return this.offline;
    this.live ??= liveFixer(this.llm, this.changed);
    return this.live;
  }

  log(line: string) {
    this.opts.log?.(line);
  }

  step(kind: TimelineKind, actor: string, stage: string, title: string, text: string, data?: Record<string, unknown>) {
    const s: TimelineStep = { id: this.timeline.length + 1, kind, actor, stage, title, text, data };
    this.timeline.push(s);
    this.log(`${kind === "human" ? "[HUMAN] " : kind === "signal" ? "[SIGNAL] " : ""}${actor}: ${title}${text ? ` - ${text}` : ""}`);
    return s;
  }

  async timed<T>(stage: string, fn: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await fn();
    } finally {
      this.stageTimes.push({ stage, ms: Math.round(performance.now() - start) });
    }
  }

  get offlineLabel() {
    return this.opts.live ? "" : " (offline stand-in)";
  }

  async push(branch: string) {
    await git(this.ws.work, ["push", "-q", "-u", "origin", branch]);
  }

  async commitAs(agent: string, message: string, allowEmpty = false): Promise<string | null> {
    const sha = await commitAll(this.ws.work, message, identityFor(agent), allowEmpty);
    if (sha) this.audit.agent(agent, "git.commit", { sha, message });
    return sha;
  }

  /** Runs one agent's check against the working tree, starting the app when the check needs a browser. */
  async runCheck(agent: string): Promise<AgentCheck> {
    const needsApp = BROWSER_CHECKS.has(agent);
    const app = needsApp ? await startApp(this.ws.work) : null;
    try {
      const ctx: CheckContext = { work: this.ws.work, base: "main", changed: this.changed, url: app?.url, mcp: this.hub.forAgent(agent) };
      const result = await this.checks[agent](ctx);
      this.audit.agent(agent, "check", { passed: result.passed, findings: result.findings.map((f) => `${f.severity}:${f.rule}`), ms: result.durationMs });
      return result;
    } finally {
      await app?.stop();
    }
  }

  reviewOrder(routing: RoutingDecision[]): string[] {
    return [...routing.filter((r) => r.run).map((r) => r.agent), ...GATES.map((g) => g.agent), "observability-agent"];
  }

  // ---------- Fix strategies ----------

  /** (b) Sequential, in gate order: each agent checks, fixes, commits and re-checks before the next starts. */
  async reviewSequential(order: string[], branch: string, record: boolean): Promise<{ steps: AgentStep[]; conflicts: StrategyResult["conflictDetails"] }> {
    const steps: AgentStep[] = [];
    for (const agent of order) {
      const gate = GATES.find((g) => g.agent === agent)?.gate ?? null;
      const check = await this.runCheck(agent);
      const step: AgentStep = { agent, gate, check };
      steps.push(step);
      if (record) this.step("agent", agent, gate ? "gates" : agent === "observability-agent" ? "observe" : "specialists", `${gate ? `Gate ${gate}: ` : ""}${check.passed ? "passed" : "found problems"}`, check.verdict, { gate, findings: check.findings, measurements: check.measurements });
      const blocking = check.findings.filter((f) => f.severity !== "info");
      if (blocking.length === 0) continue;
      const fixAgent = fixerFor(agent);
      const plan = await this.propose(fixAgent, blocking);
      if (!plan) {
        step.fix = { agent: fixAgent, commit: null, message: "", summary: "No fix available; left for the human reviewer.", error: "no fix" };
        continue;
      }
      try {
        applyEdits(this.ws.work, plan);
        const sha = await this.commitAs(fixAgent, plan.commitMessage);
        await this.push(branch);
        step.fix = { agent: fixAgent, commit: sha, message: plan.commitMessage, summary: plan.summary };
        if (record) this.step("commit", fixAgent, gate ? "gates" : "specialists", plan.commitMessage, plan.summary, { sha });
      } catch (error) {
        await git(this.ws.work, ["checkout", "--", "."]);
        step.fix = { agent: fixAgent, commit: null, message: plan.commitMessage, summary: plan.summary, error: (error as Error).message };
        continue;
      }
      step.recheck = await this.runCheck(agent);
      if (record) this.step("agent", agent, gate ? "gates" : "specialists", `${gate ? `Gate ${gate}: ` : ""}re-checked after the fix`, step.recheck.verdict, { gate, findings: step.recheck.findings, measurements: step.recheck.measurements });
    }
    return { steps, conflicts: [] };
  }

  /** Set once the run's model budget is spent: later agents report their findings without a fix. */
  budgetExhausted: string | null = null;

  async propose(agent: string, findings: Finding[]): Promise<FixPlan | null> {
    const rules = findings.map((f) => f.rule);
    if (this.budgetExhausted) {
      this.audit.agent(agent, "fix.propose", { mode: this.fixer.mode, rules, found: false, skipped: this.budgetExhausted });
      return null;
    }
    try {
      const plan = await this.fixer.propose(agent, findings, this.ws.work);
      this.audit.agent(agent, "fix.propose", { mode: this.fixer.mode, rules, found: !!plan });
      return plan;
    } catch (error) {
      // A bad model reply (malformed JSON, provider error after retries) or a spent budget must not
      // lose the whole run: the findings stay on the pull request for the human reviewer.
      const message = (error as Error).message;
      if (error instanceof BudgetExceededError) this.budgetExhausted = message;
      this.audit.agent(agent, "fix.propose", { mode: this.fixer.mode, rules, found: false, error: message });
      return null;
    }
  }

  /** Every agent checks the same commit. Performance runs alone afterwards: it measures time, so it must not share the CPU. */
  async detectAll(order: string[]): Promise<AgentCheck[]> {
    const others = order.filter((a) => a !== "performance-agent");
    const results = await Promise.all(others.map((a) => this.runCheck(a)));
    const perf = order.includes("performance-agent") ? [await this.runCheck("performance-agent")] : [];
    const all = [...results, ...perf];
    return order.map((a) => all.find((c) => c.agent === a)!);
  }

  /** (a) Parallel: every agent fixes on its own branch from the same commit; the branches are then merged. */
  async reviewParallel(order: string[], branch: string): Promise<StrategyResult["conflictDetails"]> {
    const head = await git(this.ws.work, ["rev-parse", "HEAD"]);
    const checks = await this.detectAll(order);
    const fixBranches: { agent: string; branch: string }[] = [];
    for (const check of checks) {
      const blocking = check.findings.filter((f) => f.severity !== "info");
      if (!blocking.length) continue;
      const fixAgent = fixerFor(check.agent);
      const plan = await this.propose(fixAgent, blocking);
      if (!plan) continue;
      const fixBranch = `${branch}-fix-${fixAgent}`;
      await git(this.ws.work, ["checkout", "-q", "-B", fixBranch, head]);
      try {
        applyEdits(this.ws.work, plan);
        await this.commitAs(fixAgent, plan.commitMessage);
        fixBranches.push({ agent: fixAgent, branch: fixBranch });
      } catch {
        await git(this.ws.work, ["checkout", "--", "."]);
      }
    }
    await git(this.ws.work, ["checkout", "-q", branch]);
    const conflicts: StrategyResult["conflictDetails"] = [];
    for (const fb of fixBranches) {
      const merge = await gitTry(this.ws.work, ["merge", "--no-ff", "--no-edit", "-m", `Merge ${fb.branch}`, fb.branch], identityFor("orchestrator-agent"));
      if (!merge.ok) {
        const files = (await git(this.ws.work, ["diff", "--name-only", "--diff-filter=U"])).split("\n").filter(Boolean);
        await git(this.ws.work, ["merge", "--abort"]);
        conflicts.push({ agent: fb.agent, files });
        this.audit.system("merge.conflict", { branch: fb.branch, files });
      }
    }
    return conflicts;
  }

  /** (c) Comment, then one helper fixes: agents only comment; the fix helper applies every suggestion in one commit. */
  async reviewComment(order: string[], prNumber: number): Promise<StrategyResult["conflictDetails"]> {
    const checks = await this.detectAll(order);
    const plans: FixPlan[] = [];
    for (const check of checks) {
      const blocking = check.findings.filter((f) => f.severity !== "info");
      if (!blocking.length) continue;
      const plan = await this.propose(fixerFor(check.agent), blocking);
      const body = [`**@${check.agent}**: ${check.verdict}`, ...blocking.map((f) => `- ${f.message}`), plan ? `Suggested change: ${plan.edits.length} edit(s). ${plan.summary}` : "No suggested change."].join("\n");
      await this.hub.forAgent(check.agent)("github", "add_issue_comment", { issue_number: prNumber, body });
      if (plan) plans.push(plan);
    }
    const applied: string[] = [];
    const skipped: StrategyResult["conflictDetails"] = [];
    for (const plan of plans) {
      try {
        applyEdits(this.ws.work, plan);
        applied.push(plan.agent);
      } catch (error) {
        if (!(error instanceof EditNotApplicableError)) throw error;
        skipped.push({ agent: plan.agent, files: [...new Set(plan.edits.map((e) => e.file))] });
      }
    }
    if (applied.length) await this.commitAs("fix-helper", `@fix-helper: Apply review comments from ${applied.map((a) => `@${a}`).join(", ")}`);
    return skipped;
  }

  /** Runs one strategy on its own branch from `head` and measures it. */
  async runStrategy(strategy: Strategy, order: string[], head: string, branch: string, prNumber: number): Promise<{ result: StrategyResult; steps: AgentStep[]; final: AgentCheck[] }> {
    const truth = loadGroundTruth(this.ticketKey);
    await git(this.ws.work, ["checkout", "-q", "-B", branch, head]);
    const start = performance.now();
    let steps: AgentStep[] = [];
    let conflicts: StrategyResult["conflictDetails"] = [];
    if (strategy === "sequential") ({ steps, conflicts } = await this.reviewSequential(order, branch, branch.startsWith("copilot/")));
    else if (strategy === "parallel") conflicts = await this.reviewParallel(order, branch);
    else conflicts = await this.reviewComment(order, prNumber);
    const durationMs = Math.round(performance.now() - start);
    const final = await this.detectAll(order);
    const left = remaining(truth, final);
    const commits = Number(await git(this.ws.work, ["rev-list", "--count", "--no-merges", `${head}..HEAD`]));
    const fixed = truth.length - left.length;
    const verdicts: Record<Strategy, string> = {
      parallel: conflicts.length
        ? `${conflicts.length} agent branch${conflicts.length === 1 ? "" : "es"} hit a merge conflict and ${conflicts.length === 1 ? "was" : "were"} dropped, so ${left.length} planted problem${left.length === 1 ? "" : "s"} stayed in.`
        : `No conflicts this time: the agents' edits did not touch neighbouring lines.`,
      sequential: `No conflicts by construction; each agent saw the previous fixes. ${fixed} of ${truth.length} planted problems fixed.`,
      comment: conflicts.length
        ? `The helper could not apply ${conflicts.length} suggestion(s); ${fixed} of ${truth.length} fixed in one commit.`
        : `Agents only commented; one helper applied every suggestion in a single commit. ${fixed} of ${truth.length} fixed.`,
    };
    const result: StrategyResult = {
      strategy,
      conflicts: conflicts.length,
      conflictDetails: conflicts,
      plannedIssues: truth.length,
      issuesFixed: fixed,
      issuesRemaining: left.map((t) => t.id),
      commits,
      durationMs,
      findingsAfter: final.flatMap((c) => c.findings).filter((f) => f.severity !== "info").length,
      verdict: verdicts[strategy],
    };
    this.audit.system("strategy.result", { ...result });
    return { result, steps, final };
  }

  /** The only way anything reaches main. It needs a human's approval. */
  async humanMerge(branch: string, prNumber: number, decision: Decision, title: string) {
    if (!decision.approved) throw new Error("humanMerge needs an approving human decision");
    await git(this.ws.work, ["checkout", "-q", "main"]);
    await git(this.ws.work, ["merge", "--no-ff", "-m", `Merge pull request #${prNumber} from ${branch}\n\n${title}`, branch], identityFor(decision.by));
    await this.push("main");
    const pullsFile = join(this.ws.dir, "pulls.json");
    const pulls = readPulls(pullsFile);
    const pr = pulls.find((p) => p.number === prNumber);
    if (pr) {
      pr.state = "merged";
      pr.mergedBy = decision.by;
      writePulls(pullsFile, pulls);
    }
    this.audit.human(decision.by, "pr.merge", { pr: prNumber, branch });
  }

  async decide(gate: "spec" | "merge", info: GateInfo, decisions: TicketRun["decisions"]): Promise<Decision> {
    this.audit.system("human.gate.waiting", { gate, pr: info.pr });
    const decision = await this.opts.decide(gate, info);
    decisions.push({ gate, decision, at: new Date().toISOString() });
    this.audit.human(decision.by, decision.approved ? "approve" : "reject", { gate, pr: info.pr, note: decision.note ?? null });
    return decision;
  }
}

function summarise(step: AgentStep): string {
  const before = step.check;
  if (before.passed) return before.verdict;
  if (!step.fix) return before.verdict;
  if (step.fix.error) return `${before.verdict} ${step.fix.summary}`;
  return `${before.verdict} Fixed: ${step.fix.summary}${step.recheck ? ` Re-check: ${step.recheck.verdict}` : ""}`;
}

export function consolidatedSummary(ticket: Ticket, steps: AgentStep[], final: AgentCheck[], deployment: DeployRecommendation | null, gatesGreen: boolean): string {
  const lines = [`## Agent review: ${ticket.prTitle} (${ticket.key})`, "", gatesGreen ? "All five gates are green. A human reviews and merges." : "Some gates are not green. Read the open findings before merging.", ""];
  for (const s of steps) lines.push(`### @${s.agent}${s.gate ? ` (gate ${s.gate})` : ""}`, "", summarise(s), "");
  const open = final.flatMap((c) => c.findings.filter((f) => f.severity !== "info"));
  const notes = final.flatMap((c) => c.findings.filter((f) => f.severity === "info"));
  if (open.length) lines.push("### Still open", "", ...open.map((f) => `- ${f.agent}: ${f.message}`), "");
  if (notes.length) lines.push("### Needs a human", "", ...notes.map((f) => `- ${f.agent}: ${f.message}`), "");
  if (deployment) lines.push("### @deployment-agent (recommendation only)", "", `${deployment.strategy}: ${deployment.why}`, ...deployment.steps.map((s) => `- ${s}`), "");
  return lines.join("\n");
}

export async function runTicket(ticketKey: string, opts: RunOptions): Promise<TicketRun> {
  const runId = opts.runId ?? newRunId(ticketKey);
  const ws = await createWorkspace(runId);
  const strategy = opts.strategy ?? "sequential";
  if (opts.live && !opts.llm) {
    const { geminiGenerate } = await import("./llm.ts");
    opts = { ...opts, llm: new Llm(await geminiGenerate()) };
  }
  const r = new TicketRunner(ws, ticketKey, opts);
  const decisions: TicketRun["decisions"] = [];
  const startedAt = new Date().toISOString();
  const orch = r.hub.forAgent("orchestrator-agent");
  r.audit.system("run.start", { ticket: ticketKey, strategy, mode: opts.live ? "live" : "offline", models: opts.live ? MODELS : null });

  try {
    // ---------- 01 Plan ----------
    const backlog = await r.timed("plan", async () => {
      const planner = r.hub.forAgent("product-planner");
      const { issues } = (await planner("atlassian", "searchJiraIssuesUsingJql", { jql: 'project = FH AND status = "To Do"' })) as { issues: Ticket[] };
      const golden = (await planner("new-relic", "analyze_golden_metrics", { entity_name: "fernhill-associate" })) as Record<string, { p75Ms: number; errorRate: number }>;
      const ranked = rankBacklog(issues, golden);
      for (const [i, t] of ranked.entries()) await planner("atlassian", "updateJiraIssue", { issueIdOrKey: t.key, fields: { proposedRank: i + 1 }, comment: `@product-planner: proposed rank ${i + 1}. ${t.reason}` });
      r.step("agent", "product-planner", "plan", `Proposed backlog order${r.offlineLabel}`, ranked.map((t, i) => `${i + 1}. ${t.key} (${t.score})`).join(", "), { ranked });
      return ranked;
    });

    const { issues } = (await orch("atlassian", "searchJiraIssuesUsingJql", { jql: `key = ${ticketKey}` })) as { issues: Ticket[] };
    const ticket = issues[0];
    if (!ticket) throw new Error(`ticket ${ticketKey} not found`);
    r.step("system", "orchestrator-agent", "plan", `Picked up ${ticket.key}: ${ticket.summary}`, `Priority ${ticket.priority}, reported by ${ticket.reporter}.`);

    // ---------- 02 Requirements, spec, plan ----------
    const sddBranch = `sdd/${ticket.slug}`;
    const specDir = `sdd/${ticket.slug}`;
    const spec = await r.timed("requirements", async () => {
      const agent = r.hub.forAgent("requirements-agent");
      await git(ws.work, ["checkout", "-q", "-b", sddBranch]);
      const draft = opts.live && r.llm ? await draftSpecLive(ticket, r.llm) : draftSpecOffline(ticket);
      const check = followsTemplate(draft.markdown);
      mkdirSync(join(ws.work, specDir, "tests"), { recursive: true });
      writeFileSync(join(ws.work, specDir, "spec.md"), draft.markdown);
      await r.commitAs("requirements-agent", `feat: add spec for ${ticket.summary.toLowerCase()}`);
      await r.push(sddBranch);
      if (draft.openQuestions.length)
        await agent("atlassian", "updateJiraIssue", { issueIdOrKey: ticket.key, comment: `@requirements-agent has questions before the build:\n${draft.openQuestions.map((q, i) => `${i + 1}. ${q}`).join("\n")}` });
      await agent("atlassian", "createConfluencePage", { spaceId: "ASSOC", title: `Spec: ${ticket.summary}`, body: draft.markdown });
      r.step("agent", "requirements-agent", "requirements", `Wrote ${specDir}/spec.md${r.offlineLabel}`, `${draft.requirements.length} EARS requirements; ${draft.openQuestions.length ? `asked ${draft.openQuestions.length} question(s) on the ticket` : "no open questions"}. ${draft.verification}.`, {
        requirements: draft.requirements,
        openQuestions: draft.openQuestions,
        followsTemplate: check.ok,
      });
      return { path: `${specDir}/spec.md`, ...draft, followsTemplate: check.ok };
    });

    const tests = await r.timed("spec", async () => {
      const md = acceptanceTests(ticket, spec.requirements);
      writeFileSync(join(ws.work, specDir, "tests", "acceptance.md"), md);
      await r.commitAs("spec-agent", `test: add acceptance tests for ${ticket.summary.toLowerCase()} [skip ci]`);
      await r.push(sddBranch);
      r.step("agent", "spec-agent", "requirements", `Wrote ${specDir}/tests/acceptance.md${r.offlineLabel}`, `${spec.requirements.length + 2} test cases, one per requirement plus accessibility and performance.`);
      return md;
    });

    const plan = await r.timed("implementation-plan", async () => {
      const p = await planImplementation(ticket, spec.requirements, spec.openQuestions, r.hub.forAgent("implementation-planner"));
      writeFileSync(join(ws.work, specDir, "plan.md"), p.markdown);
      await r.commitAs("implementation-planner", `docs: add implementation plan for ${ticket.summary.toLowerCase()}`);
      await r.push(sddBranch);
      r.step("agent", "implementation-planner", "requirements", `Wrote ${specDir}/plan.md${r.offlineLabel}`, `Searched the code: ${p.files.length} files to touch; predicts ${p.predicted.length ? p.predicted.map((a) => `@${a}`).join(", ") : "no specialists"}.`, { files: p.files, predicted: p.predicted });
      return p;
    });

    const specCommits: Commit[] = await log(ws.work, `main..${sddBranch}`);
    const specPr = (await orch("github", "create_pull_request", {
      title: `Spec: ${ticket.summary} (${ticket.key})`,
      head: sddBranch,
      base: "main",
      body: `Spec Approval PR for ${ticket.key}.\n\n${spec.requirements.length} requirements. ${spec.openQuestions.length ? `Open questions:\n${spec.openQuestions.map((q) => `- ${q}`).join("\n")}` : "No open questions."}`,
    })) as { number: number };
    r.step("pr", "orchestrator-agent", "spec-gate", `Opened Spec Approval PR #${specPr.number}`, `${sddBranch} into main: spec.md, tests/ and plan.md.`, { pr: specPr.number });

    // ---------- Human gate 1 ----------
    const specDecision = await r.decide("spec", { runId, ticket: ticket.key, pr: specPr.number, title: `Spec: ${ticket.summary}`, summary: spec.markdown, openQuestions: spec.openQuestions }, decisions);
    r.step("human", specDecision.by, "spec-gate", specDecision.approved ? "Approved the spec and merged the Spec Approval PR" : "Rejected the spec", specDecision.note ?? "", { gate: "spec", approved: specDecision.approved });
    const base = {
      runId,
      ticket,
      mode: (opts.live ? "live" : "offline") as TicketRun["mode"],
      strategy,
      startedAt,
      backlog,
      spec,
      acceptanceTests: tests,
      plan,
      specCommits,
    };
    if (!specDecision.approved) {
      r.step("system", "orchestrator-agent", "spec-gate", "Stopped", "The spec goes back to the requirements agent with the reviewer's note. Nothing is built from a spec a human has not approved.");
      return await finish(r, { ...base, status: "spec-rejected", pulls: { spec: specPr.number, feature: 0 } }, decisions);
    }
    await r.humanMerge(sddBranch, specPr.number, specDecision, `Spec: ${ticket.summary}`);
    r.step("signal", "orchestrator-agent", "spec-gate", "Spec merged", "The spec is on main, where Copilot cloud agent can read it.");

    // ---------- 03 Build ----------
    const featureBranch = `copilot/${ticket.slug}`;
    const featurePr = await r.timed("build", async () => {
      await git(ws.work, ["checkout", "-q", "-b", featureBranch, "main"]);
      await r.commitAs("Copilot", "Initial plan", true);
      const files = applyPrFixture(ticket.key, ws.work);
      await r.commitAs("Copilot", ticket.prTitle);
      await r.push(featureBranch);
      const pulls = join(ws.dir, "pulls.json");
      const all = readPulls(pulls);
      const pr = { number: all.length + 1, title: ticket.prTitle, head: featureBranch, base: "main", body: `Builds ${specDir}/spec.md to the tests in ${specDir}/tests/.`, draft: true, state: "open" as const, author: "Copilot", comments: [] };
      writePulls(pulls, [...all, pr]);
      r.audit.agent("Copilot cloud agent", "pr.open", { pr: pr.number, files: files.length });
      r.step("agent", "Copilot cloud agent", "build", `Built the feature and opened draft PR #${pr.number} (offline stand-in: the recorded build in fixtures/prs/${ticket.key}/)`, `${files.length} files changed.`, { files });
      pr.draft = false;
      writePulls(pulls, [...all, pr]);
      r.step("signal", "Copilot cloud agent", "build", "PR ready", `Draft PR #${pr.number} marked ready for review.`);
      return pr.number;
    });

    // ---------- 04 Specialists by changed path ----------
    const changed = await changedFiles(ws.work, "main");
    r.changed = changed;
    const routing = routeSpecialists(changed);
    r.audit.agent("orchestrator-agent", "route", { decisions: routing.map((d) => ({ agent: d.agent, run: d.run, reason: d.reason })) });
    r.step("system", "orchestrator-agent", "specialists", "Chose specialists from the changed files", routing.map((d) => `${d.label}: ${d.run ? "runs" : "skipped"}`).join("; "), { routing });
    const order = r.reviewOrder(routing);
    const head = await git(ws.work, ["rev-parse", "HEAD"]);

    // ---------- Compare the three fix strategies on copies of the same PR ----------
    const strategies: StrategyResult[] = [];
    if (opts.compareStrategies) {
      await r.timed("strategy-comparison", async () => {
        for (const s of (["parallel", "comment", "sequential"] as Strategy[]).filter((s) => s !== strategy)) {
          const { result } = await r.runStrategy(s, order, head, `review/${s}-${ticket.slug}`, featurePr);
          strategies.push(result);
          r.log(`  strategy ${s}: ${result.conflicts} conflicts, ${result.issuesFixed}/${result.plannedIssues} fixed, ${result.commits} commits, ${(result.durationMs / 1000).toFixed(1)} s`);
        }
      });
    }

    // ---------- 05 Gates (and specialists, observability) on the PR branch ----------
    const main = await r.timed("review", () => r.runStrategy(strategy, order, head, featureBranch, featurePr));
    strategies.push(main.result);
    await r.push(featureBranch);
    const steps = main.steps;
    const final = main.final;
    const gatesGreen = GATES.every((g) => final.find((c) => c.agent === g.agent)?.passed);
    const perfSteps = steps.find((s) => s.agent === "performance-agent");
    const vitals = {
      before: ((perfSteps?.check.measurements?.vitals ?? final.find((c) => c.agent === "performance-agent")?.measurements?.vitals) as VitalsReport | undefined) ?? null,
      after: (final.find((c) => c.agent === "performance-agent")?.measurements?.vitals as VitalsReport | undefined) ?? null,
    };

    // ---------- 06 Deploy (optional, recommendation only) ----------
    const deployment = opts.deploy === false ? null : recommendDeployment(changed, final.flatMap((c) => c.findings).filter((f) => f.severity !== "info").length);
    if (deployment) r.step("agent", "deployment-agent", "deploy", `Recommends: ${deployment.strategy}${r.offlineLabel}`, deployment.why, { deployment });

    // ---------- Summaries ----------
    const summaries = steps.map((s) => ({ agent: s.agent, text: summarise(s) }));
    const prSummary = consolidatedSummary(ticket, steps, final, deployment, gatesGreen);
    await orch("github", "add_issue_comment", { issue_number: featurePr, body: prSummary });
    const commits: Commit[] = await log(ws.work, `main..${featureBranch}`);
    r.step("pr", "orchestrator-agent", "gates", "Posted the consolidated summary on the PR", `${summaries.length} agent summaries; ${commits.filter((c) => c.message.startsWith("@")).length} labelled fix commits.`);
    r.step("signal", "orchestrator-agent", "gates", gatesGreen ? "Gates green" : "Gates not green", gatesGreen ? "All five gates pass on the final commit." : "At least one gate still fails; the human sees why.", { gatesGreen });

    // ---------- Human gate 2 ----------
    const mergeDecision = await r.decide("merge", {
        runId,
        ticket: ticket.key,
        pr: featurePr,
        title: ticket.prTitle,
        summary: prSummary,
        gatesGreen,
        openFindings: final.flatMap((c) => c.findings).filter((f) => f.severity !== "info").length,
        needsHuman: final.flatMap((c) => c.findings).filter((f) => f.needsHuman).map((f) => f.message),
      },
      decisions,
    );
    r.step("human", mergeDecision.by, "merge-gate", mergeDecision.approved ? "Reviewed and merged the PR" : "Did not merge the PR", mergeDecision.note ?? "", { gate: "merge", approved: mergeDecision.approved });
    let followUp: TicketRun["followUp"] = null;
    if (mergeDecision.approved) {
      await r.humanMerge(featureBranch, featurePr, mergeDecision, ticket.prTitle);
      // ---------- Production -> next requirement ----------
      followUp = await r.timed("production", async () => {
        const obs = r.hub.forAgent("observability-agent");
        const impact = (await obs("new-relic", "analyze_deployment_impact", { entity_name: "fernhill-associate", deployment: ticket.key })) as { browser: { note: string }; followUp: { summary: string; why: string } };
        const created = (await obs("atlassian", "createJiraIssue", { projectKey: "FH", summary: impact.followUp.summary, description: `${impact.followUp.why}\n\nDrafted by @observability-agent from production telemetry after ${ticket.key} shipped (simulated telemetry).` })) as { key: string };
        r.step("agent", "observability-agent", "production", `Production telemetry -> drafted ${created.key} (simulated telemetry)`, `${impact.browser.note}. Next requirement: ${impact.followUp.summary}.`, { key: created.key });
        return { key: created.key, ...impact.followUp };
      });
    }

    return await finish(
      r,
      {
        ...base,
        status: mergeDecision.approved ? "merged" : "merge-rejected",
        pulls: { spec: specPr.number, feature: featurePr },
        routing: { changed, decisions: routing },
        steps,
        final,
        vitals,
        commits,
        summaries,
        prSummary,
        gatesGreen,
        deployment,
        followUp,
        strategies,
      },
      decisions,
    );
  } catch (error) {
    r.audit.system("run.failed", { error: (error as Error).message });
    throw error;
  } finally {
    await r.hub.close();
  }
}

async function finish(r: TicketRunner, partial: Partial<TicketRun> & Pick<TicketRun, "runId" | "ticket" | "mode" | "strategy" | "status" | "startedAt">, decisions: TicketRun["decisions"]): Promise<TicketRun> {
  const truth = loadGroundTruth(partial.ticket.key);
  const found = (partial.steps ?? []).map((s) => s.check);
  const run: TicketRun = {
    backlog: [],
    spec: { path: "", markdown: "", requirements: [], openQuestions: [], verification: "", followsTemplate: false },
    acceptanceTests: "",
    plan: { markdown: "", files: [], predicted: [] },
    pulls: { spec: 0, feature: 0 },
    routing: { changed: [], decisions: [] },
    steps: [],
    final: [],
    vitals: { before: null, after: null },
    commits: [],
    specCommits: [],
    summaries: [],
    prSummary: "",
    gatesGreen: false,
    deployment: null,
    followUp: null,
    strategies: [],
    ...partial,
    finishedAt: new Date().toISOString(),
    score: score(truth, found, partial.final ?? []),
    stageTimes: r.stageTimes,
    timeline: r.timeline,
    decisions,
    usage: r.llm?.usage ?? { calls: 0, inputTokens: 0, outputTokens: 0, usd: 0 },
    mcpCalls: r.hub.calls,
  };
  r.audit.system("run.finish", { status: run.status, caught: run.score.caught, fixed: run.score.fixed, planted: run.score.planted });
  writeFileSync(join(r.ws.dir, "run.json"), JSON.stringify(run, null, 2));
  return run;
}

/** Runs the gates on the unchanged sample app: anything they report there is a false alarm. */
export async function controlRun(perfRuns = PERF_RUNS): Promise<{ findings: Finding[]; checks: { agent: string; verdict: string; measurements?: Record<string, unknown> }[] }> {
  const ws = await createWorkspace(newRunId("control"));
  await git(ws.work, ["checkout", "-q", "-b", "control"]);
  await commitAll(ws.work, "control: no changes", identityFor("orchestrator-agent"), true);
  const hub = new McpHub({ work: ws.work, pullsFile: join(ws.dir, "pulls.json") });
  const app = await startApp(ws.work);
  try {
    const ctx = (agent: string): CheckContext => ({ work: ws.work, base: "main", changed: [], url: app.url, mcp: hub.forAgent(agent) });
    const checks = [
      await checkTests(ctx("qa-testrunner")),
      await checkAccessibility(ctx("accessibility-agent")),
      await checkPerformance(ctx("performance-agent"), perfRuns),
      await checkCodeReview(ctx("code-reviewer")),
      await checkSecurity(ctx("security-reviewer")),
      await checkDatabase(ctx("database-agent")),
      await checkApiContract(ctx("api-contract-agent")),
      await checkMobile(ctx("mobile-agent")),
      await checkInfrastructure(ctx("infrastructure-agent")),
      await checkObservability(ctx("observability-agent")),
    ];
    return { findings: checks.flatMap((c) => c.findings).filter((f) => f.severity !== "info"), checks: checks.map((c) => ({ agent: c.agent, verdict: c.verdict, measurements: c.measurements })) };
  } finally {
    await app.stop();
    await hub.close();
  }
}

/** The repo template helper on a fresh copy of the sample app: finds starter-kit gaps and drafts a PR. */
export async function templateHelperRun(): Promise<{ gaps: TemplateGaps; pr: number | null; branch: string | null; commit: string | null }> {
  const ws = await createWorkspace(newRunId("template"));
  const hub = new McpHub({ work: ws.work, pullsFile: join(ws.dir, "pulls.json") });
  try {
    const out = await draftGapFixPr(ws.work, hub.forAgent("github-repo-template-helper"));
    const commit = out.branch ? (await log(ws.work, `main..${out.branch}`)).map((c) => c.message)[0] ?? null : null;
    return { ...out, commit };
  } finally {
    await hub.close();
  }
}

export { closeBrowser, describeVitals, RUNS_DIR, HUMAN_REVIEWER };
