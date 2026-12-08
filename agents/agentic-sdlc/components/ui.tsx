// Small presentational building blocks shared by every page (adapted from the enterprise-rag example).
import clsx from "clsx";
import type { ReactNode } from "react";

export const cx = clsx;

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-xl border border-line bg-card", className)}>{children}</div>;
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("text-[11px] font-semibold uppercase tracking-[0.14em] text-faint", className)}>{children}</div>;
}

export function PageHeader({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <header className="mb-10 max-w-3xl">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h1 className="mt-2 font-serif text-[2rem] leading-tight tracking-tight text-ink sm:text-[2.4rem]">{title}</h1>
      {children && <div className="mt-3 text-[15px] leading-relaxed text-muted">{children}</div>}
    </header>
  );
}

type Tone = "neutral" | "accent" | "warn" | "bad";
const tones: Record<Tone, string> = {
  neutral: "bg-wash text-muted",
  accent: "bg-accent-soft text-accent-ink",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
};

export function Pill({ children, tone = "neutral", className }: { children: ReactNode; tone?: Tone; className?: string }) {
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap", tones[tone], className)}>{children}</span>;
}

export function Button({
  children,
  onClick,
  variant = "primary",
  disabled,
  type = "button",
  className,
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "ghost" | "outline";
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
  title?: string;
}) {
  const styles = {
    primary: "bg-ink text-paper hover:bg-ink/85",
    outline: "border border-line bg-card text-ink hover:border-faint",
    ghost: "text-muted hover:bg-wash hover:text-ink",
  }[variant];
  return (
    <button type={type} title={title} onClick={onClick} disabled={disabled} className={cx("press inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3.5 text-[13.5px] font-medium disabled:pointer-events-none disabled:opacity-45", styles, className)}>
      {children}
    </button>
  );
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

export const ms = (n: number) => (n < 1 ? `${n.toFixed(2)} ms` : n < 10 ? `${n.toFixed(1)} ms` : `${Math.round(n).toLocaleString()} ms`);
export const usd = (n: number) => (n === 0 ? "$0" : n < 0.0001 ? "<$0.0001" : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(3)}`);
export const pct = (n: number) => `${Math.round(n * 100)}%`;

export function Section({ title, lede, children, id }: { title: string; lede?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="mb-14">
      <h2 className="font-serif text-[1.5rem] leading-tight tracking-tight text-ink">{title}</h2>
      {lede && <p className="mt-1.5 max-w-3xl text-[14.5px] leading-relaxed text-muted">{lede}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

/** One plain sentence that tells a newcomer what they are looking at. */
export function Verdict({ children, tone = "accent" }: { children: ReactNode; tone?: Tone }) {
  const bar = { neutral: "border-faint", accent: "border-accent", warn: "border-warn", bad: "border-bad" }[tone];
  return <p className={cx("border-l-[3px] pl-3.5 font-serif text-[1.15rem] leading-snug text-ink", bar)}>{children}</p>;
}

export const secs = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

export const TALK_URL = "https://www.youtube.com/watch?v=-GpxKKgoWWg";
