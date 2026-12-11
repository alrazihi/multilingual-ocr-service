
-- ============================================================================
-- 04-functions.sql
-- ============================================================================
-- Trigger: set updated_at on document
CREATE OR REPLACE FUNCTION update_doc_updated_at()
RETURNS TRIGGER AS \$\$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
\$\$ LANGUAGE plpgsql;

CREATE TRIGGER trg_doc_updated_at
BEFORE UPDATE ON documents
FOR EACH ROW EXECUTE FUNCTION update_doc_updated_at();

-- Function: get_doc_version_latest
CREATE OR REPLACE FUNCTION get_doc_version_latest(doc_id TEXT)
RETURNS TABLE (version INTEGER, content BYTEA, extracted_text TEXT, ocr_version INTEGER) AS \$\$
BEGIN
  RETURN QUERY
  SELECT version, content, extracted_text, ocr_version
  FROM document_versions
  WHERE document_id = doc_id
  ORDER BY version DESC
  LIMIT 1;
END;
\$\$ LANGUAGE plpgsql;

-- Function: soft_delete_document
CREATE OR REPLACE FUNCTION soft_delete_document(doc_id TEXT, user_id TEXT)
RETURNS TABLE (id TEXT, status TEXT, updated_at TIMESTAMPTZ) AS \$\$
BEGIN
  UPDATE documents
  SET status = 'deleted',
      deleted_at = NOW(),
      updated_at = NOW()
  WHERE id = doc_id
  RETURNING id, status, updated_at;
END;
\$\$ LANGUAGE plpgsql;

-- Function: check_legal_hold(document_id TEXT) RETURNS BOOLEAN
CREATE OR REPLACE FUNCTION check_legal_hold(document_id TEXT)
RETURNS BOOLEAN AS \$\$
DECLARE
  hold_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO hold_count
  FROM legal_hold_documents
  WHERE document_id = doc_id AND released_at IS NULL;
  RETURN hold_count > 0;
END;
\$\$ LANGUAGE plpgsql;

-- Function: get_doc_tenant(document_id TEXT) RETURNS TEXT
CREATE OR REPLACE FUNCTION get_doc_tenant(document_id TEXT)
RETURNS TEXT AS \$\$
BEGIN
  RETURN (SELECT tenant_id FROM documents WHERE id = doc_id);
END;
\$\$ LANGUAGE sql;

