-- DESTRUCTIVE rollback for 0002 (gated by ALLOW_DESTRUCTIVE_DOWN=true).
DROP TABLE IF EXISTS legal_hold_documents;
DROP TRIGGER IF EXISTS document_versions_immutable ON document_versions;
DROP TABLE IF EXISTS document_versions;
DROP TABLE IF EXISTS documents;
DROP FUNCTION IF EXISTS document_versions_immutable_func();
