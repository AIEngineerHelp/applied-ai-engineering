// A run works on real git repositories: a bare "origin" (standing in for GitHub) and a clone
// (standing in for Copilot cloud agent's checkout). Both live in the git-ignored runs/ folder.
// The sample app has no dependencies: Node.js runs its TypeScript directly (type stripping).
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { FIXTURES_DIR, RUNS_DIR, SAMPLE_APP_DIR } from "./paths.ts";
import { commitAll, git, identityFor } from "./git.ts";

export interface Workspace {
  runId: string;
  dir: string;
  origin: string;
  work: string;
}

export function newRunId(prefix: string): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");
  return `${stamp}-${prefix}-${Math.random().toString(36).slice(2, 6)}`;
}

export async function createWorkspace(runId: string): Promise<Workspace> {
  const dir = join(RUNS_DIR, runId);
  const seed = join(dir, "seed");
  const origin = join(dir, "origin.git");
  const work = join(dir, "work");
  mkdirSync(dir, { recursive: true });
  cpSync(SAMPLE_APP_DIR, seed, { recursive: true, filter: (src) => !src.includes("node_modules") });
  await git(seed, ["init", "-q", "-b", "main"]);
  await commitAll(seed, "chore: Fernhill Associate 1.4.0", identityFor("Fernhill engineering"));
  await git(dir, ["clone", "-q", "--bare", seed, origin]);
  await git(dir, ["clone", "-q", origin, work]);
  rmSync(seed, { recursive: true, force: true });
  return { runId, dir, origin, work };
}

/** Files of a PR fixture, as paths relative to the fixture's files/ folder. */
export function prFixtureFiles(ticket: string): string[] {
  const root = join(FIXTURES_DIR, "prs", ticket, "files");
  const out: string[] = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d)) {
      const p = join(d, entry);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(root, p));
    }
  };
  if (existsSync(root)) walk(root);
  return out.sort();
}

/** The build step's offline stand-in: copies what "Copilot cloud agent" wrote for this ticket. */
export function applyPrFixture(ticket: string, work: string): string[] {
  const root = join(FIXTURES_DIR, "prs", ticket, "files");
  cpSync(root, work, { recursive: true });
  return prFixtureFiles(ticket);
}
