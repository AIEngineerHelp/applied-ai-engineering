// The planning agents: product planner, requirements, spec and implementation planner.
// Offline they are deterministic stand-ins (rules over the ticket and the code); live, the agent's
// .agent.md body is the system prompt and Gemini writes the same documents. Both outputs are
// checked the same way: the spec must keep the template's sections exactly.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgent } from "../agent-pack.ts";
import { MODELS } from "../config.ts";
import type { McpCall } from "../gates/context.ts";
import type { Llm } from "../llm.ts";
import { PACK_DIR } from "../paths.ts";
import { routeSpecialists } from "../routing.ts";
import type { Ticket } from "../types.ts";

export const SYSTEM_NAME = "the associate app";

// ---------- Product planner ----------

export interface RankedTicket {
  key: string;
  summary: string;
  rice: number;
  boost: number;
  score: number;
  reason: string;
}

/** RICE (reach x impact x confidence / effort), with a boost when production telemetry shows the area is slow or failing. */
export function rankBacklog(tickets: Ticket[], golden: Record<string, { p75Ms: number; errorRate: number }>): RankedTicket[] {
  const degraded = Object.entries(golden).filter(([, g]) => g.p75Ms > 200 || g.errorRate > 0.01).map(([tx]) => tx.split(".")[0]);
  return tickets
    .map((t) => {
      const rice = Math.round((t.reach * t.impact * t.confidence) / t.effort);
      const text = `${t.summary} ${t.description}`.toLowerCase();
      const hit = degraded.find((area) => text.includes(area.replace(/s$/, "")));
      const boost = hit ? 1.25 : 1;
      const reason = `RICE ${t.reach} x ${t.impact} x ${t.confidence} / ${t.effort} = ${rice}${hit ? `; +25% because production telemetry shows "${hit}" is slow or failing` : ""}`;
      return { key: t.key, summary: t.summary, rice, boost, score: Math.round(rice * boost), reason };
    })
    .sort((a, b) => b.score - a.score);
}

// ---------- Requirements (EARS) ----------

export type EarsPattern = "Ubiquitous" | "Event-driven" | "State-driven" | "Unwanted behaviour" | "Optional feature";

export interface Requirement {
  id: string;
  pattern: EarsPattern;
  text: string;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const clean = (s: string) => s.trim().replace(/\.$/, "");

/** Rewrites one acceptance criterion as an EARS requirement. */
export function toEars(criterion: string, system = SYSTEM_NAME): { pattern: EarsPattern; text: string } {
  const c = clean(criterion);
  let m: RegExpExecArray | null;
  if ((m = /^when (.+?), (.+)$/i.exec(c))) return { pattern: "Event-driven", text: `When ${lowerFirst(m[1])}, ${system} shall ${lowerFirst(m[2])}.` };
  if ((m = /^if (.+?), then (.+)$/i.exec(c))) return { pattern: "Unwanted behaviour", text: `If ${lowerFirst(m[1])}, then ${system} shall ${lowerFirst(m[2])}.` };
  if ((m = /^while (.+?), (.+)$/i.exec(c))) return { pattern: "State-driven", text: `While ${lowerFirst(m[1])}, ${system} shall ${lowerFirst(m[2])}.` };
  if ((m = /^where (.+?), (.+)$/i.exec(c))) return { pattern: "Optional feature", text: `Where ${lowerFirst(m[1])}, ${system} shall ${lowerFirst(m[2])}.` };
  if ((m = /^the (.+?) shall (.+)$/i.exec(c))) return { pattern: "Ubiquitous", text: `The ${m[1]} shall ${m[2]}.` };
  return { pattern: "Ubiquitous", text: `${system.charAt(0).toUpperCase()}${system.slice(1)} shall ${lowerFirst(c)}.` };
}

const VAGUE: { pattern: RegExp; ask: (sentence: string) => string }[] = [
  { pattern: /\b(TBD|to be decided)\b|\?/i, ask: (s) => `The ticket leaves this open: "${s}" Who decides, and what is the answer?` },
  { pattern: /\b(fast|quickly|slow|responsive)\b/i, ask: (s) => `"${s}" How fast is fast enough? Give a measurable target, for example "stock results visible within 1 s at the 75th percentile on store Wi-Fi".` },
  { pattern: /\b(easy|simple|user-friendly|intuitive|appropriate)\b/i, ask: (s) => `"${s}" What would make this testable?` },
  { pattern: /\brename\b/i, ask: (s) => `"${s}" Which clients read the old name today, and how long must the old name keep working?` },
];

/** Sentences a requirements writer should ask about instead of guessing. */
export function findAmbiguities(ticket: Ticket): string[] {
  const sentences = `${ticket.description} ${ticket.acceptanceCriteria.join(". ")}`.match(/[^.!?]+[.!?]?/g) ?? [];
  const questions: string[] = [];
  for (const raw of sentences) {
    const sentence = raw.trim();
    const rule = VAGUE.find((v) => v.pattern.test(sentence));
    if (rule && sentence) questions.push(rule.ask(sentence));
  }
  return [...new Set(questions)];
}

const DEPENDENCY_HINTS: [RegExp, string][] = [
  [/stock|store/i, "Inventory data (`src/inventory.ts`; the inventory service in production)"],
  [/loyalty|member/i, "Loyalty API (tier lookup); needs a credential from the secret store"],
  [/email|customer/i, "Customer personal data: must stay out of logs and telemetry"],
  [/banner|marketing|tracker/i, "Marketing content and third-party tags (owned by the marketing team)"],
  [/rename|api/i, "API consumers: every client that reads the current response fields"],
  [/handheld|shortcut/i, "Store handhelds (installed web app manifest)"],
];

export const NON_FUNCTIONAL = [
  "- Accessibility: WCAG 2.2 AA, checked in a real browser (`skills/accessibility`).",
  "- Performance: LCP 2.5 s or less, INP 200 ms or less, CLS 0.1 or less (`skills/performance`).",
  "- Security: OWASP Top 10; no secrets in source; data never rendered as HTML (`skills/security`).",
  "- Observability: every new API handler runs in a span; no personal data in telemetry (`skills/observability`).",
].join("\n");

export const loadTemplate = () => readFileSync(join(PACK_DIR, "templates", "spec-template.md"), "utf8");

/** The `## ` headings of a Markdown document, in order. */
export const headings = (md: string) => md.split("\n").filter((l) => l.startsWith("## ")).map((l) => l.trim());

/** True when the spec has exactly the template's sections, in order, and no others. */
export function followsTemplate(spec: string, template = loadTemplate()): { ok: boolean; expected: string[]; actual: string[] } {
  const expected = headings(template);
  const actual = headings(spec);
  return { ok: expected.length === actual.length && expected.every((h, i) => h === actual[i]), expected, actual };
}

export interface SpecDraft {
  markdown: string;
  requirements: Requirement[];
  openQuestions: string[];
  verification: string;
}

export function draftSpecOffline(ticket: Ticket, template = loadTemplate()): SpecDraft {
  const requirements = ticket.acceptanceCriteria.map((c, i) => ({ id: `REQ-${i + 1}`, ...toEars(c) }));
  const openQuestions = findAmbiguities(ticket);
  const text = `${ticket.summary} ${ticket.description} ${ticket.acceptanceCriteria.join(" ")}`;
  const dependencies = DEPENDENCY_HINTS.filter(([p]) => p.test(text)).map(([, d]) => `- ${d}`);
  const values: Record<string, string> = {
    title: ticket.summary,
    ticket: ticket.key,
    summary: ticket.description,
    priority: ticket.priority,
    reporter: ticket.reporter,
    requirements: requirements.map((r) => `| ${r.id} | ${r.pattern} | ${r.text} |`).join("\n"),
    nonFunctional: NON_FUNCTIONAL,
    dependencies: dependencies.join("\n") || "None",
    openQuestions: openQuestions.length ? openQuestions.map((q, i) => `${i + 1}. ${q}`).join("\n") : "None",
    outOfScope: "None stated in the ticket.",
  };
  const markdown = template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? "None");
  const sections = headings(template).length;
  return { markdown, requirements, openQuestions, verification: `TEMPLATE VERIFICATION: loaded spec-template.md, ${sections} sections` };
}

const QUESTIONS_SCHEMA = { type: "object", properties: { questions: { type: "array", items: { type: "string" } } }, required: ["questions"] };

/** Cheap first pass (the small model): which parts of the ticket would force a guess? */
export async function screenAmbiguitiesLive(ticket: Ticket, llm: Llm): Promise<string[]> {
  const { json } = await llm.call({
    model: MODELS.cheap,
    system: "You review software tickets before anyone writes requirements. You never answer the questions yourself.",
    prompt: `List the questions a requirements writer must ask because this ticket is vague, undecided or untestable. Return {"questions": []} if there are none.\n\n${JSON.stringify(ticket, null, 2)}`,
    schema: QUESTIONS_SCHEMA,
  });
  return ((json as { questions?: unknown[] })?.questions ?? []).map(String);
}

export async function draftSpecLive(ticket: Ticket, llm: Llm, template = loadTemplate()): Promise<SpecDraft> {
  const agent = getAgent("requirements-agent");
  const screened = await screenAmbiguitiesLive(ticket, llm);
  const prompt = [
    "Write the spec for this ticket. Copy the template's structure exactly: the same ## headings, in the same order, no others.",
    "Fill every {{placeholder}}. Write requirements in EARS form in the table. Put anything ambiguous under Open questions instead of guessing.",
    screened.length ? `A first review found these questions; include them under Open questions:\n${screened.map((q) => `- ${q}`).join("\n")}` : "A first review found no open questions.",
    "Return only the Markdown.",
    "",
    "--- spec-template.md",
    template,
    "",
    "--- ticket",
    JSON.stringify(ticket, null, 2),
  ].join("\n");
  let markdown = "";
  // One retry if the model changes the template's sections: the agent file says EXACTLY.
  for (let attempt = 0; attempt < 2; attempt++) {
    markdown = (await llm.call({ model: MODELS.agent, system: agent.body, prompt: attempt === 0 ? prompt : `${prompt}\n\nYour last answer changed the template's sections. Use exactly: ${headings(template).join(" / ")}` })).text.trim();
    if (followsTemplate(markdown, template).ok) break;
  }
  const requirements = [...markdown.matchAll(/^\| (REQ-\d+) \| ([^|]+) \| ([^|]+) \|$/gm)].map((m) => ({ id: m[1], pattern: m[2].trim() as EarsPattern, text: m[3].trim() }));
  const questionsBlock = markdown.split("## 6. Open questions")[1]?.split("\n## ")[0] ?? "";
  const openQuestions = questionsBlock.split("\n").filter((l) => /^\d+\.\s/.test(l.trim())).map((l) => l.trim().replace(/^\d+\.\s*/, ""));
  return { markdown, requirements, openQuestions, verification: `TEMPLATE VERIFICATION: loaded spec-template.md, ${headings(template).length} sections` };
}

// ---------- Spec agent ----------

export function testKind(text: string): string {
  if (/dialog|show|list|banner|return them|shortcut/i.test(text)) return "End-to-end (Playwright)";
  return "Unit";
}

export function acceptanceTests(ticket: Ticket, requirements: Requirement[]): string {
  const rows = requirements.map((r, i) => {
    const m = /^(When|If|While|Where) (.+?),(?: then)? .+? shall (.+)\.$/.exec(r.text);
    const given = r.pattern === "State-driven" || r.pattern === "Optional feature" ? `Given ${m?.[2] ?? "the app is open"}` : "Given the associate app is open on a store handheld";
    const when = r.pattern === "Event-driven" || r.pattern === "Unwanted behaviour" ? `When ${m?.[2] ?? "the associate acts"}` : "When the associate uses the feature";
    const then = `Then it shall ${m?.[3] ?? r.text.replace(/^.+? shall /, "").replace(/\.$/, "")}`;
    return `### TC-${i + 1} (traces ${r.id}) · ${testKind(r.text)}\n\n- ${given}\n- ${when}\n- ${then}\n`;
  });
  rows.push(
    `### TC-${requirements.length + 1} (non-functional) · Accessibility (axe-core, WCAG 2.2 AA)\n\n- Given every state this feature adds\n- When axe-core runs with the WCAG 2.2 A and AA tags and the dialog keyboard check runs\n- Then there are no violations\n`,
    `### TC-${requirements.length + 2} (non-functional) · Performance (Web Vitals)\n\n- Given the page is loaded fresh three times\n- When the feature's main interaction is used\n- Then the median LCP is 2.5 s or less, INP 200 ms or less and CLS 0.1 or less\n`,
  );
  return `# Acceptance tests: ${ticket.summary}\n\n<!-- Written by @spec-agent from spec.md. One test case per requirement; IDs trace back to the spec. -->\n\n${rows.join("\n")}`;
}

// ---------- Implementation planner ----------

const STOP = new Set(["product", "products", "shows", "first", "their", "which", "would", "should", "customer", "associate", "lookup"]);

export function keywords(ticket: Ticket): string[] {
  const words = `${ticket.summary} ${ticket.acceptanceCriteria.join(" ")}`.toLowerCase().match(/[a-z]{4,}/g) ?? [];
  return [...new Set(words.filter((w) => !STOP.has(w)))].slice(0, 8);
}

export interface Plan {
  markdown: string;
  files: string[];
  predicted: string[];
}

export async function planImplementation(ticket: Ticket, requirements: Requirement[], openQuestions: string[], mcp: McpCall): Promise<Plan> {
  const hits = new Map<string, number>();
  for (const word of keywords(ticket)) {
    const res = (await mcp("github", "search_code", { query: word })) as { items: { path: string }[] };
    for (const item of res.items) if (/^(src|public|contracts)\/|^server\.ts$/.test(item.path) && !item.path.endsWith(".svg")) hits.set(item.path, (hits.get(item.path) ?? 0) + 1);
  }
  const files = [...hits.entries()].sort((a, b) => b[1] - a[1]).map(([f]) => f).slice(0, 8);
  const predicted = routeSpecialists(files).filter((r) => r.run).map((r) => r.agent);
  const markdown = [
    `# Implementation plan: ${ticket.summary}`,
    "",
    `<!-- Written by @implementation-planner from spec.md and a search of the code. Copilot cloud agent builds to sdd/${ticket.slug}/tests/. -->`,
    "",
    "## Files the search points to",
    "",
    ...(files.length ? files.map((f) => `- \`${f}\` (${hits.get(f)} matching term${hits.get(f) === 1 ? "" : "s"})`) : ["- No existing file matched; this is new code."]),
    "",
    "## Order of work",
    "",
    "1. Data and API first (`src/`), with unit tests for every branch.",
    "2. Update `contracts/openapi.json` additively if a response changes.",
    "3. Browser code (`public/`) last; no `innerHTML` with data; every control named.",
    `4. Make every test case in \`sdd/${ticket.slug}/tests/acceptance.md\` pass (${requirements.length} requirements).`,
    "",
    "## Specialists this change will probably need",
    "",
    predicted.length ? predicted.map((a) => `- @${a}`).join("\n") : "- None predicted from the files above. The orchestrator decides from the real diff.",
    "",
    "## Risks",
    "",
    openQuestions.length ? `- ${openQuestions.length} open question(s) in the spec. Build the unambiguous parts first.` : "- None beyond the quality gates.",
    "",
  ].join("\n");
  return { markdown, files, predicted };
}
