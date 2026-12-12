-- DESTRUCTIVE rollback for 0001 (gated by ALLOW_DESTRUCTIVE_DOWN=true).
DROP TABLE IF EXISTS legal_holds;
DROP TABLE IF EXISTS retention_policies;
DROP TABLE IF EXISTS folders;
DROP TABLE IF EXISTS tenants;
