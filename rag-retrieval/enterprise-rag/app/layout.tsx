import type { Metadata } from "next";
import { Public_Sans, JetBrains_Mono } from "next/font/google";
import { Shell } from "@/components/shell";
import "./globals.css";

// One family for the whole interface (Public Sans, designed for public-records services); a
// monospace face only where real code appears (SQL, embedding prefixes, raw chunk text).
const publicSans = Public_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-public" });
const code = JetBrains_Mono({ subsets: ["latin"], variable: "--font-code" });

export const metadata: Metadata = {
  title: "Fernhill Knowledge: enterprise RAG, end to end",
  description: "A production-shaped RAG system over a company's policies, reports, spreadsheets and contracts: parsing, chunking, permission-aware hybrid search, a semantic cache, cited answers and evaluation.",
};

// Applies the saved or system theme before first paint, so the page never flashes.
const themeScript = `try{var t=localStorage.getItem("erag-theme");if(t==="dark"||(!t&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${publicSans.variable} ${code.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans">
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
