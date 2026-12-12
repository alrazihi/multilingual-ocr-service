-- DESTRUCTIVE rollback for 0004 (gated by ALLOW_DESTRUCTIVE_DOWN=true).
ALTER TABLE review_records DROP CONSTRAINT IF EXISTS review_records_tenant_id_correction_id_fkey;
DROP TABLE IF EXISTS operations;
DROP TABLE IF EXISTS audit_log;
DROP SEQUENCE IF EXISTS audit_log_seq;
DROP TRIGGER IF EXISTS corrections_immutable ON corrections;
DROP TABLE IF EXISTS corrections;
DROP FUNCTION IF EXISTS corrections_immutable_func();
