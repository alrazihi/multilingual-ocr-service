-- =============================================================================
-- 0005_security.sql  (Phase 4C.1 Gates 2+3)
-- Row-level security (FORCE, fail-closed), least-privilege grants, and the
-- tenant-enumeration function used only by app-role startup hydration.
-- Roles ocr_app / ocr_migrator / ocr_backup must already exist (bootstrap
-- script scripts/postgres-bootstrap-roles.sql, or the test harness). The
-- migration runner refuses to apply this file without them.
-- Applied transactionally by the migration runner. No BEGIN/COMMIT here.
-- Rollback (destructive): 0005_security.down.sql
-- =============================================================================

ALTER TABLE tenants              ENABLE ROW LEVEL SECURITY;
ALTER TABLE folders              ENABLE ROW LEVEL SECURITY;
ALTER TABLE retention_policies   ENABLE ROW LEVEL SECURITY;
ALTER TABLE legal_holds          ENABLE ROW LEVEL SECURITY;
ALTER TABLE legal_hold_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents            ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_versions    ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_tasks         ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_assignments   ENABLE ROW LEVEL SECURITY;
ALTER TABLE review_records       ENABLE ROW LEVEL SECURITY;
ALTER TABLE corrections          ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log            ENABLE ROW LEVEL SECURITY;
ALTER TABLE operations           ENABLE ROW LEVEL SECURITY;

ALTER TABLE tenants              FORCE ROW LEVEL SECURITY;
ALTER TABLE folders              FORCE ROW LEVEL SECURITY;
ALTER TABLE retention_policies   FORCE ROW LEVEL SECURITY;
ALTER TABLE legal_holds          FORCE ROW LEVEL SECURITY;
ALTER TABLE legal_hold_documents FORCE ROW LEVEL SECURITY;
ALTER TABLE documents            FORCE ROW LEVEL SECURITY;
ALTER TABLE document_versions    FORCE ROW LEVEL SECURITY;
ALTER TABLE review_tasks         FORCE ROW LEVEL SECURITY;
ALTER TABLE review_assignments   FORCE ROW LEVEL SECURITY;
ALTER TABLE review_records       FORCE ROW LEVEL SECURITY;
ALTER TABLE corrections          FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_log            FORCE ROW LEVEL SECURITY;
ALTER TABLE operations           FORCE ROW LEVEL SECURITY;

-- Fail-closed policies: current_setting(..., true) is NULL when the
-- transaction-local tenant context is absent, so no row matches.
CREATE POLICY tenant_isolation ON tenants
    USING (id = current_setting('app.tenant_id', true))
    WITH CHECK (id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON folders
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON retention_policies
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON legal_holds
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON legal_hold_documents
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON documents
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON document_versions
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON review_tasks
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON review_assignments
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON review_records
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON corrections
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON audit_log
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

CREATE POLICY tenant_isolation ON operations
    USING (tenant_id = current_setting('app.tenant_id', true))
    WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

-- Tenant enumeration for app-role startup hydration ONLY. SECURITY DEFINER
-- owned by the migrator (BYPASSRLS) returns tenant IDs and nothing else;
-- ocr_app cannot read the tenants table beyond its own row.
CREATE OR REPLACE FUNCTION list_tenant_ids() RETURNS SETOF TEXT
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$ SELECT id FROM public.tenants ORDER BY id $$;

REVOKE ALL ON FUNCTION list_tenant_ids() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION list_tenant_ids() TO ocr_app;

-- Schema privileges: app/backup may use (not create in) the public schema.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO ocr_app;
GRANT USAGE ON SCHEMA public TO ocr_backup;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;

-- ocr_app (request-serving role): least privilege, no DELETE except where the
-- adapter demonstrably needs it inside a tenant-scoped transaction
-- (assignment/record sub-row rewrite, hold membership maintenance).
GRANT SELECT, INSERT, UPDATE ON tenants TO ocr_app;
GRANT SELECT, INSERT, UPDATE ON folders TO ocr_app;
GRANT SELECT, INSERT, UPDATE ON retention_policies TO ocr_app;
GRANT SELECT, INSERT, UPDATE ON legal_holds TO ocr_app;
GRANT SELECT, INSERT, DELETE ON legal_hold_documents TO ocr_app;
GRANT SELECT, INSERT, UPDATE ON documents TO ocr_app;
GRANT SELECT, INSERT ON document_versions TO ocr_app;
GRANT SELECT, INSERT, UPDATE ON review_tasks TO ocr_app;
GRANT SELECT, INSERT, DELETE ON review_assignments TO ocr_app;
GRANT SELECT, INSERT, DELETE ON review_records TO ocr_app;
GRANT SELECT, INSERT ON corrections TO ocr_app;
GRANT UPDATE (status, resolved, applied_to, reason) ON corrections TO ocr_app;
GRANT SELECT, INSERT ON audit_log TO ocr_app;
GRANT USAGE ON SEQUENCE audit_log_seq TO ocr_app;
GRANT SELECT, INSERT ON operations TO ocr_app;
-- Ledger read for the app-role startup preflight (versions/checksums only).
GRANT SELECT ON schema_migrations TO ocr_app;

-- ocr_backup (backup process only): read everything for pg_dump.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO ocr_backup;
GRANT SELECT ON schema_migrations TO ocr_backup;
