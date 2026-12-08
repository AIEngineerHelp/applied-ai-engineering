"use client";

import { useEffect, useState } from "react";
import { Star, X } from "lucide-react";
import type { ShelfItem } from "@/lib/app-data";
import { Button, Card, cx, Pill } from "./ui";

type ShelfKey = "agents" | "skills" | "prompts" | "mcp";
const SHELVES: { key: ShelfKey; label: string; what: string }[] = [
  { key: "agents", label: "Agents", what: "Markdown files with YAML frontmatter. Copied into an organisation's .github-private/agents/, every repository gets them." },
  { key: "skills", label: "Skills", what: "Standards written once and loaded by the agents at runtime." },
  { key: "prompts", label: "Prompts", what: "Reusable prompts people run in VS Code or Copilot Chat." },
  { key: "mcp", label: "MCP servers", what: "The systems agents connect to. These are mock servers built with the official MCP TypeScript SDK." },
];

const STORE_KEY = "sdlc-ratings";

function readRatings(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

export function MarketplaceView({ shelves }: { shelves: Record<ShelfKey, ShelfItem[]> }) {
  const [shelf, setShelf] = useState<ShelfKey>("agents");
  const [open, setOpen] = useState<ShelfItem | null>(null);
  const [ratings, setRatings] = useState<Record<string, number>>({});

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring this browser's ratings after hydration
    setRatings(readRatings());
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const rate = (id: string, stars: number) => {
    const next = { ...ratings, [id]: stars };
    setRatings(next);
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(next));
    } catch {}
  };

  const info = SHELVES.find((s) => s.key === shelf)!;
  return (
    <div>
      <div role="tablist" aria-label="Shelf" className="flex flex-wrap gap-2">
        {SHELVES.map((s) => (
          <button
            key={s.key}
            role="tab"
            aria-selected={s.key === shelf}
            onClick={() => setShelf(s.key)}
            className={cx("press h-9 rounded-lg border px-3.5 text-[13.5px] font-medium", s.key === shelf ? "border-ink bg-ink text-paper" : "border-line bg-card text-ink hover:border-faint")}
          >
            {s.label} <span className={s.key === shelf ? "text-paper/60" : "text-faint"}>{shelves[s.key].length}</span>
          </button>
        ))}
      </div>
      <p className="mt-3 text-[13.5px] text-muted">{info.what}</p>
      <p className="mt-1 text-[12px] text-faint">Star ratings are yours only: they are stored in this browser and nobody else sees them.</p>

      <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {shelves[shelf].map((item) => (
          <Card key={item.id} className="flex flex-col p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[13.5px] font-medium break-all text-ink">{item.name}</span>
              {item.badge && <Pill tone={item.badge.startsWith("File name") ? "accent" : item.badge.startsWith("Named") ? "warn" : "neutral"}>{item.badge}</Pill>}
            </div>
            <p className="mt-2 line-clamp-4 flex-1 text-[13px] leading-relaxed text-muted">{item.description}</p>
            {item.meta && <p className="mt-2 text-[12px] text-faint">{item.meta}</p>}
            <div className="mt-3 flex items-center justify-between gap-2">
              <Stars value={ratings[item.id] ?? 0} onRate={(n) => rate(item.id, n)} label={item.name} />
              <Button variant="outline" onClick={() => setOpen(item)}>
                Read the file
              </Button>
            </div>
          </Card>
        ))}
      </div>

      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-ink/40 p-3 sm:p-6" onClick={() => setOpen(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="file-title" className="flex max-h-[88dvh] w-full max-w-3xl flex-col rounded-xl border border-line bg-card" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3 border-b border-line p-3.5">
              <span id="file-title" className="min-w-0 truncate font-mono text-[13px] text-ink">
                {open.path}
              </span>
              <button autoFocus onClick={() => setOpen(null)} aria-label="Close" className="press ml-auto grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-wash">
                <X size={16} />
              </button>
            </div>
            <pre className="code-block overflow-auto p-4 text-ink">{open.content}</pre>
          </div>
        </div>
      )}
    </div>
  );
}

function Stars({ value, onRate, label }: { value: number; onRate: (n: number) => void; label: string }) {
  return (
    <div className="flex" role="group" aria-label={`Your rating for ${label}`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} onClick={() => onRate(n)} aria-label={`${n} star${n > 1 ? "s" : ""}`} aria-pressed={value >= n} className="press grid size-7 place-items-center rounded text-faint hover:text-warn">
          <Star size={15} className={value >= n ? "fill-warn text-warn" : ""} />
        </button>
      ))}
    </div>
  );
}
