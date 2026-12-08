// API contract specialist: compares the OpenAPI contract on the branch with the one on main.
// Removed properties, removed operations, newly required inputs and type changes are breaking.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "../git.ts";
import type { Finding } from "../types.ts";
import { result, type CheckContext } from "../gates/context.ts";

interface Schema {
  type?: string;
  required?: string[];
  properties?: Record<string, Schema & { deprecated?: boolean }>;
  $ref?: string;
}
interface Contract {
  paths: Record<string, Record<string, { parameters?: { name: string; required?: boolean }[] }>>;
  components?: { schemas?: Record<string, Schema> };
}

export interface Breaking {
  where: string;
  change: string;
}

export function diffContracts(before: Contract, after: Contract): Breaking[] {
  const out: Breaking[] = [];
  for (const [path, ops] of Object.entries(before.paths)) {
    for (const method of Object.keys(ops)) {
      if (!after.paths[path]?.[method]) out.push({ where: `${method.toUpperCase()} ${path}`, change: "operation removed" });
      const newRequired = (after.paths[path]?.[method]?.parameters ?? []).filter((p) => p.required && !(ops[method].parameters ?? []).some((q) => q.name === p.name));
      for (const p of newRequired) out.push({ where: `${method.toUpperCase()} ${path}`, change: `new required parameter ${p.name}` });
    }
  }
  const beforeSchemas = before.components?.schemas ?? {};
  const afterSchemas = after.components?.schemas ?? {};
  for (const [name, schema] of Object.entries(beforeSchemas)) {
    const next = afterSchemas[name];
    if (!next) {
      out.push({ where: name, change: "schema removed" });
      continue;
    }
    for (const [prop, def] of Object.entries(schema.properties ?? {})) {
      const now = next.properties?.[prop];
      if (!now) out.push({ where: `${name}.${prop}`, change: "property removed" });
      else if (def.type && now.type && def.type !== now.type) out.push({ where: `${name}.${prop}`, change: `type changed from ${def.type} to ${now.type}` });
    }
  }
  return out;
}

export async function checkApiContract(ctx: CheckContext) {
  const start = performance.now();
  const file = "contracts/openapi.json";
  const before = JSON.parse(await git(ctx.work, ["show", `${ctx.base}:${file}`])) as Contract;
  const after = JSON.parse(readFileSync(join(ctx.work, file), "utf8")) as Contract;
  const breaking = diffContracts(before, after);
  const findings: Finding[] = breaking.map((b) => ({
    agent: "api-contract-agent",
    rule: "breaking-change",
    severity: "high",
    file,
    message: `Breaking API change: ${b.where} ${b.change}. Clients still reading it will break.`,
  }));
  const verdict = findings.length === 0 ? "The API contract change is backwards compatible." : `${findings.length} breaking change${findings.length === 1 ? "" : "s"} in the API contract.`;
  return result("api-contract-agent", null, start, findings, verdict, { breaking });
}
