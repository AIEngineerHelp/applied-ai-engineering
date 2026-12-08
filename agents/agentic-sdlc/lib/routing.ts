// Which specialists a pull request needs, decided only by the paths it changes. Pure and tested:
// the orchestrator never runs all 17 agents, only the ones the files call for.

export interface SpecialistRule {
  agent: string;
  label: string;
  patterns: RegExp[];
  why: string;
}

export const SPECIALIST_RULES: SpecialistRule[] = [
  { agent: "database-agent", label: "Database", patterns: [/^src\/db\//, /\.sql$/, /(^|\/)migrations\//], why: "schema or queries changed" },
  { agent: "api-contract-agent", label: "API contract", patterns: [/^contracts\//, /^src\/api\.ts$/, /openapi\.(json|ya?ml)$/], why: "the API or its contract changed" },
  { agent: "mobile-agent", label: "Mobile", patterns: [/^mobile\//, /\.webmanifest$/], why: "the handheld manifest changed" },
  { agent: "infrastructure-agent", label: "Infrastructure", patterns: [/^infra\//, /(^|\/)Dockerfile$/, /^\.github\/workflows\//], why: "deployment or CI config changed" },
];

/** The five quality gates. Always all five, always in this order: security last, so it sees every fix. */
export const GATES = [
  { gate: 1, agent: "qa-testrunner", fixer: "test-author", label: "Tests" },
  { gate: 2, agent: "accessibility-agent", fixer: "accessibility-agent", label: "Accessibility" },
  { gate: 3, agent: "performance-agent", fixer: "performance-agent", label: "Performance" },
  { gate: 4, agent: "code-reviewer", fixer: "code-reviewer", label: "Code review" },
  { gate: 5, agent: "security-reviewer", fixer: "security-reviewer", label: "Security" },
] as const;

export interface RoutingDecision {
  agent: string;
  label: string;
  run: boolean;
  files: string[];
  reason: string;
}

export function routeSpecialists(changed: string[]): RoutingDecision[] {
  return SPECIALIST_RULES.map((rule) => {
    const files = changed.filter((f) => rule.patterns.some((p) => p.test(f)));
    return {
      agent: rule.agent,
      label: rule.label,
      run: files.length > 0,
      files,
      reason: files.length > 0 ? `${rule.why}: ${files.join(", ")}` : "no matching files changed",
    };
  });
}

/** Who fixes what a checking agent finds (the test runner reports; the test author writes tests). */
export function fixerFor(agent: string): string {
  return GATES.find((g) => g.agent === agent)?.fixer ?? agent;
}
