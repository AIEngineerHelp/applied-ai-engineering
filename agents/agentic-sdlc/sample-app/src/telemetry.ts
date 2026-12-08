// A tiny stand-in for New Relic custom instrumentation: every API handler runs inside a span,
// and every span is written as one JSON log line. In production this would call the New Relic agent.
export interface Span {
  name: string;
  durationMs: number;
  ok: boolean;
  attributes: Record<string, string | number | boolean>;
}

export const spans: Span[] = [];

export async function withSpan<T>(name: string, attributes: Span["attributes"], fn: () => T | Promise<T>): Promise<T> {
  const start = performance.now();
  let ok = true;
  try {
    return await fn();
  } catch (error) {
    ok = false;
    throw error;
  } finally {
    const span = { name, durationMs: Math.round((performance.now() - start) * 100) / 100, ok, attributes };
    spans.push(span);
    if (process.env.LOG_SPANS !== "0") console.log(JSON.stringify({ level: ok ? "info" : "error", event: "span", ...span }));
  }
}
