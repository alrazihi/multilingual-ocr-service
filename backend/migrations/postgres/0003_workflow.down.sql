-- DESTRUCTIVE rollback for 0003 (gated by ALLOW_DESTRUCTIVE_DOWN=true).
DROP TABLE IF EXISTS review_records;
DROP TABLE IF EXISTS review_assignments;
DROP TABLE IF EXISTS review_tasks;
