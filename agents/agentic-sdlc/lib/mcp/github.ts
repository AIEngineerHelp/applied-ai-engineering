// Mock GitHub MCP server over a local git repository. Tool names follow the GitHub MCP server
// (get_file_contents, search_code, create_branch, push_files, create_pull_request,
// add_issue_comment, list_commits). There is deliberately no merge tool: merging is a human act.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { git, identityFor, log } from "../git.ts";
import { fail, json } from "./util.ts";

export interface PullRequest {
  number: number;
  title: string;
  head: string;
  base: string;
  body: string;
  draft: boolean;
  state: "open" | "merged" | "closed";
  author: string;
  comments: { author: string; body: string }[];
  mergedBy?: string;
}

export function readPulls(file: string): PullRequest[] {
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as PullRequest[]) : [];
}
export function writePulls(file: string, pulls: PullRequest[]) {
  writeFileSync(file, JSON.stringify(pulls, null, 2));
}

export function createGithubServer(opts: { work: string; pullsFile: string; actor: string }) {
  const { work, pullsFile, actor } = opts;
  const server = new McpServer({ name: "github (mock, local git)", version: "1.0.0" });
  const repo = { owner: z.string().optional(), repo: z.string().optional() };

  server.registerTool(
    "get_file_contents",
    { description: "Read a file at a ref.", inputSchema: z.object({ ...repo, path: z.string(), ref: z.string().optional() }) },
    async ({ path, ref }) => {
      try {
        return json({ path, ref: ref ?? "HEAD", content: await git(work, ["show", `${ref ?? "HEAD"}:${path}`]) });
      } catch {
        return fail(`${path} not found at ${ref ?? "HEAD"}`);
      }
    },
  );
  server.registerTool(
    "search_code",
    { description: "Search the repository's code (case-insensitive).", inputSchema: z.object({ ...repo, query: z.string(), perPage: z.number().optional() }) },
    async ({ query, perPage }) => {
      const out = await git(work, ["grep", "-n", "-i", "-I", "-e", query, "HEAD", "--", ".", ":!*.svg"]).catch(() => "");
      const items = out
        .split("\n")
        .filter(Boolean)
        .slice(0, perPage ?? 30)
        .map((line) => {
          const [, path, n, ...text] = line.split(":");
          return { path, line: Number(n), text: text.join(":").trim() };
        });
      return json({ total: items.length, items });
    },
  );
  server.registerTool(
    "create_branch",
    { description: "Create a branch from another branch.", inputSchema: z.object({ ...repo, branch: z.string(), from_branch: z.string().optional() }) },
    async ({ branch, from_branch }) => {
      await git(work, ["branch", branch, from_branch ?? "main"]);
      await git(work, ["push", "-q", "origin", branch]);
      return json({ branch });
    },
  );
  server.registerTool(
    "push_files",
    {
      description: "Commit files to a branch and push.",
      inputSchema: z.object({ ...repo, branch: z.string(), message: z.string(), files: z.array(z.object({ path: z.string(), content: z.string() })) }),
    },
    async ({ branch, message, files }) => {
      await git(work, ["checkout", "-q", branch]);
      for (const f of files) {
        mkdirSync(dirname(join(work, f.path)), { recursive: true });
        writeFileSync(join(work, f.path), f.content);
      }
      await git(work, ["add", ...files.map((f) => f.path)]);
      await git(work, ["commit", "-q", "-m", message], identityFor(actor));
      await git(work, ["push", "-q", "origin", branch]);
      return json({ branch, sha: await git(work, ["rev-parse", "--short", "HEAD"]) });
    },
  );
  server.registerTool(
    "create_pull_request",
    {
      description: "Open a pull request.",
      inputSchema: z.object({ ...repo, title: z.string(), head: z.string(), base: z.string(), body: z.string().optional(), draft: z.boolean().optional() }),
    },
    async ({ title, head, base, body, draft }) => {
      const pulls = readPulls(pullsFile);
      const pr: PullRequest = { number: pulls.length + 1, title, head, base, body: body ?? "", draft: draft ?? false, state: "open", author: actor, comments: [] };
      pulls.push(pr);
      writePulls(pullsFile, pulls);
      return json({ number: pr.number, url: `local://pulls/${pr.number}`, draft: pr.draft });
    },
  );
  server.registerTool(
    "add_issue_comment",
    { description: "Comment on a pull request or issue.", inputSchema: z.object({ ...repo, issue_number: z.number(), body: z.string() }) },
    async ({ issue_number, body }) => {
      const pulls = readPulls(pullsFile);
      const pr = pulls.find((p) => p.number === issue_number);
      if (!pr) return fail(`pull request ${issue_number} not found`);
      pr.comments.push({ author: actor, body });
      writePulls(pullsFile, pulls);
      return json({ ok: true, comments: pr.comments.length });
    },
  );
  server.registerTool(
    "list_commits",
    { description: "List commits on a branch since its base.", inputSchema: z.object({ ...repo, sha: z.string(), base: z.string().optional() }) },
    async ({ sha, base }) => json({ commits: await log(work, base ? `${base}..${sha}` : sha) }),
  );
  return server;
}
