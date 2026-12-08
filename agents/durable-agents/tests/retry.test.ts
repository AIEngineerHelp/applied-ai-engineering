// The call policy: which errors retry, how long backoff waits, and that timeouts are not retried
// unless the call is idempotent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CallError, TimeoutError, backoffMs, callWithPolicy, classify, shouldRetry, type CallOptions } from "../lib/retry.ts";

const base: Omit<CallOptions, "idempotent"> = { timeoutMs: 50, maxAttempts: 4, baseBackoffMs: 100, maxBackoffMs: 1000 };

function recorder() {
  const waits: number[] = [];
  return { waits, sleep: async (ms: number) => void waits.push(ms) };
}

test("classify maps statuses, error codes, aborts and SDK messages", () => {
  assert.equal(classify(new CallError("x", "rate_limit", 429)), "rate_limit");
  assert.equal(classify({ status: 503 }), "server");
  assert.equal(classify({ statusCode: 409 }), "conflict");
  assert.equal(classify({ status: 400 }), "client");
  assert.equal(classify({ code: "ECONNRESET" }), "network");
  assert.equal(classify({ name: "AbortError" }), "timeout");
  assert.equal(classify(new Error("got status: 429 RESOURCE_EXHAUSTED")), "rate_limit");
  assert.equal(classify(new Error("TypeError: fetch failed")), "network");
  assert.equal(classify(new Error("invalid argument")), "client");
});

test("only rate limits, server errors and in-progress conflicts always retry; timeouts and lost connections only when idempotent", () => {
  for (const kind of ["rate_limit", "server", "conflict"] as const) {
    assert.equal(shouldRetry(kind, false), true);
    assert.equal(shouldRetry(kind, true), true);
  }
  for (const kind of ["timeout", "network"] as const) {
    assert.equal(shouldRetry(kind, false), false);
    assert.equal(shouldRetry(kind, true), true);
  }
  assert.equal(shouldRetry("client", true), false);
});

test("backoff is exponential, capped, and jittered between zero and the ceiling", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => backoffMs(n, 100, 1000, () => 1)), [100, 200, 400, 800, 1000, 1000]);
  assert.equal(backoffMs(5, 100, 1000, () => 0), 0);
  for (let i = 0; i < 200; i++) {
    const w = backoffMs(4, 100, 1000);
    assert.ok(w >= 0 && w <= 800);
  }
});

test("a 429 is retried with backoff until it succeeds", async () => {
  const r = recorder();
  let calls = 0;
  const result = await callWithPolicy(
    "t",
    async () => {
      if (++calls < 3) throw new CallError("rate limited", "rate_limit", 429);
      return "ok";
    },
    { ...base, idempotent: false, sleep: r.sleep, random: () => 1 },
  );
  assert.equal(result, "ok");
  assert.equal(calls, 3);
  assert.deepEqual(r.waits, [100, 200]);
});

test("retries are bounded: the error surfaces after maxAttempts", async () => {
  const r = recorder();
  let calls = 0;
  await assert.rejects(
    callWithPolicy("t", async () => (calls++, Promise.reject(new CallError("down", "server", 503))), { ...base, idempotent: true, sleep: r.sleep }),
    /down/,
  );
  assert.equal(calls, 4);
  assert.equal(r.waits.length, 3);
});

test("a client error is not retried", async () => {
  let calls = 0;
  await assert.rejects(callWithPolicy("t", async () => (calls++, Promise.reject(new CallError("bad", "client", 400))), { ...base, idempotent: true, sleep: async () => {} }));
  assert.equal(calls, 1);
});

test("a timed-out non-idempotent call is not retried", async () => {
  let calls = 0;
  await assert.rejects(
    callWithPolicy("model", (signal) => (calls++, new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)))), { ...base, idempotent: false, sleep: async () => {} }),
    TimeoutError,
  );
  assert.equal(calls, 1);
});

test("a timed-out idempotent call is retried, and the signal tells the slow call to stop", async () => {
  let calls = 0;
  let aborted = 0;
  const result = await callWithPolicy(
    "orders.lookup",
    (signal) => {
      calls++;
      if (calls === 1)
        return new Promise((_, reject) =>
          signal.addEventListener("abort", () => {
            aborted++;
            reject(signal.reason);
          }),
        );
      return Promise.resolve("found");
    },
    { ...base, idempotent: true, sleep: async () => {} },
  );
  assert.equal(result, "found");
  assert.equal(calls, 2);
  assert.equal(aborted, 1);
});

test("Retry-After from the provider is honoured, within the cap", async () => {
  const r = recorder();
  let calls = 0;
  await callWithPolicy(
    "t",
    async () => {
      if (++calls === 1) throw new CallError("slow down", "rate_limit", 429, 700);
      if (calls === 2) throw new CallError("slow down", "rate_limit", 429, 60_000);
      return 1;
    },
    { ...base, idempotent: false, sleep: r.sleep, random: () => 0 },
  );
  assert.deepEqual(r.waits, [700, 1000]);
});
