// Email: the local outbox (default) records every message the service sends, with the same
// idempotency contract as the payments provider. Resend is opt-in (EMAIL_PROVIDER=resend);
// Resend keeps idempotency keys for 24 hours and answers a repeated key with the original result.
import type { Db } from "../db/pool.ts";
import { CallError, statusKind } from "../retry.ts";
import { newId, requestHash } from "../ids.ts";

export interface EmailMessage {
  ticketId: string;
  to: string;
  subject: string;
  body: string;
  idempotencyKey: string | null;
}

export interface EmailResult {
  messageId: string;
  replayed: boolean;
}

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage, signal?: AbortSignal): Promise<EmailResult>;
}

export interface EmailFaults {
  /** Milliseconds this send takes; the provider keeps going even if the caller stops waiting. */
  delayMs?: () => Promise<number>;
}

export class LocalOutbox implements EmailProvider {
  readonly name = "local";
  constructor(
    private db: Db,
    private faults: EmailFaults = {},
  ) {}

  async send(message: EmailMessage): Promise<EmailResult> {
    const hash = requestHash({ to: message.to, subject: message.subject, body: message.body });
    const id = newId("em");
    const inserted = await this.db.query(
      `INSERT INTO email_outbox (id, idempotency_key, request_hash, ticket_id, to_address, subject, body, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'processing') ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`,
      [id, message.idempotencyKey, hash, message.ticketId, message.to, message.subject, message.body],
    );
    if (inserted.rowCount === 0) return this.replay(message.idempotencyKey!, hash);
    const delay = (await this.faults.delayMs?.()) ?? 0;
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
    await this.db.query("UPDATE email_outbox SET status = 'sent', sent_at = clock_timestamp() WHERE id = $1", [id]);
    return { messageId: id, replayed: false };
  }

  private async replay(key: string, hash: string): Promise<EmailResult> {
    await this.db.query("UPDATE email_outbox SET status = 'sent', sent_at = clock_timestamp() WHERE idempotency_key = $1 AND status = 'processing' AND created_at < clock_timestamp() - interval '30 seconds'", [key]);
    const { rows } = await this.db.query<{ id: string; request_hash: string; status: string }>("SELECT id, request_hash, status FROM email_outbox WHERE idempotency_key = $1", [key]);
    const row = rows[0];
    if (!row) throw new CallError("idempotency key vanished", "server", 500);
    if (row.request_hash !== hash) throw new CallError(`idempotency key ${key} was reused with a different message`, "client", 409);
    if (row.status === "processing") throw new CallError(`a send with idempotency key ${key} is still in progress`, "conflict", 409, 500);
    await this.db.query("UPDATE email_outbox SET replays = replays + 1 WHERE id = $1", [row.id]);
    return { messageId: row.id, replayed: true };
  }
}

/** The subset of the Resend client this adapter uses. */
export interface ResendLike {
  emails: {
    send(
      payload: { from: string; to: string; subject: string; text: string },
      options: { idempotencyKey: string },
    ): Promise<{ data: { id: string } | null; error: { message: string; name?: string; statusCode?: number | null } | null }>;
  };
}

export class ResendEmail implements EmailProvider {
  readonly name = "resend";
  constructor(
    private resend: ResendLike,
    private from: string,
  ) {}

  static async fromEnv(from: string): Promise<ResendEmail> {
    const key = process.env.RESEND_API_KEY;
    if (!key) throw new Error("EMAIL_PROVIDER=resend needs RESEND_API_KEY");
    const { Resend } = await import("resend");
    return new ResendEmail(new Resend(key) as unknown as ResendLike, from);
  }

  async send(message: EmailMessage): Promise<EmailResult> {
    if (!message.idempotencyKey) throw new CallError("Resend sends require an idempotency key in this service", "client", 400);
    const { data, error } = await this.resend.emails.send({ from: this.from, to: message.to, subject: message.subject, text: message.body }, { idempotencyKey: message.idempotencyKey });
    if (error || !data) {
      const status = error?.statusCode ?? 500;
      // Resend: 409 concurrent_idempotent_requests is safe to retry; invalid_idempotent_request is not.
      const kind = status === 409 && error?.name === "invalid_idempotent_request" ? "client" : statusKind(status);
      throw new CallError(`Resend: ${error?.message ?? "no data"}`, kind, status);
    }
    // Resend does not say whether a response was replayed.
    return { messageId: data.id, replayed: false };
  }
}
