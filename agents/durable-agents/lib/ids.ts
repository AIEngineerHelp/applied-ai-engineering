import { createHash, randomBytes } from "node:crypto";

/** Short, sortable-enough ids with a readable prefix: tkt_…, run_…, re_…, em_… */
export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${randomBytes(5).toString("hex")}`;
}

/** Fingerprint of a request body, so a reused idempotency key with different parameters is caught. */
export function requestHash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
}
