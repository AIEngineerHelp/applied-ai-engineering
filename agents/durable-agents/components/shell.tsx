"use client";

// The console frame: navigation with live counts, the kill-switch state, theme and sign-out.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Moon, Sun, Menu, X, LogOut, OctagonPause } from "lucide-react";
import { cx } from "./ui";
import { postJson } from "./post";

const NAV = [
  { href: "/", label: "Inbox" },
  { href: "/approvals", label: "Approvals", badge: "approvals" as const },
  { href: "/dead-letter", label: "Dead letters", badge: "dead" as const },
  { href: "/ledger", label: "Ledger" },
  { href: "/budgets", label: "Budgets" },
  { href: "/audit", label: "Audit log" },
  { href: "/how", label: "How it stays correct" },
];

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function Shell({ children, operator, badges, killSwitch }: { children: ReactNode; operator: string | null; badges: { approvals: number; dead: number }; killSwitch: boolean }) {
  const [dark, setDark] = useState(false);
  const [menu, setMenu] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading the theme the inline script applied before paint
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    write("desk-theme", next ? "dark" : "light");
  };

  const signOut = async () => {
    await postJson("/api/auth/logout", {});
    // A full load drops router prefetches made under the old session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- deliberate, see above
    window.location.assign("/login");
  };

  const active = (href: string) => (href === "/" ? pathname === "/" || pathname.startsWith("/tickets") : pathname.startsWith(href));

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-line bg-paper/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-3 px-4 sm:px-6">
          <Link href="/" className="flex shrink-0 items-center gap-2.5">
            <span className="grid size-7 place-items-center rounded-md bg-accent text-paper">
              <svg viewBox="0 0 32 32" className="size-5" aria-hidden>
                <path d="M9 17.5l4.5 4.5L23 11" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <span className="hidden leading-tight sm:block">
              <span className="block text-[13.5px] font-semibold text-ink">Refund desk</span>
              <span className="block text-[11px] text-faint">durable support agent</span>
            </span>
          </Link>
          {operator && (
            <nav className="ml-3 hidden items-center gap-0.5 xl:flex">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} className={cx("flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors", active(n.href) ? "bg-wash font-medium text-ink" : "text-muted hover:text-ink")}>
                  {n.label}
                  {n.badge && badges[n.badge] > 0 && <span className={cx("rounded-full px-1.5 text-[11px] font-semibold tabular-nums", n.badge === "dead" ? "bg-bad-soft text-bad" : "bg-warn-soft text-warn")}>{badges[n.badge]}</span>}
                </Link>
              ))}
            </nav>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {operator && killSwitch && (
              <Link href="/budgets#kill-switch" className="flex items-center gap-1.5 rounded-full bg-bad-soft px-2.5 py-1 text-[12px] font-semibold text-bad">
                <OctagonPause size={14} /> <span className="hidden sm:inline">Side effects paused</span>
              </Link>
            )}
            {operator && <span className="hidden text-[12.5px] text-faint md:inline">{operator}</span>}
            <button onClick={toggleTheme} aria-label="Toggle dark mode" className="press grid size-9 place-items-center rounded-lg text-muted hover:bg-wash hover:text-ink">
              {dark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            {operator && (
              <>
                <button onClick={signOut} aria-label="Sign out" title="Sign out" className="press hidden size-9 place-items-center rounded-lg text-muted hover:bg-wash hover:text-ink sm:grid">
                  <LogOut size={16} />
                </button>
                <button onClick={() => setMenu(!menu)} aria-label="Menu" aria-expanded={menu} className="press grid size-9 place-items-center rounded-lg text-muted hover:bg-wash xl:hidden">
                  {menu ? <X size={17} /> : <Menu size={17} />}
                </button>
              </>
            )}
          </div>
        </div>
        {operator && menu && (
          <nav className="border-t border-line px-4 py-2 xl:hidden">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} onClick={() => setMenu(false)} className={cx("flex items-center justify-between rounded-md px-2 py-2 text-[14px]", active(n.href) ? "bg-wash font-medium" : "text-muted")}>
                {n.label}
                {n.badge && badges[n.badge] > 0 && <span className="text-[12px] font-semibold tabular-nums">{badges[n.badge]}</span>}
              </Link>
            ))}
            <button onClick={signOut} className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-[14px] text-muted sm:hidden">
              <LogOut size={15} /> Sign out
            </button>
          </nav>
        )}
      </header>
      <main className="mx-auto max-w-[1240px] px-4 pt-9 pb-24 sm:px-6">{children}</main>
      <footer className="border-t border-line px-4 py-6 text-center text-[12px] leading-relaxed text-faint">
        Refund desk is an example service from{" "}
        <a className="underline underline-offset-2 hover:text-ink" href="https://github.com/AIEngineerHelp/applied-ai-engineering/tree/main/agents/durable-agents">
          AI Engineer Help
        </a>
        . Customers and orders are fictional; the default payment and email providers are local.
      </footer>
    </div>
  );
}
