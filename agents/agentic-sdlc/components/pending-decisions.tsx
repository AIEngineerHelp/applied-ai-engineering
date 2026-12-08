"use client";

// Shows runs from a local `npm run sdlc` that are waiting for a person, with real Approve and
// Reject buttons. Hidden when nothing is waiting.

import { useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { Button, Card, Eyebrow } from "./ui";

interface Pending {
  runId: string;
  gate: "spec" | "merge";
  ticket: string;
  pr: number;
  title: string;
  openQuestions?: string[];
  gatesGreen?: boolean;
}

export function PendingDecisions() {
  const [runs, setRuns] = useState<Pending[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await fetch("/api/pending", { cache: "no-store" });
        const data = (await res.json()) as { runs: Pending[] };
        if (alive) setRuns(data.runs);
      } catch {
        // The app also works without a local run; nothing to show.
      }
    };
    load();
    const timer = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  const decide = async (run: Pending, approved: boolean) => {
    setBusy(run.runId);
    const res = await fetch("/api/decision", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: run.runId, gate: run.gate, approved }) });
    setBusy(null);
    setMessage(res.ok ? `Recorded. The CLI run ${run.runId} continues in your terminal.` : "Could not record the decision.");
    if (res.ok) setRuns((r) => r.filter((x) => x.runId !== run.runId));
  };

  if (runs.length === 0) return message ? <p className="mb-6 text-[13px] text-accent-ink">{message}</p> : null;
  return (
    <Card className="mb-8 border-2 border-ink p-4">
      <Eyebrow className="text-ink">A local run is waiting for you</Eyebrow>
      <ul className="mt-3 space-y-3">
        {runs.map((run) => (
          <li key={run.runId} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 text-[13.5px]">
              <span className="font-medium text-ink">
                {run.ticket}: {run.gate === "spec" ? "Spec Approval PR" : "merge"} #{run.pr}
              </span>
              <span className="block text-muted">
                {run.title}
                {run.gate === "merge" && (run.gatesGreen ? " · all gates green" : " · some gates not green")}
                {run.gate === "spec" && run.openQuestions?.length ? ` · ${run.openQuestions.length} open question(s)` : ""}
              </span>
            </div>
            <div className="flex gap-2">
              <Button disabled={busy === run.runId} onClick={() => decide(run, true)}>
                <Check size={15} /> Approve
              </Button>
              <Button variant="outline" disabled={busy === run.runId} onClick={() => decide(run, false)}>
                <X size={15} /> Reject
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
