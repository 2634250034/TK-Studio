CREATE TABLE IF NOT EXISTS agent_threads (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  owner_subject text NOT NULL,
  title text NOT NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org, shop) REFERENCES shops (org, id)
);
CREATE INDEX IF NOT EXISTS ix_agent_threads_shop ON agent_threads (org, shop, created_at DESC);

CREATE TABLE IF NOT EXISTS agent_messages (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  thread_id text NOT NULL REFERENCES agent_threads (id) ON DELETE CASCADE,
  seq integer NOT NULL,
  role text NOT NULL CHECK (role IN ('user','assistant','system')),
  parts jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (thread_id, seq),
  FOREIGN KEY (org, shop) REFERENCES shops (org, id)
);

CREATE TABLE IF NOT EXISTS workflows (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  name text NOT NULL,
  state text NOT NULL DEFAULT 'DRAFT' CHECK (state IN ('DRAFT','PUBLISHED','ARCHIVED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org, shop) REFERENCES shops (org, id)
);

CREATE TABLE IF NOT EXISTS workflow_versions (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  workflow_id text NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
  revision integer NOT NULL,
  graph_json jsonb NOT NULL,
  published_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workflow_id, revision),
  FOREIGN KEY (org, shop) REFERENCES shops (org, id)
);

CREATE TABLE IF NOT EXISTS agent_runs (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  thread_id text REFERENCES agent_threads (id) ON DELETE SET NULL,
  workflow_version_id text REFERENCES workflow_versions (id) ON DELETE SET NULL,
  actor_subject text NOT NULL,
  status text NOT NULL CHECK (status IN ('RUNNING','AWAITING_APPROVAL','COMPLETED','FAILED','CANCELLED')),
  prompt text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  FOREIGN KEY (org, shop) REFERENCES shops (org, id)
);

CREATE TABLE IF NOT EXISTS run_events (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  run_id text NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
  seq integer NOT NULL,
  kind text NOT NULL,
  safe_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, seq),
  FOREIGN KEY (org, shop) REFERENCES shops (org, id)
);

CREATE TABLE IF NOT EXISTS tool_calls (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  run_id text NOT NULL REFERENCES agent_runs (id) ON DELETE CASCADE,
  call_id text NOT NULL,
  node_id text,
  tool_name text NOT NULL,
  args_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  args_digest text NOT NULL,
  requires_approval boolean NOT NULL DEFAULT false,
  state text NOT NULL CHECK (state IN ('PENDING','AWAITING_APPROVAL','APPROVED','REJECTED','DONE','FAILED')),
  command_key text,
  result_json jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org, shop, call_id),
  FOREIGN KEY (org, shop) REFERENCES shops (org, id)
);

CREATE TABLE IF NOT EXISTS tool_approvals (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  call_id text NOT NULL,
  actor_subject text NOT NULL,
  args_digest text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approve','reject')),
  decided_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org, shop, call_id),
  FOREIGN KEY (org, shop) REFERENCES shops (org, id)
);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'agent_threads','agent_messages','workflows','workflow_versions',
    'agent_runs','run_events','tool_calls','tool_approvals'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO tk_app', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_scope', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I FOR ALL TO tk_app USING (
        org = current_setting(''tk.org'', true) AND shop = current_setting(''tk.shop'', true)
        AND EXISTS (SELECT FROM members m WHERE m.org = %I.org AND m.shop = %I.shop)
      ) WITH CHECK (
        org = current_setting(''tk.org'', true) AND shop = current_setting(''tk.shop'', true)
        AND EXISTS (SELECT FROM members m WHERE m.org = %I.org AND m.shop = %I.shop AND m.access IN (''owner'',''operator'',''finance''))
      )',
      t || '_scope', t, t, t, t, t
    );
  END LOOP;
END $$;
