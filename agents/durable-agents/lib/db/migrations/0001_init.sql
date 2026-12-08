-- Durable support agent: tickets, the run queue, approvals, audit, budgets, and the local
-- providers' ledgers (what really happened). LangGraph's checkpoint tables are created by
-- PostgresSaver.setup() in the same migration step (see lib/db/migrate.ts).

-- Orders the agent can look up (the local commerce system). Amounts are integer cents.
CREATE TABLE orders (
  id              text PRIMARY KEY,
  customer_email  text NOT NULL,
  customer_name   text NOT NULL,
  total_cents     integer NOT NULL CHECK (total_cents >= 0),
  currency        text NOT NULL DEFAULT 'USD',
  items           jsonb NOT NULL DEFAULT '[]',
  payment_ref     text NOT NULL,             -- e.g. a Stripe PaymentIntent id
  placed_at       timestamptz NOT NULL,
  delivered_at    timestamptz
);

CREATE TABLE tickets (
  id              text PRIMARY KEY,
  external_id     text UNIQUE,               -- the source system's id; resubmitting it is a no-op
  source          text NOT NULL DEFAULT 'api',
  customer_email  text NOT NULL,
  customer_name   text NOT NULL,
  subject         text NOT NULL,
  body            text NOT NULL,
  order_id        text,
  status          text NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open','in_progress','waiting_approval','resolved','denied','needs_human','failed')),
  resolution      text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tickets_status_idx ON tickets (status, created_at DESC);

-- One row per agent run. This table is also the job queue: workers claim rows with
-- FOR UPDATE SKIP LOCKED and hold a lease that they extend with heartbeats.
CREATE TABLE runs (
  id               text PRIMARY KEY,
  ticket_id        text NOT NULL REFERENCES tickets(id),
  thread_id        text NOT NULL UNIQUE,     -- LangGraph thread: where the checkpoints live
  status           text NOT NULL DEFAULT 'queued'
                   CHECK (status IN ('queued','running','waiting_approval','paused','succeeded','handed_off','dead','cancelled')),
  attempts         integer NOT NULL DEFAULT 0,
  max_attempts     integer NOT NULL DEFAULT 4,
  available_at     timestamptz NOT NULL DEFAULT now(),
  lease_owner      text,
  lease_expires_at timestamptz,
  heartbeat_at     timestamptz,
  last_error       text,
  chaos            jsonb,                    -- fault injection for this run (testing only)
  budget_usd       numeric(12,6) NOT NULL,
  budget_calls     integer NOT NULL,
  cost_usd         numeric(12,6) NOT NULL DEFAULT 0,
  input_tokens     integer NOT NULL DEFAULT 0,
  output_tokens    integer NOT NULL DEFAULT 0,
  model_calls      integer NOT NULL DEFAULT 0,
  outcome          text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  started_at       timestamptz,
  finished_at      timestamptz
);
CREATE INDEX runs_claim_idx ON runs (status, available_at);
CREATE INDEX runs_ticket_idx ON runs (ticket_id);

-- The per-run trace: steps, tool calls, retries, checkpoints, chaos, leases.
CREATE TABLE run_events (
  id           bigserial PRIMARY KEY,
  run_id       text NOT NULL REFERENCES runs(id),
  at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  kind         text NOT NULL,
  step         text,
  worker       text,
  attempt      integer,
  duration_ms  integer,
  data         jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX run_events_run_idx ON run_events (run_id, id);

CREATE TABLE approvals (
  id            text PRIMARY KEY,
  run_id        text NOT NULL UNIQUE REFERENCES runs(id),
  ticket_id     text NOT NULL REFERENCES tickets(id),
  amount_cents  integer NOT NULL,
  reason        text NOT NULL,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_at  timestamptz NOT NULL DEFAULT now(),
  decided_by    text,
  decided_at    timestamptz,
  note          text
);
CREATE INDEX approvals_status_idx ON approvals (status, requested_at);

CREATE TABLE audit_log (
  id      bigserial PRIMARY KEY,
  at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor   text NOT NULL,                     -- operator:<name>, worker:<id>, api:<key name>, system
  action  text NOT NULL,
  target  text,
  data    jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_at_idx ON audit_log (at DESC);

-- Operator switches: the kill switch lives here.
CREATE TABLE settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_by  text,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO settings (key, value, updated_by) VALUES ('kill_switch', '{"engaged": false}', 'migration');

-- Model spend per UTC day, for the daily budget.
CREATE TABLE spend_daily (
  day        date PRIMARY KEY,
  usd        numeric(12,6) NOT NULL DEFAULT 0,
  calls      integer NOT NULL DEFAULT 0
);

-- Fixed-window counters for the intake API and sign-in.
CREATE TABLE rate_limits (
  key           text NOT NULL,
  window_start  timestamptz NOT NULL,
  count         integer NOT NULL,
  PRIMARY KEY (key, window_start)
);

CREATE TABLE workers (
  id            text PRIMARY KEY,
  pid           integer NOT NULL,
  host          text NOT NULL,
  started_at    timestamptz NOT NULL DEFAULT now(),
  heartbeat_at  timestamptz NOT NULL DEFAULT now(),
  status        text NOT NULL DEFAULT 'running',
  running       integer NOT NULL DEFAULT 0
);

-- Chaos faults that must fire once per run even across process restarts.
CREATE TABLE chaos_fired (
  key       text PRIMARY KEY,
  fired_at  timestamptz NOT NULL DEFAULT now()
);

-- Local payment provider ledger (the default provider). Idempotency keys are honoured the
-- way Stripe documents them: same key and same parameters return the original result.
CREATE TABLE payment_ledger (
  id               text PRIMARY KEY,
  idempotency_key  text UNIQUE,              -- NULL when a caller sends none (the naive baseline)
  request_hash     text NOT NULL,
  order_id         text NOT NULL,
  payment_ref      text NOT NULL,
  amount_cents     integer NOT NULL CHECK (amount_cents > 0),
  status           text NOT NULL CHECK (status IN ('processing','succeeded')),
  replays          integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  completed_at     timestamptz
);
CREATE INDEX payment_ledger_order_idx ON payment_ledger (order_id);

-- Local email provider (an outbox). Same idempotency contract.
CREATE TABLE email_outbox (
  id               text PRIMARY KEY,
  idempotency_key  text UNIQUE,
  request_hash     text NOT NULL,
  ticket_id        text NOT NULL,
  to_address       text NOT NULL,
  subject          text NOT NULL,
  body             text NOT NULL,
  status           text NOT NULL CHECK (status IN ('processing','sent')),
  replays          integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  sent_at          timestamptz
);
CREATE INDEX email_outbox_ticket_idx ON email_outbox (ticket_id);
