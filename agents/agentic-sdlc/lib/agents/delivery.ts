// Deployment agent (optional, recommends only) and the repo template helper (starter-kit gaps).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import type { McpCall } from "../gates/context.ts";
import { PACK_DIR } from "../paths.ts";

// ---------- Deployment agent ----------

export interface DeployRecommendation {
  strategy: string;
  steps: string[];
  why: string;
}

export function recommendDeployment(changed: string[], openFindings: number): DeployRecommendation {
  const db = changed.some((f) => f.startsWith("src/db/") || f.endsWith(".sql"));
  const contract = changed.some((f) => f.startsWith("contracts/"));
  const infra = changed.some((f) => f.startsWith("infra/"));
  const ui = changed.some((f) => f.startsWith("public/"));
  const steps: string[] = [];
  if (db) steps.push("Run the schema migration first. The new index is additive, so it can be created online before the code ships.");
  if (infra) steps.push("Apply infra/service.yaml through the platform pipeline; confirm any new secret exists in the secret store before the rollout.");
  if (contract) steps.push("Deploy the API before any client. Keep deprecated fields until every client has moved; track their use in New Relic.");
  if (ui) steps.push("Turn the feature on for one store (Kendal) behind a flag, watch Web Vitals and errors in New Relic for a day, then all stores.");
  steps.push("Roll back by turning the flag off or redeploying the previous build; nothing in this change is one-way.");
  const strategy = db ? "Migrate, then canary" : contract ? "API first, then canary" : ui ? "Feature flag, one store first" : "Standard rollout";
  const why = `${[db && "schema", contract && "API contract", infra && "infrastructure", ui && "browser code"].filter(Boolean).join(", ") || "server code"} changed${openFindings ? `; ${openFindings} finding(s) still open, so do not merge yet` : ""}.`;
  return { strategy, steps, why };
}

// ---------- Repo template helper ----------

export const STARTER_FILES = ["AGENTS.md", ".github/copilot-instructions.md", ".github/workflows/ci.yml"];

export interface TemplateGaps {
  missingFiles: string[];
  missingJobs: string[];
  presentJobs: string[];
}

interface Workflow {
  jobs?: Record<string, unknown>;
  [key: string]: unknown;
}

export function findGaps(work: string): TemplateGaps {
  const missingFiles = STARTER_FILES.filter((f) => !existsSync(join(work, f)));
  const starter = parse(readFileSync(join(PACK_DIR, "starter-kit", ".github/workflows/ci.yml"), "utf8")) as Workflow;
  const ciPath = join(work, ".github/workflows/ci.yml");
  const current = existsSync(ciPath) ? (parse(readFileSync(ciPath, "utf8")) as Workflow) : { jobs: {} };
  const presentJobs = Object.keys(current.jobs ?? {});
  const missingJobs = Object.keys(starter.jobs ?? {}).filter((j) => !presentJobs.includes(j));
  return { missingFiles, missingJobs, presentJobs };
}

/** Adds the missing starter-kit jobs to the repo's workflow without touching the jobs it already has. */
export function mergeWorkflow(work: string, missingJobs: string[]): string {
  const starter = parse(readFileSync(join(PACK_DIR, "starter-kit", ".github/workflows/ci.yml"), "utf8")) as Workflow;
  const current = parse(readFileSync(join(work, ".github/workflows/ci.yml"), "utf8")) as Workflow;
  current.jobs = { ...(current.jobs ?? {}) };
  for (const job of missingJobs) current.jobs[job] = starter.jobs?.[job];
  return `# CI gates aligned with the starter kit by @github-repo-template-helper.\n${stringify(current, { lineWidth: 0 })}`;
}

export async function draftGapFixPr(work: string, mcp: McpCall): Promise<{ gaps: TemplateGaps; pr: number | null; branch: string | null }> {
  const gaps = findGaps(work);
  if (gaps.missingFiles.length === 0 && gaps.missingJobs.length === 0) return { gaps, pr: null, branch: null };
  const branch = "template/starter-kit-gaps";
  const files = gaps.missingFiles.map((f) => ({ path: f, content: readFileSync(join(PACK_DIR, "starter-kit", f), "utf8") }));
  if (gaps.missingJobs.length && !gaps.missingFiles.includes(".github/workflows/ci.yml")) files.push({ path: ".github/workflows/ci.yml", content: mergeWorkflow(work, gaps.missingJobs) });
  await mcp("github", "create_branch", { branch, from_branch: "main" });
  await mcp("github", "push_files", { branch, message: `@github-repo-template-helper: Add missing starter-kit CI gates (${gaps.missingJobs.join(", ")})`, files });
  const pr = (await mcp("github", "create_pull_request", {
    title: "Align with the starter kit: CI gates",
    head: branch,
    base: "main",
    draft: true,
    body: `This repository's CI runs ${gaps.presentJobs.join(", ") || "no jobs"}. The starter kit also runs ${gaps.missingJobs.join(", ")}. This draft adds those jobs and leaves the existing ones untouched. An engineer reviews and merges it.`,
  })) as { number: number };
  return { gaps, pr: pr.number, branch };
}
