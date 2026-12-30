CREATE TABLE IF NOT EXISTS ad_spend (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  report_date text NOT NULL,
  campaign text NOT NULL,
  sku text NOT NULL DEFAULT '',
  spend_cents integer NOT NULL CHECK (spend_cents >= 0),
  gmv_cents integer NOT NULL DEFAULT 0 CHECK (gmv_cents >= 0),
  currency char(3) NOT NULL DEFAULT 'USD',
  source text NOT NULL DEFAULT 'manual',
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org, shop) REFERENCES shops (org, id),
  UNIQUE (org, shop, report_date, campaign, sku)
);
CREATE INDEX IF NOT EXISTS ix_ad_spend_shop_date ON ad_spend (org, shop, report_date DESC);
ALTER TABLE ad_spend ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON ad_spend TO tk_app;
DROP POLICY IF EXISTS ad_spend_read ON ad_spend;
CREATE POLICY ad_spend_read ON ad_spend FOR SELECT TO tk_app USING (
  org = current_setting('tk.org', true) AND shop = current_setting('tk.shop', true)
  AND EXISTS (SELECT FROM members m WHERE m.org = ad_spend.org AND m.shop = ad_spend.shop)
);
DROP POLICY IF EXISTS ad_spend_write ON ad_spend;
CREATE POLICY ad_spend_write ON ad_spend FOR ALL TO tk_app USING (
  org = current_setting('tk.org', true) AND shop = current_setting('tk.shop', true)
  AND EXISTS (SELECT FROM members m WHERE m.org = ad_spend.org AND m.shop = ad_spend.shop AND m.access IN ('owner','finance'))
) WITH CHECK (
  org = current_setting('tk.org', true) AND shop = current_setting('tk.shop', true)
  AND EXISTS (SELECT FROM members m WHERE m.org = ad_spend.org AND m.shop = ad_spend.shop AND m.access IN ('owner','finance'))
);

CREATE TABLE IF NOT EXISTS automation_rules (
  id text PRIMARY KEY,
  org text NOT NULL,
  shop text NOT NULL,
  name text NOT NULL,
  trigger text NOT NULL CHECK (trigger IN ('margin_drop','missing_cost','refund_spike')),
  threshold integer NOT NULL,
  action text NOT NULL CHECK (action IN ('raise_alert','pause_publish')),
  enabled boolean NOT NULL DEFAULT true,
  max_runs_per_day integer NOT NULL DEFAULT 5 CHECK (max_runs_per_day BETWEEN 1 AND 100),
  version integer NOT NULL DEFAULT 1,
  last_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org, shop) REFERENCES shops (org, id)
);
ALTER TABLE automation_rules ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON automation_rules TO tk_app;
DROP POLICY IF EXISTS rules_read ON automation_rules;
CREATE POLICY rules_read ON automation_rules FOR SELECT TO tk_app USING (
  org = current_setting('tk.org', true) AND shop = current_setting('tk.shop', true)
  AND EXISTS (SELECT FROM members m WHERE m.org = automation_rules.org AND m.shop = automation_rules.shop)
);
DROP POLICY IF EXISTS rules_write ON automation_rules;
CREATE POLICY rules_write ON automation_rules FOR ALL TO tk_app USING (
  org = current_setting('tk.org', true) AND shop = current_setting('tk.shop', true)
  AND EXISTS (SELECT FROM members m WHERE m.org = automation_rules.org AND m.shop = automation_rules.shop AND m.access IN ('owner','operator'))
) WITH CHECK (
  org = current_setting('tk.org', true) AND shop = current_setting('tk.shop', true)
  AND EXISTS (SELECT FROM members m WHERE m.org = automation_rules.org AND m.shop = automation_rules.shop AND m.access IN ('owner','operator'))
);
