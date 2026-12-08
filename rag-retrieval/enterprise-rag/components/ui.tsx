// Small presentational building blocks shared by every page.
import clsx from "clsx";
import type { ReactNode } from "react";

export const cx = clsx;

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-[10px] border border-line bg-card", className)}>{children}</div>;
}

/** A section heading: sentence case, set in the interface face, no tracked-out capitals. */
export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <h2 className={cx("text-[15px] font-semibold leading-snug text-ink", className)}>{children}</h2>;
}

/** The page title. `eyebrow` names the page for the browser tab and screen readers only; the
 * navigation already says where you are, so it is not repeated as a label above the title. */
export function PageHeader({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <header className="mb-9 max-w-[68ch]" aria-label={eyebrow}>
      <h1 className="font-display text-[1.9rem] leading-[1.15] text-ink sm:text-[2.35rem]">{title}</h1>
      {children && <div className="mt-3 text-[15.5px] leading-[1.6] text-muted">{children}</div>}
    </header>
  );
}

/** Who may read a document. Each access group has one colour, used for nothing else in the app. */
export const ACCESS_LABEL: Record<string, string> = {
  public: "Public",
  employee: "Employees",
  sales: "Sales",
  finance: "Finance",
  hr: "HR",
  leadership: "Leadership",
};
const accessVar = (g: string) => `var(--acc-${g in ACCESS_LABEL ? g : "public"})`;

/** A file-tab label for one access group. */
export function AccessTag({ group, className }: { group: string; className?: string }) {
  return (
    <span
      className={cx("inline-flex items-center gap-1.5 rounded-[4px] border px-1.5 py-px text-[11.5px] font-medium whitespace-nowrap", className)}
      style={{ color: accessVar(group), borderColor: `color-mix(in srgb, ${accessVar(group)} 35%, transparent)`, background: `color-mix(in srgb, ${accessVar(group)} 9%, transparent)` }}
    >
      <span aria-hidden className="size-1.5 rounded-[1px]" style={{ background: accessVar(group) }} />
      {ACCESS_LABEL[group] ?? group}
    </span>
  );
}

/** The most restricted group decides a document's tab colour (any group other than public). */
export function accessColour(access: string[]): string {
  const restricted = access.find((g) => g !== "public" && g !== "employee") ?? access.find((g) => g === "employee") ?? "public";
  return accessVar(restricted);
}

/** A coloured edge on a record (document row, chunk, citation): the file tab. */
export function AccessEdge({ access }: { access: string[] }) {
  return <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] rounded-l-[inherit]" style={{ background: accessColour(access) }} />;
}

type Tone = "neutral" | "accent" | "warn" | "bad";
const tones: Record<Tone, string> = {
  neutral: "bg-wash text-muted",
  accent: "bg-accent-soft text-accent-ink",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
};

export function Pill({ children, tone = "neutral", className }: { children: ReactNode; tone?: Tone; className?: string }) {
  return <span className={cx("inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11.5px] font-medium whitespace-nowrap", tones[tone], className)}>{children}</span>;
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
    <button type={type} title={title} onClick={onClick} disabled={disabled} className={cx("press inline-flex h-9 items-center justify-center gap-2 rounded-[8px] px-3.5 text-[13.5px] font-semibold disabled:pointer-events-none disabled:opacity-45", styles, className)}>
      {children}
    </button>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[12px] text-faint">{label}</div>
      <div className="mt-1 font-display text-[1.6rem] leading-tight tabular-nums text-ink">{value}</div>
      {hint && <div className="mt-0.5 text-[12px] text-muted">{hint}</div>}
    </div>
  );
}

export function Note({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return <div className={cx("rounded-[8px] px-3.5 py-2.5 text-[13.5px] leading-relaxed", tones[tone])}>{children}</div>;
}

export const ms = (n: number) => (n < 1 ? `${n.toFixed(2)} ms` : n < 10 ? `${n.toFixed(1)} ms` : `${Math.round(n).toLocaleString()} ms`);
export const usd = (n: number) => (n === 0 ? "$0" : n < 0.0001 ? "<$0.0001" : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(3)}`);
export const pct = (n: number) => `${Math.round(n * 100)}%`;

export const TYPE_LABEL: Record<string, string> = {
  policy: "Policy",
  handbook: "Handbook",
  "annual-report": "Annual report",
  "press-release": "Press release",
  "customer-page": "Customer page",
  "product-spec": "Product spec",
  spreadsheet: "Spreadsheet",
  minutes: "Minutes",
  procedure: "Procedure",
  runbook: "Runbook",
  faq: "FAQ",
  announcement: "Announcement",
  contract: "Contract",
  playbook: "Playbook",
};
