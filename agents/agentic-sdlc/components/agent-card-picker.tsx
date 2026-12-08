"use client";

import { useState } from "react";
import type { AgentCard } from "@/lib/app-data";
import { Card, cx, Eyebrow, Pill } from "./ui";

const ROWS = [
  ["01", "Trigger", "trigger"],
  ["02", "Input", "input"],
  ["03", "Action", "action"],
  ["04", "Output", "output"],
  ["05", "Handoff", "handoff"],
] as const;

export function AgentCardPicker({ cards }: { cards: AgentCard[] }) {
  const [name, setName] = useState("requirements-agent");
  const card = cards.find((c) => c.name === name) ?? cards[0];
  return (
    <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
      <div>
        <label htmlFor="agent-pick" className="mb-1.5 block text-[12px] font-medium text-faint">
          Agent
        </label>
        <select id="agent-pick" value={name} onChange={(e) => setName(e.target.value)} className="h-10 w-full rounded-lg border border-line bg-card px-3 text-[14px] text-ink">
          {cards.map((c) => (
            <option key={c.name} value={c.name}>
              {c.title}
            </option>
          ))}
        </select>
        <p className="mt-3 text-[13px] leading-relaxed text-muted">{card.purpose}</p>
        <div className="mt-3">
          <Pill tone={card.provenance.startsWith("visible") ? "accent" : "warn"}>
            {card.provenance.startsWith("visible") ? "File name visible on a slide" : card.provenance.startsWith("named") ? "Named in the talk; file name inferred" : "From the talk's lessons"}
          </Pill>
        </div>
      </div>
      <Card className="overflow-hidden">
        <div className="grid sm:grid-cols-5">
          {ROWS.map(([n, label, key], i) => (
            <div key={key} className={cx("border-line p-4", i > 0 && "border-t sm:border-t-0 sm:border-l")}>
              <Eyebrow>
                {n} {label}
              </Eyebrow>
              <p className="mt-2 text-[13.5px] leading-snug text-ink">{card.card[key]}</p>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
