CREATE TABLE IF NOT EXISTS organizations(id text PRIMARY KEY,name text NOT NULL);
CREATE TABLE IF NOT EXISTS shops(org text REFERENCES organizations,id text,name text NOT NULL,PRIMARY KEY(org,id));
CREATE TABLE IF NOT EXISTS members(issuer text,subject text,org text,shop text,access text CHECK(access IN ('owner','viewer')),PRIMARY KEY(issuer,subject,org,shop),FOREIGN KEY(org,shop) REFERENCES shops);
CREATE TABLE IF NOT EXISTS grants_store(org text,shop text,provider text,status text NOT NULL DEFAULT 'unverified',secret_ref text, PRIMARY KEY(org,shop,provider),FOREIGN KEY(org,shop) REFERENCES shops);
CREATE TABLE IF NOT EXISTS orders(org text,shop text,id text,data jsonb NOT NULL,PRIMARY KEY(org,shop,id), FOREIGN KEY(org,shop) REFERENCES shops);
CREATE TABLE IF NOT EXISTS audit(org text,shop text,actor text NOT NULL,action text NOT NULL,at timestamptz DEFAULT now(),FOREIGN KEY(org,shop) REFERENCES shops);
DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='tk_app') THEN CREATE ROLE tk_app NOLOGIN NOBYPASSRLS; END IF; END $$;
GRANT USAGE ON SCHEMA public TO tk_app;
GRANT SELECT ON members,shops,orders TO tk_app;
GRANT INSERT ON orders,audit TO tk_app;
ALTER TABLE members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS self ON members;
CREATE POLICY self ON members FOR SELECT TO tk_app USING
 (issuer=current_setting('tk.issuer',true) AND subject=current_setting('tk.subject',true));
ALTER TABLE shops ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS visible ON shops;
CREATE POLICY visible ON shops FOR SELECT TO tk_app USING
 (EXISTS(SELECT FROM members m WHERE m.org=shops.org AND m.shop=shops.id));
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON orders;
CREATE POLICY scope ON orders FOR SELECT TO tk_app USING
 (org=current_setting('tk.org',true) AND shop=current_setting('tk.shop',true)
 AND EXISTS(SELECT FROM members m WHERE m.org=orders.org AND m.shop=orders.shop));
DROP POLICY IF EXISTS add_order ON orders;
CREATE POLICY add_order ON orders FOR INSERT TO tk_app WITH CHECK
 (org=current_setting('tk.org',true) AND shop=current_setting('tk.shop',true)
 AND EXISTS(SELECT FROM members m WHERE m.org=orders.org AND m.shop=orders.shop AND m.access='owner'));
ALTER TABLE audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS record ON audit;
CREATE POLICY record ON audit FOR INSERT TO tk_app WITH CHECK
 (org=current_setting('tk.org',true) AND shop=current_setting('tk.shop',true)
 AND EXISTS(SELECT FROM members m WHERE m.org=audit.org AND m.shop=audit.shop));
ALTER TABLE grants_store ENABLE ROW LEVEL SECURITY;

ALTER TABLE members DROP CONSTRAINT IF EXISTS members_access_check;
ALTER TABLE members ADD CONSTRAINT members_access_check CHECK(access IN ('owner','operator','finance','viewer'));
DROP POLICY IF EXISTS add_order ON orders;
CREATE POLICY add_order ON orders FOR INSERT TO tk_app WITH CHECK
 (org=current_setting('tk.org',true) AND shop=current_setting('tk.shop',true)
 AND EXISTS(SELECT FROM members m WHERE m.org=orders.org AND m.shop=orders.shop AND m.access IN ('owner','finance')));
CREATE TABLE IF NOT EXISTS studio_state (
 org text, shop text, namespace text, payload jsonb NOT NULL,
 PRIMARY KEY(org,shop,namespace), FOREIGN KEY(org,shop) REFERENCES shops
);
ALTER TABLE studio_state ENABLE ROW LEVEL SECURITY;
GRANT SELECT,INSERT,UPDATE ON studio_state TO tk_app;
DROP POLICY IF EXISTS state_scope ON studio_state;
CREATE POLICY state_scope ON studio_state TO tk_app USING (
 org=current_setting('tk.org',true) AND shop=current_setting('tk.shop',true)
 AND EXISTS(SELECT FROM members m WHERE m.org=studio_state.org AND m.shop=studio_state.shop AND m.access IN ('owner','operator'))
);
GRANT SELECT ON audit TO tk_app;
DROP POLICY IF EXISTS audit_read ON audit;
CREATE POLICY audit_read ON audit FOR SELECT TO tk_app USING (
 org=current_setting('tk.org',true) AND shop=current_setting('tk.shop',true)
 AND EXISTS(SELECT FROM members m WHERE m.org=audit.org AND m.shop=audit.shop AND m.access='owner')
);
CREATE TABLE IF NOT EXISTS demo_initialized(id text PRIMARY KEY);
