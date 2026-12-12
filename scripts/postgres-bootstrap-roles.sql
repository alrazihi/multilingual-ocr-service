-- =============================================================================
-- PostgreSQL role bootstrap (Phase 4C.1 Gate 3)
-- Run ONCE per cluster as a superuser, e.g.:
--   psql "$ADMIN_URL" -v app_pw='...' -v migrator_pw='...' -v backup_pw='...' \
--        -f scripts/postgres-bootstrap-roles.sql
-- Replace the passwords with real secrets from your secret store. NEVER commit
-- real passwords. The test harness (tests/helpers/postgres-test-env.js)
-- performs the equivalent operations with throwaway test-only passwords.
--
-- Roles:
--   ocr_app       request-serving role. NOBYPASSRLS, not owner, no DDL.
--   ocr_migrator  schema owner / migration role (separate credentials,
--                 BYPASSRLS for cross-tenant verification tooling only).
--   ocr_backup    backup process only (pg_dump). Separate credentials.
-- =============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ocr_app') THEN
        CREATE ROLE ocr_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD :'app_pw';
    ELSE
        ALTER ROLE ocr_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD :'app_pw';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ocr_migrator') THEN
        CREATE ROLE ocr_migrator LOGIN NOSUPERUSER BYPASSRLS PASSWORD :'migrator_pw';
    ELSE
        ALTER ROLE ocr_migrator LOGIN NOSUPERUSER BYPASSRLS PASSWORD :'migrator_pw';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ocr_backup') THEN
        CREATE ROLE ocr_backup LOGIN NOSUPERUSER BYPASSRLS PASSWORD :'backup_pw';
    ELSE
        ALTER ROLE ocr_backup LOGIN NOSUPERUSER BYPASSRLS PASSWORD :'backup_pw';
    END IF;
END
$$;
