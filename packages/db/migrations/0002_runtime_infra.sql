CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY,
  issuer text,
  subject text,
  verifier text,
  state text,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_sessions_expiry ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS jobs (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  kind text NOT NULL,
  dedupe_key text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  state text NOT NULL DEFAULT 'READY' CHECK (state IN ('READY','RUNNING','RETRY','DONE','FAILED','CANCELLED')),
  run_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  worker_id text,
  generation integer NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_jobs_active_dedupe
  ON jobs (org, shop, kind, dedupe_key)
  WHERE dedupe_key IS NOT NULL AND state IN ('READY','RETRY','RUNNING');
CREATE INDEX IF NOT EXISTS ix_job_ready ON jobs (run_at, id)
  WHERE state IN ('READY','RETRY');
CREATE INDEX IF NOT EXISTS ix_job_expired ON jobs (lease_until)
  WHERE state = 'RUNNING';

CREATE TABLE IF NOT EXISTS outbox (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  event_key text NOT NULL,
  topic text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  dispatched_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org, shop, event_key)
);
CREATE INDEX IF NOT EXISTS ix_outbox_pending ON outbox (created_at)
  WHERE dispatched_at IS NULL;

CREATE TABLE IF NOT EXISTS inbox (
  id text PRIMARY KEY,
  provider text NOT NULL,
  event_key text NOT NULL,
  org text,
  shop text,
  payload jsonb NOT NULL,
  state text NOT NULL DEFAULT 'RECEIVED' CHECK (state IN ('RECEIVED','PROCESSED','IGNORED','FAILED')),
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (provider, event_key)
);

CREATE TABLE IF NOT EXISTS command_keys (
  org text NOT NULL,
  shop text NOT NULL,
  action text NOT NULL,
  idem_key text NOT NULL,
  payload_hash text NOT NULL,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org, shop, action, idem_key)
);

CREATE TABLE IF NOT EXISTS alerts (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('info','warn','critical')),
  category text NOT NULL,
  title text NOT NULL,
  reason text NOT NULL,
  target_ref text,
  resolved_at timestamptz,
  resolved_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org, shop) REFERENCES shops (org, id)
);
CREATE INDEX IF NOT EXISTS ix_alerts_open ON alerts (org, shop, created_at DESC)
  WHERE resolved_at IS NULL;
ALTER TABLE alerts ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON alerts TO tk_app;
DROP POLICY IF EXISTS alerts_read ON alerts;
CREATE POLICY alerts_read ON alerts FOR SELECT TO tk_app USING (
  org = current_setting('tk.org', true) AND shop = current_setting('tk.shop', true)
  AND EXISTS (SELECT FROM members m WHERE m.org = alerts.org AND m.shop = alerts.shop)
);
DROP POLICY IF EXISTS alerts_write ON alerts;
CREATE POLICY alerts_write ON alerts FOR ALL TO tk_app USING (
  org = current_setting('tk.org', true) AND shop = current_setting('tk.shop', true)
  AND EXISTS (SELECT FROM members m WHERE m.org = alerts.org AND m.shop = alerts.shop AND m.access IN ('owner','operator','finance'))
) WITH CHECK (
  org = current_setting('tk.org', true) AND shop = current_setting('tk.shop', true)
  AND EXISTS (SELECT FROM members m WHERE m.org = alerts.org AND m.shop = alerts.shop AND m.access IN ('owner','operator','finance'))
);
