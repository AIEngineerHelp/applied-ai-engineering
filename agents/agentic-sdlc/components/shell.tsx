"use client";

// The app frame: navigation and the theme toggle (adapted from the enterprise-rag example).

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Moon, Sun, Menu, X } from "lucide-react";
import { cx, TALK_URL } from "./ui";

const NAV = [
  { href: "/", label: "Process" },
  { href: "/lifecycle", label: "Lifecycle" },
  { href: "/lab", label: "PR review lab" },
  { href: "/marketplace", label: "Marketplace" },
  { href: "/results", label: "Results" },
];

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function Shell({ children }: { children: ReactNode }) {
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
    write("sdlc-theme", next ? "dark" : "light");
  };

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-line bg-paper/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-4 px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid size-7 place-items-center rounded-md bg-accent text-[13px] font-bold text-paper">17</span>
            <span className="hidden leading-tight sm:block">
              <span className="block text-[13.5px] font-semibold text-ink">Agentic SDLC</span>
              <span className="block text-[11px] text-faint">17 agents, two human gates</span>
            </span>
          </Link>
          <nav className="ml-4 hidden items-center gap-0.5 lg:flex">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                className={cx("rounded-md px-2.5 py-1.5 text-[13.5px] transition-colors", pathname === n.href ? "bg-wash font-medium text-ink" : "text-muted hover:text-ink")}
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <button onClick={toggleTheme} aria-label="Toggle dark mode" className="press grid size-9 place-items-center rounded-lg text-muted hover:bg-wash hover:text-ink">
              {dark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button onClick={() => setMenu(!menu)} aria-label="Menu" aria-expanded={menu} className="press grid size-9 place-items-center rounded-lg text-muted hover:bg-wash lg:hidden">
              {menu ? <X size={17} /> : <Menu size={17} />}
            </button>
          </div>
        </div>
        {menu && (
          <nav className="border-t border-line px-4 py-2 lg:hidden">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} onClick={() => setMenu(false)} className={cx("block rounded-md px-2 py-2 text-[14px]", pathname === n.href ? "bg-wash font-medium" : "text-muted")}>
                {n.label}
              </Link>
            ))}
          </nav>
        )}
      </header>
      <main className="mx-auto max-w-[1240px] px-4 pt-10 pb-24 sm:px-6">{children}</main>
      <footer className="border-t border-line px-4 py-6 text-center text-[12px] leading-relaxed text-faint">
        A reconstruction of a public talk (
        <a className="underline underline-offset-2 hover:text-ink" href={TALK_URL}>
          &ldquo;17 agents, one SDLC&rdquo;, GitHub Universe 2026
        </a>
        ). Not affiliated with Levi Strauss &amp; Co. or GitHub. Fernhill Outfitters is fictional. ·{" "}
        <a className="underline-offset-2 hover:underline" href="https://github.com/AIEngineerHelp/applied-ai-engineering/tree/main/agents/agentic-sdlc">
          Source code
        </a>{" "}
        ·{" "}
        <a className="underline-offset-2 hover:underline" href="https://aiengineer.help/c/agents-workflows/7">
          AI Engineer Help
        </a>
      </footer>
    </div>
  );
}
