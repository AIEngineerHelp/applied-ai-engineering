import type { Metadata } from "next";
import { Inter, Source_Serif_4, JetBrains_Mono } from "next/font/google";
import { Shell } from "@/components/shell";
import { counts } from "@/lib/console-data";
import { killSwitch } from "@/lib/operations";
import { kick } from "@/lib/kick";
import { currentOperator, db } from "@/lib/server";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });
const serif = Source_Serif_4({ subsets: ["latin"], variable: "--font-serif" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Refund desk — durable support agent",
  description: "Operator console for a durable support-operations agent: tickets, live runs, approvals, dead letters, the provider ledger, budgets and the audit log.",
};

// Applies the saved or system theme before first paint, so the page never flashes.
const themeScript = `try{var t=localStorage.getItem("desk-theme");if(t==="dark"||(!t&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const operator = await currentOperator();
  let badges = { approvals: 0, dead: 0 };
  let kill = { engaged: false };
  if (operator) {
    const pool = await db();
    await kick(pool); // serverless demo only: start a worker if a run needs one (pages refresh every 1.5 s)
    const c = await counts(pool);
    badges = { approvals: c.approvals, dead: c.dead };
    kill = await killSwitch(pool);
  }
  return (
    <html lang="en" className={`${inter.variable} ${serif.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans">
        <Shell operator={operator?.name ?? null} badges={badges} killSwitch={kill.engaged}>
          {children}
        </Shell>
      </body>
    </html>
  );
}
