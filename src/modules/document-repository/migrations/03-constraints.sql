
-- ============================================================================
-- 03-constraints.sql
-- ============================================================================
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS archive_reason TEXT;
ALTER TABLE ocr_jobs ADD COLUMN IF NOT EXISTS scheduled_at TIMESTAMPTZ;

-- Check constraints
DO  BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_documents_status') THEN
    ALTER TABLE documents ADD CONSTRAINT ck_documents_status CHECK (status IN ('active', 'archived', 'deleted', 'quarantined', 'pending'));
  END IF;
END ;

DO  BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_ocr_jobs_status') THEN
    ALTER TABLE ocr_jobs ADD CONSTRAINT ck_ocr_jobs_status CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'dead_letter'));
  END IF;
END ;

