// Thin wrappers around the git CLI. Every agent and human commit in a run is a real git commit.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface Identity {
  name: string;
  email: string;
}

export function identityFor(actor: string): Identity {
  const slug = actor.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return { name: actor, email: `${slug}@agents.fernhill.example` };
}

export async function git(cwd: string, args: string[], identity?: Identity): Promise<string> {
  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    ...(identity
      ? { GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email, GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email }
      : {}),
  };
  const { stdout } = await run("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], { cwd, env, maxBuffer: 32 * 1024 * 1024 });
  return stdout.trim();
}

/** Like git(), but returns the exit status instead of throwing (for merges that may conflict). */
export async function gitTry(cwd: string, args: string[], identity?: Identity): Promise<{ ok: boolean; out: string }> {
  try {
    return { ok: true, out: await git(cwd, args, identity) };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string };
    return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

export async function commitAll(cwd: string, message: string, identity: Identity, allowEmpty = false): Promise<string | null> {
  await git(cwd, ["add", "-A"]);
  const status = await git(cwd, ["status", "--porcelain"]);
  if (!status && !allowEmpty) return null;
  await git(cwd, ["commit", "-q", ...(allowEmpty ? ["--allow-empty"] : []), "-m", message], identity);
  return git(cwd, ["rev-parse", "--short", "HEAD"]);
}

export async function changedFiles(cwd: string, base: string, head = "HEAD"): Promise<string[]> {
  const out = await git(cwd, ["diff", "--name-only", `${base}...${head}`]);
  return out ? out.split("\n") : [];
}

/** Line numbers each file gained between base and head (for diff coverage). */
export async function addedLines(cwd: string, base: string, head = "HEAD"): Promise<Map<string, Set<number>>> {
  const out = await git(cwd, ["diff", "-U0", `${base}...${head}`]);
  const result = new Map<string, Set<number>>();
  let file = "";
  for (const line of out.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line.startsWith("+++ b/") ? line.slice(6) : "";
      if (file && !result.has(file)) result.set(file, new Set());
    } else if (line.startsWith("@@") && file) {
      const m = /\+(\d+)(?:,(\d+))?/.exec(line);
      if (!m) continue;
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      for (let i = 0; i < count; i++) result.get(file)!.add(start + i);
    }
  }
  return result;
}

export async function log(cwd: string, range: string): Promise<{ sha: string; author: string; message: string; files: string[] }[]> {
  const out = await git(cwd, ["log", "--reverse", "--name-only", "--format=%x1e%h%x1f%an%x1f%s", range]);
  return out
    .split("\x1e")
    .filter((chunk) => chunk.trim())
    .map((chunk) => {
      const [header, ...rest] = chunk.trim().split("\n");
      const [sha, author, message] = header.split("\x1f");
      return { sha, author, message, files: rest.filter(Boolean) };
    });
}
