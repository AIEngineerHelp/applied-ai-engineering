"use client";

// The app frame: navigation, the "signed in as" switcher and the theme toggle.
// The role stands in for single sign-on: in a real deployment the user's groups come
// from the identity provider and the browser never chooses them.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Moon, Sun, ChevronDown, Menu, X } from "lucide-react";
import { ROLES, type Role } from "@/lib/access";
import { AccessTag, cx } from "./ui";

const RoleContext = createContext<{ role: Role; setRole: (r: Role) => void }>({ role: "employee", setRole: () => {} });
export const useRole = () => useContext(RoleContext);

const NAV = [
  { href: "/", label: "Ask" },
  { href: "/compare", label: "Compare search" },
  { href: "/cache", label: "Semantic cache" },
  { href: "/documents", label: "Documents" },
  { href: "/eval", label: "Evaluation" },
  { href: "/design", label: "Design" },
];

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function Shell({ children }: { children: ReactNode }) {
  const [role, setRoleState] = useState<Role>("employee");
  const [dark, setDark] = useState(false);
  const [menu, setMenu] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    const saved = read("erag-role");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restoring a saved preference after hydration
    if (saved && saved in ROLES) setRoleState(saved as Role);
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  const setRole = (r: Role) => {
    setRoleState(r);
    write("erag-role", r);
  };
  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    write("erag-theme", next ? "dark" : "light");
  };

  return (
    <RoleContext.Provider value={{ role, setRole }}>
      <div className="min-h-dvh">
        <header className="sticky top-0 z-30 border-b border-line bg-paper/90 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-4 px-4 sm:px-6">
            <Link href="/" className="flex items-center gap-2.5">
              <span aria-hidden className="grid size-7 place-items-center rounded-[6px] bg-ink font-display text-[14px] text-paper">F</span>
              <span className="hidden leading-tight sm:block">
                <span className="block text-[14px] font-bold tracking-[-0.01em] text-ink">Fernhill Knowledge</span>
                <span className="block text-[11.5px] text-faint">The company records desk</span>
              </span>
            </Link>
            <nav className="ml-4 hidden items-center gap-0.5 lg:flex">
              {NAV.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={pathname === n.href ? "page" : undefined}
                  className={cx("relative px-2.5 py-1.5 text-[13.5px] transition-colors", pathname === n.href ? "font-semibold text-ink after:absolute after:inset-x-2.5 after:-bottom-[13px] after:h-[2px] after:bg-accent" : "text-muted hover:text-ink")}
                >
                  {n.label}
                </Link>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-2">
              <RolePicker role={role} setRole={setRole} />
              <button onClick={toggleTheme} aria-label="Toggle dark mode" className="press grid size-9 place-items-center rounded-lg text-muted hover:bg-wash hover:text-ink">
                {dark ? <Sun size={16} /> : <Moon size={16} />}
              </button>
              <button onClick={() => setMenu(!menu)} aria-label="Menu" className="press grid size-9 place-items-center rounded-lg text-muted hover:bg-wash lg:hidden">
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
        <footer className="border-t border-line">
          <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-6 text-[12.5px] text-faint sm:px-6">
            <span>Fernhill Outfitters is a fictional company. Every document was written for this example.</span>
            <a className="underline-offset-2 hover:text-ink hover:underline" href="https://github.com/AIEngineerHelp/applied-ai-engineering/tree/main/rag-retrieval/enterprise-rag">Source code</a>
            <a className="underline-offset-2 hover:text-ink hover:underline" href="https://aiengineer.help/c/rag-retrieval/6">Discuss on AI Engineer Help</a>
          </div>
        </footer>
      </div>
    </RoleContext.Provider>
  );
}

function RolePicker({ role, setRole }: { role: Role; setRole: (r: Role) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [open]);
  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="press flex h-9 items-center gap-2 rounded-[8px] border border-line bg-card pr-2.5 pl-3 text-left">
        <span className="text-[11px] text-faint">Signed in as</span>
        <span className="text-[13px] font-medium text-ink">{ROLES[role].label}</span>
        <ChevronDown size={14} className="text-faint" />
      </button>
      {open && (
        <div className="rise absolute right-0 z-40 mt-1.5 w-[320px] rounded-[10px] border border-line bg-card p-1.5 shadow-[0_16px_40px_-16px_rgba(24,35,43,0.35)]">
          <div className="px-2.5 pt-1.5 pb-2 text-[11.5px] leading-snug text-faint">Each person can read different documents. Search, answers and the cache all follow these permissions.</div>
          {(Object.keys(ROLES) as Role[]).map((r) => (
            <button
              key={r}
              onClick={() => {
                setRole(r);
                setOpen(false);
              }}
              className={cx("press flex w-full flex-col gap-1 rounded-[8px] px-2.5 py-2 text-left hover:bg-wash", r === role && "bg-wash")}
            >
              <span className="text-[13.5px] font-semibold text-ink">{ROLES[r].label}<span className="ml-2 font-normal text-muted">{ROLES[r].person}</span></span>
              <span className="flex flex-wrap gap-1">{ROLES[r].groups.map((g) => <AccessTag key={g} group={g} />)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
