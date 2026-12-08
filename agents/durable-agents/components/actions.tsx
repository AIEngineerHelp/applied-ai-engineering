"use client";

// Client-side controls. Each one is a same-origin JSON POST followed by a refresh of the server-
// rendered page, so what you see after a click is what the database says, not an optimistic guess.
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Check, X, RotateCcw, OctagonPause, Play, Send } from "lucide-react";
import { cx } from "./ui";
import { postJson } from "./post";

const button = "press inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-3.5 text-[13.5px] font-medium disabled:pointer-events-none disabled:opacity-45";
const primary = `${button} bg-ink text-paper hover:bg-ink/85`;
const outline = `${button} border border-line bg-card text-ink hover:border-faint`;
const input = "w-full rounded-lg border border-line bg-card px-3 py-2 text-[14px] text-ink outline-none placeholder:text-faint focus:border-faint";

/** Re-renders the page from the server on an interval while the tab is visible. Layout is stable, so only values change. */
export function AutoRefresh({ everyMs = 1500 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, everyMs);
    return () => clearInterval(id);
  }, [router, everyMs]);
  return null;
}

function useAction() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = async (url: string, body: unknown, after?: () => void) => {
    setError(null);
    const r = await postJson(url, body);
    if (!r.ok) {
      setError(String(r.data.error ?? `request failed (${r.status})`));
      return false;
    }
    startTransition(() => {
      after?.();
      router.refresh();
    });
    return true;
  };
  return { run, pending, error };
}

export function ApprovalButtons({ approvalId, compact = false }: { approvalId: string; compact?: boolean }) {
  const { run, pending, error } = useAction();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const decide = async (decision: "approve" | "reject") => {
    setBusy(decision);
    await run(`/api/approvals/${approvalId}`, { decision, note: note || undefined });
    setBusy(null);
  };
  return (
    <div className="space-y-2">
      {!compact && <input className={input} placeholder="Note for the audit log (optional)" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} aria-label="Decision note" />}
      <div className="flex flex-wrap gap-2">
        <button className={primary} disabled={busy !== null || pending} onClick={() => decide("approve")}>
          <Check size={15} /> {busy === "approve" ? "Approving…" : "Approve refund"}
        </button>
        <button className={outline} disabled={busy !== null || pending} onClick={() => decide("reject")}>
          <X size={15} /> {busy === "reject" ? "Rejecting…" : "Reject"}
        </button>
      </div>
      {error && <p className="text-[13px] text-bad">{error}</p>}
    </div>
  );
}

export function RetryButton({ runId }: { runId: string }) {
  const { run, pending, error } = useAction();
  const [busy, setBusy] = useState(false);
  return (
    <div>
      <button
        className={outline}
        disabled={busy || pending}
        onClick={async () => {
          setBusy(true);
          await run(`/api/runs/${runId}/retry`, {});
          setBusy(false);
        }}
      >
        <RotateCcw size={14} /> {busy ? "Re-queuing…" : "Retry from checkpoint"}
      </button>
      {error && <p className="mt-1 text-[13px] text-bad">{error}</p>}
    </div>
  );
}

export function KillSwitchControl({ engaged }: { engaged: boolean }) {
  const { run, pending, error } = useAction();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    await run("/api/kill-switch", { engaged: !engaged, reason: reason || undefined }, () => setReason(""));
    setBusy(false);
  };
  return (
    <div className="space-y-2">
      {!engaged && <input className={input} placeholder="Reason (for the audit log)" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} aria-label="Reason" />}
      <button className={cx(engaged ? primary : `${button} bg-bad text-paper hover:bg-bad/85`)} disabled={busy || pending} onClick={toggle}>
        {engaged ? <Play size={15} /> : <OctagonPause size={15} />}
        {busy ? "Saving…" : engaged ? "Release: resume side effects" : "Engage: pause all side effects"}
      </button>
      {error && <p className="text-[13px] text-bad">{error}</p>}
    </div>
  );
}

export function LoginForm({ demoPassword, shared }: { demoPassword: string | null; shared: boolean }) {
  const params = useSearchParams();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await postJson("/api/auth/login", { name, password });
    setBusy(false);
    if (!r.ok) return setError(String(r.data.error ?? "sign-in failed"));
    const next = params.get("next");
    // A full load, not router.push: the client router may hold a prefetch of "/" from before
    // sign-in, which was a redirect to this page.
    window.location.assign(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block">
        <span className="mb-1 block text-[12.5px] font-medium text-muted">Your name (for the audit log)</span>
        <input className={input} value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" required maxLength={60} placeholder="e.g. Sam Rivera" />
      </label>
      <label className="block">
        <span className="mb-1 block text-[12.5px] font-medium text-muted">Operator password</span>
        <input className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
      </label>
      {demoPassword && (
        <p className="text-[12.5px] text-faint">
          Demo desk: sign in with any name and the password <code className="rounded bg-wash px-1">{demoPassword}</code>. Payments, emails and the model are simulated.{shared && " Everyone shares this desk, and it resets every day."}
        </p>
      )}
      {error && <p className="text-[13px] text-bad">{error}</p>}
      <button className={cx(primary, "w-full")} disabled={busy} type="submit">
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}

export interface ExampleTicket {
  label: string;
  orderId: string;
  name: string;
  email: string;
  subject: string;
  body: string;
}

export interface FaultOption {
  id: string;
  label: string;
  what: string;
}

export function NewTicketForm({ examples, faults, chaosEnabled }: { examples: ExampleTicket[]; faults: FaultOption[]; chaosEnabled: boolean }) {
  const router = useRouter();
  const [form, setForm] = useState({ name: examples[0].name, email: examples[0].email, orderId: examples[0].orderId, subject: examples[0].subject, body: examples[0].body });
  const [fault, setFault] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await postJson("/api/tickets", {
      customer: { name: form.name, email: form.email },
      subject: form.subject,
      body: form.body,
      ...(form.orderId ? { orderId: form.orderId } : {}),
      ...(fault ? { chaos: { fault } } : {}),
    });
    setBusy(false);
    if (!r.ok) {
      const issues = (r.data.issues as { path: string; message: string }[] | undefined)?.map((i) => `${i.path}: ${i.message}`).join("; ");
      return setError(`${r.data.error ?? "could not submit"}${issues ? ` (${issues})` : ""}`);
    }
    router.push(`/tickets/${r.data.ticketId}`);
  };
  const selected = faults.find((f) => f.id === fault);
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {examples.map((x) => (
          <button
            type="button"
            key={x.label}
            onClick={() => setForm({ name: x.name, email: x.email, orderId: x.orderId, subject: x.subject, body: x.body })}
            className={cx("press rounded-full border px-2.5 py-1 text-[12.5px]", form.subject === x.subject ? "border-accent bg-accent-soft text-accent-ink" : "border-line text-muted hover:text-ink")}
          >
            {x.label}
          </button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <input className={input} value={form.name} onChange={set("name")} placeholder="Customer name" aria-label="Customer name" required />
        <input className={input} value={form.email} onChange={set("email")} placeholder="Customer email" aria-label="Customer email" type="email" required />
        <input className={input} value={form.orderId} onChange={set("orderId")} placeholder="Order (ORD-1042)" aria-label="Order id" />
      </div>
      <input className={input} value={form.subject} onChange={set("subject")} placeholder="Subject" aria-label="Subject" required />
      <textarea className={cx(input, "min-h-[84px] resize-y")} value={form.body} onChange={set("body")} placeholder="What the customer wrote" aria-label="Message" required />
      <div className="flex flex-wrap items-end gap-3">
        {chaosEnabled && (
          <label className="min-w-0 flex-1 sm:max-w-sm">
            <span className="mb-1 block text-[12.5px] font-medium text-muted">Chaos (testing only)</span>
            <select className={input} value={fault} onChange={(e) => setFault(e.target.value)}>
              <option value="">No fault</option>
              {faults.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className={primary} disabled={busy} type="submit">
          <Send size={14} /> {busy ? "Submitting…" : "Submit ticket"}
        </button>
      </div>
      {selected && <p className="text-[12.5px] leading-relaxed text-warn">{selected.what}</p>}
      {error && <p className="text-[13px] text-bad">{error}</p>}
    </form>
  );
}
