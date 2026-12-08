// Reads a "// #region name" ... "// #endregion" block from a source file, so the console shows
// the code that actually runs rather than a copy that can drift.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export function snippet(file: string, name: string): string {
  if (!file.startsWith("lib/") || file.includes("..")) throw new Error("snippets come from lib/ only");
  const text = readFileSync(join(process.cwd(), "lib", file.slice(4)), "utf8");
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === `// #region ${name}`);
  if (start < 0) return `// region "${name}" not found in ${file}`;
  const end = lines.findIndex((l, i) => i > start && l.trim() === "// #endregion");
  const body = lines.slice(start + 1, end < 0 ? undefined : end);
  const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.match(/^\s*/)![0].length));
  return body.map((l) => l.slice(indent)).join("\n");
}
