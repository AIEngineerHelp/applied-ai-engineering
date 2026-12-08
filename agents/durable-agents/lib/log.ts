// Structured logs: one JSON object per line on stdout, ready for any log pipeline.
type Level = "debug" | "info" | "warn" | "error";

export function log(level: Level, msg: string, fields: Record<string, unknown> = {}): void {
  if (level === "debug" && !process.env.LOG_DEBUG) return;
  if (process.env.LOG_SILENT === "1" && level !== "error") return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields });
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}
