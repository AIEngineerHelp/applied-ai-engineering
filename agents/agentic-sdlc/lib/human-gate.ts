// Decisions given up front on the command line (--approve-merge and friends).
//
// A pre-given approval is a convenience for scripted runs, not a way around the human gate:
// --approve-merge applies only when every gate is green. When a gate is red the run stops and
// asks (terminal or web app) unless one of two explicit, audited flags says otherwise:
//   --confirm-rotated              the only thing left is a leaked key in pushed history, and the
//                                  person running this confirms it has been rotated;
//   --approve-merge-even-if-red    merge with red gates anyway (the note records it).
import { HUMAN_REVIEWER } from "./config.ts";
import type { Decision, GateInfo } from "./orchestrator.ts";

export type Gate = "spec" | "merge";

/** A decision from flags, or null when a person must decide. `warn` explains why a flag was not applied. */
export function flagDecision(gate: Gate, info: Pick<GateInfo, "gatesGreen" | "openFindings" | "needsHuman">, flags: ReadonlySet<string>): { decision: Decision | null; warn?: string } {
  if (flags.has(`--reject-${gate}`)) return { decision: { approved: false, by: HUMAN_REVIEWER, note: `rejected with --reject-${gate}` } };
  if (gate === "spec") return { decision: flags.has("--approve-spec") ? { approved: true, by: HUMAN_REVIEWER, note: "approved with --approve-spec" } : null };

  if (flags.has("--approve-merge-even-if-red")) {
    const note = info.gatesGreen ? "approved with --approve-merge-even-if-red (gates were green)" : "OVERRIDE: approved with --approve-merge-even-if-red although at least one gate was red";
    return { decision: { approved: true, by: HUMAN_REVIEWER, note } };
  }
  if (!flags.has("--approve-merge")) return { decision: null };
  if (info.gatesGreen) return { decision: { approved: true, by: HUMAN_REVIEWER, note: "approved with --approve-merge (all gates green)" } };

  const onlyRotation = (info.openFindings ?? 0) === 0 && (info.needsHuman?.length ?? 0) > 0;
  if (onlyRotation && flags.has("--confirm-rotated")) {
    return { decision: { approved: true, by: HUMAN_REVIEWER, note: `approved with --approve-merge --confirm-rotated: the person running this confirmed the leaked key was rotated (${info.needsHuman!.length} item)` } };
  }
  const why = onlyRotation
    ? "a leaked key is still in the pushed history; rotate it, then re-run with --confirm-rotated, or decide here"
    : `${info.openFindings ?? "some"} finding(s) are still open`;
  return { decision: null, warn: `--approve-merge was not applied because the gates are red: ${why}. Use --approve-merge-even-if-red to override.` };
}
