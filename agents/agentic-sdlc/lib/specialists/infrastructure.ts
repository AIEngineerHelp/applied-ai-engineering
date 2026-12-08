// Infrastructure specialist: the service descriptor needs a health check and resource limits, and
// anything that looks like a secret must come from a secret store, not a literal value.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import type { Finding } from "../types.ts";
import { result, type CheckContext } from "../gates/context.ts";

interface Service {
  healthCheck?: { path?: string };
  resources?: { cpu?: string; memory?: string };
  env?: { name: string; value?: string; secretRef?: string }[];
}

export function reviewService(service: Service): string[] {
  const problems: string[] = [];
  if (!service.healthCheck?.path) problems.push("no health check");
  if (!service.resources?.cpu || !service.resources?.memory) problems.push("no CPU or memory limit");
  for (const e of service.env ?? []) if (/KEY|SECRET|TOKEN|PASSWORD/i.test(e.name) && e.value !== undefined) problems.push(`${e.name} has a literal value; use secretRef`);
  return problems;
}

export async function checkInfrastructure(ctx: CheckContext) {
  const start = performance.now();
  const problems = reviewService(parse(readFileSync(join(ctx.work, "infra/service.yaml"), "utf8")) as Service);
  const workflow = join(ctx.work, ".github/workflows/ci.yml");
  if (existsSync(workflow) && !/^permissions:/m.test(readFileSync(workflow, "utf8"))) problems.push("CI workflow does not pin permissions");
  const findings: Finding[] = problems.map((p) => ({ agent: "infrastructure-agent", rule: "infrastructure", severity: "medium", file: "infra/service.yaml", message: p }));
  const verdict = findings.length === 0 ? "The service descriptor has a health check, limits, and secrets from the secret store." : `${findings.length} infrastructure problem(s).`;
  return result("infrastructure-agent", null, start, findings, verdict);
}
