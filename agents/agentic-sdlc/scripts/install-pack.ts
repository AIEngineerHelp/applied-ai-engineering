// npm run install-pack -- --target <dir> [--mode org|repo] [--write] [--force] [--with-starter-kit] [--with-workflow]
//
// Copies the agent pack into a checkout. Dry run by default: it prints what it would copy.
//   --mode org   (default) an organisation's .github-private checkout: agents/ at the root, which
//                makes every agent available in every repository of the organisation.
//   --mode repo  one repository: .github/agents/, .github/skills/, .github/prompts/.
// It never overwrites an existing file unless --force. It never enables the agentic-review
// workflow unless --with-workflow, and only in repo mode.
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { loadAgents, validateAgent } from "../lib/agent-pack.ts";
import { PACK_DIR } from "../lib/paths.ts";

export interface CopyPlan {
  from: string;
  to: string;
  exists: boolean;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const p = join(dir, entry);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

export function planInstall(target: string, mode: "org" | "repo", opts: { starterKit?: boolean; workflow?: boolean } = {}): CopyPlan[] {
  const layout: [string, string][] =
    mode === "org"
      ? [
          ["agents", "agents"],
          ["skills", "skills"],
          ["prompts", "prompts"],
          ["templates", "templates"],
        ]
      : [
          ["agents", ".github/agents"],
          ["skills", ".github/skills"],
          ["prompts", ".github/prompts"],
          ["templates", ".github/templates"],
        ];
  if (opts.starterKit && mode === "repo") layout.push(["starter-kit", "."]);
  const plan: CopyPlan[] = [];
  for (const [src, dest] of layout) {
    for (const file of walk(join(PACK_DIR, src))) {
      const to = join(target, dest, relative(join(PACK_DIR, src), file));
      plan.push({ from: file, to, exists: existsSync(to) });
    }
  }
  if (opts.workflow && mode === "repo") {
    const to = join(target, ".github/workflows/agentic-review.yml");
    plan.push({ from: join(PACK_DIR, "workflows", "agentic-review.yml"), to, exists: existsSync(to) });
  }
  return plan;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const args = process.argv.slice(2);
  const value = (f: string) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
  const target = value("--target");
  const mode = (value("--mode") ?? "org") as "org" | "repo";
  if (!target || !["org", "repo"].includes(mode)) {
    console.error("usage: npm run install-pack -- --target <dir> [--mode org|repo] [--write] [--force] [--with-starter-kit] [--with-workflow]");
    process.exit(2);
  }
  const problems = loadAgents().flatMap((a) => validateAgent(a).map((p) => `${a.file}: ${p}`));
  if (problems.length) {
    console.error(`The pack has invalid agent files; fix them first:\n${problems.join("\n")}`);
    process.exit(1);
  }
  const write = args.includes("--write");
  const force = args.includes("--force");
  if (args.includes("--with-workflow") && mode !== "repo") console.warn("--with-workflow only applies to --mode repo; skipping the workflow.");
  const plan = planInstall(resolve(target), mode, { starterKit: args.includes("--with-starter-kit"), workflow: args.includes("--with-workflow") });
  let copied = 0;
  for (const item of plan) {
    const skip = item.exists && !force;
    console.log(`${skip ? "skip (exists)" : write ? "copy" : "would copy"}  ${relative(PACK_DIR, item.from)}  ->  ${item.to}`);
    if (write && !skip) {
      mkdirSync(dirname(item.to), { recursive: true });
      cpSync(item.from, item.to);
      copied++;
    }
  }
  console.log(write ? `\nCopied ${copied} file(s).` : `\nDry run: nothing written. Add --write to copy ${plan.filter((p) => !p.exists || force).length} file(s).`);
}
