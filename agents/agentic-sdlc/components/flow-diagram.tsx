import { cx } from "./ui";

type Node = { kind: "agent" | "human"; n?: string; title: string; text: string; optional?: boolean; signal?: string };

const FLOW: Node[] = [
  { kind: "agent", n: "01", title: "Requirements", text: "EARS spec, test cases and a plan from the ticket; asks when it is ambiguous" },
  { kind: "human", title: "Approve the spec", text: "A person merges the Spec Approval PR", signal: "Spec merged" },
  { kind: "agent", n: "02", title: "Build", text: "Copilot cloud agent builds to the spec's tests and opens a draft PR", signal: "PR ready" },
  { kind: "agent", n: "03", title: "Specialists", text: "Only if the files need them: database, API contract, mobile, infrastructure" },
  { kind: "agent", n: "04", title: "Quality gates", text: "Always, in this order: tests, accessibility, performance, code review, security (last, sees every fix)" },
  { kind: "agent", n: "05", title: "Observe", text: "Instruments the code before the merge; New Relic by default" },
  { kind: "agent", n: "06", title: "Deploy", text: "Recommends the best way to ship", optional: true, signal: "Gates green" },
  { kind: "human", title: "Review and merge", text: "A person reads one summary per agent and merges" },
  { kind: "agent", title: "Production", text: "Telemetry becomes the next requirement, back to 01" },
];

/** The end-to-end flow from the talk, as a wrapping row of boxes (no images, readable at any width). */
export function FlowDiagram() {
  return (
    <div>
      <ol className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {FLOW.map((node, i) => (
          <li
            key={node.title}
            className={cx(
              "relative rounded-xl border p-3.5",
              node.kind === "human" ? "border-ink bg-ink text-paper" : "border-accent/40 bg-accent-soft text-ink",
              node.optional && "border-dashed",
            )}
          >
            <div className="flex items-baseline gap-2">
              <span className={cx("font-mono text-[11px]", node.kind === "human" ? "text-paper/70" : "text-accent-ink")}>{node.n ?? (node.kind === "human" ? "Human" : "↺")}</span>
              <span className="text-[14px] font-semibold">{node.title}</span>
              {node.optional && <span className="text-[11px] text-muted">optional</span>}
              <span className={cx("ml-auto font-mono text-[11px]", node.kind === "human" ? "text-paper/60" : "text-faint")}>{i + 1}/9</span>
            </div>
            <p className={cx("mt-1 text-[13px] leading-snug", node.kind === "human" ? "text-paper/80" : "text-muted")}>{node.text}</p>
            {node.signal && <span className="mt-2 inline-block rounded-full bg-warn-soft px-2 py-0.5 text-[11.5px] font-medium text-warn">Signal: {node.signal}</span>}
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap gap-4 text-[12px] text-muted">
        <span className="flex items-center gap-1.5">
          <span className="size-3 rounded bg-accent-soft ring-1 ring-accent/40" /> Agent
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-3 rounded bg-ink" /> Human decision (only two)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-3 rounded-full bg-warn-soft ring-1 ring-warn/40" /> Signal
        </span>
      </div>
    </div>
  );
}
