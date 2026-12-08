// Database specialist: loads the schema into an in-memory SQLite database and reads the query plan
// of every named query. A full scan or a temporary sort means a missing index.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Finding } from "../types.ts";
import { result, type CheckContext } from "../gates/context.ts";

export interface NamedQuery {
  name: string;
  sql: string;
}

export function parseQueries(text: string): NamedQuery[] {
  const out: NamedQuery[] = [];
  let name = "";
  let sql: string[] = [];
  const flush = () => {
    if (name && sql.length) out.push({ name, sql: sql.join(" ").trim() });
    sql = [];
  };
  for (const line of text.split("\n")) {
    const m = /^--\s*name:\s*(\S+)/.exec(line);
    if (m) {
      flush();
      name = m[1];
    } else if (line.trim() && !line.trim().startsWith("--")) sql.push(line.trim());
  }
  flush();
  return out;
}

export interface PlanReport {
  query: string;
  plan: string[];
  problem: string | null;
}

/** EXPLAIN QUERY PLAN for each query. Uses node:sqlite (built into Node.js 22.13+). */
export function explain(schema: string, queries: NamedQuery[]): PlanReport[] {
  const require = createRequire(import.meta.url);
  const { DatabaseSync } = require("node:sqlite") as typeof import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  db.exec(schema);
  const reports = queries.map((q) => {
    const rows = db.prepare(`EXPLAIN QUERY PLAN ${q.sql}`).all() as { detail: string }[];
    const plan = rows.map((r) => r.detail);
    const scan = plan.find((d) => /^SCAN \w+$/.test(d));
    const sort = plan.find((d) => d.includes("TEMP B-TREE"));
    const problem = scan ? `${scan}: reads every row` : sort ? `${sort}: sorts every matching row` : null;
    return { query: q.name, plan, problem };
  });
  db.close();
  return reports;
}

export async function checkDatabase(ctx: CheckContext) {
  const start = performance.now();
  const schema = readFileSync(join(ctx.work, "src/db/schema.sql"), "utf8");
  const queries = parseQueries(readFileSync(join(ctx.work, "src/db/queries.sql"), "utf8"));
  const plans = explain(schema, queries);
  const findings: Finding[] = plans
    .filter((p) => p.problem)
    .map((p) => ({
      agent: "database-agent",
      rule: "missing-index",
      severity: "medium" as const,
      file: "src/db/schema.sql",
      message: `Query ${p.query} has no usable index (${p.problem})`,
      evidence: p.plan.join(" | "),
    }));
  const verdict = findings.length === 0 ? `All ${plans.length} queries use an index.` : `${findings.length} of ${plans.length} queries scan or sort a whole table.`;
  return result("database-agent", null, start, findings, verdict, { plans });
}
