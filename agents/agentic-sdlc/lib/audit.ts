// Auditable always: every agent action, MCP call, commit and human decision is one JSON line.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { AuditEvent } from "./types.ts";

export class AuditLog {
  readonly events: AuditEvent[] = [];

  constructor(
    private runId: string,
    private file?: string,
  ) {
    if (file) mkdirSync(dirname(file), { recursive: true });
  }

  record(kind: AuditEvent["actor"]["kind"], name: string, action: string, detail: Record<string, unknown> = {}): AuditEvent {
    const event: AuditEvent = { ts: new Date().toISOString(), runId: this.runId, actor: { kind, name }, action, detail };
    this.events.push(event);
    if (this.file) appendFileSync(this.file, JSON.stringify(event) + "\n");
    return event;
  }

  agent(name: string, action: string, detail?: Record<string, unknown>) {
    return this.record("agent", name, action, detail);
  }
  human(name: string, action: string, detail?: Record<string, unknown>) {
    return this.record("human", name, action, detail);
  }
  system(action: string, detail?: Record<string, unknown>) {
    return this.record("system", "orchestrator", action, detail);
  }
}
