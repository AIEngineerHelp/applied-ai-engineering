// The call policy every tool and model call goes through: a per-call timeout, and bounded retries
// with exponential backoff and full jitter, but only for errors where another attempt can help.
//
//   rate limit (429), server error (5xx), "request in progress" (409)  -> retry
//   timeout, lost connection                                            -> retry only if idempotent
//   anything else (400, 401, 404, validation)                           -> fail now
//
// Why timeouts are not retried by default: a call that timed out was slow, not refused. It may
// still be running (and may still charge a card or bill tokens). In this repository's agentic-sdlc
// live run, a model call that ran past its timeout ran past it again on every retry, so retrying
// only multiplied the wait. With an idempotency key the provider de-duplicates the retry, so
// idempotent calls may retry a timeout safely.

export type ErrorKind = "rate_limit" | "server" | "conflict" | "timeout" | "network" | "client";

export class CallError extends Error {
  constructor(
    message: string,
    readonly kind: ErrorKind,
    readonly status?: number,
    /** From a Retry-After header, when the provider sent one. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "CallError";
  }
}

export class TimeoutError extends CallError {
  constructor(name: string, ms: number) {
    super(`${name} timed out after ${ms} ms`, "timeout");
    this.name = "TimeoutError";
  }
}

/** Maps any thrown value (SDK errors included) to one of the kinds above. */
export function classify(error: unknown): ErrorKind {
  if (error instanceof CallError) return error.kind;
  const e = error as { status?: number; statusCode?: number; code?: string; name?: string; message?: string } | undefined;
  if (e?.name === "AbortError" || e?.name === "TimeoutError") return "timeout";
  const status = e?.status ?? e?.statusCode;
  if (typeof status === "number") return statusKind(status);
  if (e?.code && /^(ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR_SOCKET)$/.test(e.code)) return "network";
  if (/\b(429|RESOURCE_EXHAUSTED)\b/.test(String(e?.message))) return "rate_limit";
  if (/\b(500|502|503|504|UNAVAILABLE)\b/.test(String(e?.message))) return "server";
  if (/fetch failed|socket hang up|network/i.test(String(e?.message))) return "network";
  return "client";
}

export function statusKind(status: number): ErrorKind {
  if (status === 429) return "rate_limit";
  if (status === 409) return "conflict";
  if (status >= 500) return "server";
  return "client";
}

// #region retry-policy
export function shouldRetry(kind: ErrorKind, idempotent: boolean): boolean {
  switch (kind) {
    case "rate_limit":
    case "server":
    case "conflict":
      return true;
    case "timeout":
    case "network":
      return idempotent;
    default:
      return false;
  }
}
// #endregion

/** Exponential backoff with full jitter: uniform in [0, min(cap, base * 2^(attempt-1))]. */
// #region backoff
export function backoffMs(attempt: number, baseMs: number, capMs: number, random: () => number = Math.random): number {
  const ceiling = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(random() * ceiling);
}
// #endregion

/** Runs fn with a deadline. The signal is aborted at the deadline; fn should pass it on. */
export async function withTimeout<T>(name: string, ms: number, fn: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort(parent?.reason);
  parent?.addEventListener("abort", onParentAbort, { once: true });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort(new TimeoutError(name, ms));
          reject(new TimeoutError(name, ms));
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", onParentAbort);
  }
}

export interface AttemptEvent {
  name: string;
  attempt: number;
  ok: boolean;
  durationMs: number;
  error?: string;
  kind?: ErrorKind;
  willRetry?: boolean;
  waitMs?: number;
}

export interface CallOptions {
  timeoutMs: number;
  /** True when repeating the call cannot repeat its effect (reads, or writes with an idempotency key). */
  idempotent: boolean;
  maxAttempts: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  signal?: AbortSignal;
  onAttempt?: (event: AttemptEvent) => void | Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function callWithPolicy<T>(name: string, fn: (signal: AbortSignal) => Promise<T>, options: CallOptions): Promise<T> {
  const sleep = options.sleep ?? realSleep;
  for (let attempt = 1; ; attempt++) {
    const started = performance.now();
    try {
      const result = await withTimeout(name, options.timeoutMs, fn, options.signal);
      await options.onAttempt?.({ name, attempt, ok: true, durationMs: Math.round(performance.now() - started) });
      return result;
    } catch (error) {
      if (options.signal?.aborted) throw error;
      const kind = classify(error);
      const willRetry = shouldRetry(kind, options.idempotent) && attempt < options.maxAttempts;
      const retryAfter = error instanceof CallError ? error.retryAfterMs : undefined;
      const waitMs = willRetry ? Math.min(options.maxBackoffMs, Math.max(retryAfter ?? 0, backoffMs(attempt, options.baseBackoffMs, options.maxBackoffMs, options.random))) : undefined;
      await options.onAttempt?.({ name, attempt, ok: false, durationMs: Math.round(performance.now() - started), error: (error as Error).message, kind, willRetry, waitMs });
      if (!willRetry) throw error;
      await sleep(waitMs!);
    }
  }
}
