// Small presentational building blocks (adapted from the enterprise-rag and agentic-sdlc examples).
import clsx from "clsx";
import type { ReactNode } from "react";

export const cx = clsx;

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-xl border border-line bg-card", className)}>{children}</div>;
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("text-[11px] font-semibold uppercase tracking-[0.14em] text-faint", className)}>{children}</div>;
}

export function PageHeader({ eyebrow, title, children, actions }: { eyebrow: string; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-3xl min-w-0">
        <Eyebrow>{eyebrow}</Eyebrow>
        <h1 className="mt-2 font-serif text-[1.9rem] leading-tight tracking-tight text-ink sm:text-[2.2rem]">{title}</h1>
        {children && <div className="mt-2 text-[15px] leading-relaxed text-muted">{children}</div>}
      </div>
      {actions}
    </header>
  );
}

export type Tone = "neutral" | "accent" | "warn" | "bad";
const tones: Record<Tone, string> = {
  neutral: "bg-wash text-muted",
  accent: "bg-accent-soft text-accent-ink",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
};

export function Pill({ children, tone = "neutral", className }: { children: ReactNode; tone?: Tone; className?: string }) {
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap", tones[tone], className)}>{children}</span>;
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[12px] text-faint">{label}</div>
      <div className="mt-0.5 font-serif text-[1.55rem] leading-tight tabular-nums text-ink">{value}</div>
      {hint && <div className="mt-0.5 text-[12px] text-muted">{hint}</div>}
    </div>
  );
}

export function Note({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return <div className={cx("rounded-lg px-3.5 py-2.5 text-[13.5px] leading-relaxed", tones[tone])}>{children}</div>;
}

export function Section({ title, lede, children, id, actions }: { title: string; lede?: ReactNode; children: ReactNode; id?: string; actions?: ReactNode }) {
  return (
    <section id={id} className="mb-12 scroll-mt-20">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-serif text-[1.4rem] leading-tight tracking-tight text-ink">{title}</h2>
          {lede && <p className="mt-1.5 max-w-3xl text-[14.5px] leading-relaxed text-muted">{lede}</p>}
        </div>
        {actions}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** One plain sentence that says what is going on. */
export function Verdict({ children, tone = "accent" }: { children: ReactNode; tone?: Tone }) {
  const bar = { neutral: "border-faint", accent: "border-accent", warn: "border-warn", bad: "border-bad" }[tone];
  return <p className={cx("border-l-[3px] pl-3.5 font-serif text-[1.12rem] leading-snug text-ink", bar)}>{children}</p>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-line px-5 py-8 text-center text-[14px] text-muted">{children}</div>;
}

/** Wide tables scroll inside their card, never the page. */
export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto">{children}</div>;
}

export const th = "px-4 py-2.5 text-left text-[11.5px] font-semibold uppercase tracking-[0.08em] text-faint whitespace-nowrap";
export const td = "px-4 py-3 align-top text-[13.5px]";

export const usd = (n: number) => (n === 0 ? "$0" : n < 0.0001 ? "<$0.0001" : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(3)}`);
export const secs = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);
export const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);

export function time(iso: string | null): string {
  if (!iso) return "–";
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" });
}

export function dateTime(iso: string | null): string {
  if (!iso) return "–";
  return `${new Date(iso).toISOString().slice(0, 10)} ${time(iso)} UTC`;
}

const STATUS_TONE: Record<string, Tone> = {
  open: "neutral",
  queued: "neutral",
  in_progress: "neutral",
  running: "neutral",
  waiting_approval: "warn",
  paused: "warn",
  needs_human: "warn",
  handed_off: "warn",
  pending: "warn",
  resolved: "accent",
  succeeded: "accent",
  approved: "accent",
  sent: "accent",
  denied: "neutral",
  rejected: "neutral",
  cancelled: "neutral",
  failed: "bad",
  dead: "bad",
  processing: "warn",
};

export function StatusPill({ status }: { status: string }) {
  return <Pill tone={STATUS_TONE[status] ?? "neutral"}>{status.replace(/_/g, " ")}</Pill>;
}
