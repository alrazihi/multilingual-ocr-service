-- =============================================================================
-- 0002_documents.sql  (Phase 4C.1 Gate 2)
-- Documents, immutable version snapshots, legal-hold memberships.
-- Applied transactionally by the migration runner. No BEGIN/COMMIT here.
-- Rollback (destructive): 0002_documents.down.sql
-- =============================================================================

CREATE TABLE documents (
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    id              TEXT NOT NULL,
    doc_type        TEXT NOT NULL DEFAULT 'document',
    title           TEXT NOT NULL DEFAULT '',
    path            TEXT,
    parent_id       TEXT,
    folder_id       TEXT,
    status          TEXT NOT NULL DEFAULT 'active'
                    CHECK (status IN ('draft', 'pending_ocr', 'indexed', 'active', 'archived', 'deleted')),
    ocr_status      TEXT NOT NULL DEFAULT 'pending_ocr'
                    CHECK (ocr_status IN ('draft', 'pending_ocr', 'indexed', 'active', 'archived', 'deleted')),
    content         TEXT,
    -- Raw OCR output, stored verbatim. Empty string and NULL are both valid
    -- domain outcomes (empty OCR is representable); no length check.
    extracted_text  TEXT,
    ocr_indexed     BOOLEAN NOT NULL DEFAULT FALSE,
    ocr_version     INT NOT NULL DEFAULT 0 CHECK (ocr_version >= 0),
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    tags            TEXT[] NOT NULL DEFAULT '{}',
    legal_hold      BOOLEAN NOT NULL DEFAULT FALSE,
    retention_policy TEXT,
    -- Domain versioning starts at 1 (types.js `version || 1`); 0 is invalid.
    version         INT NOT NULL DEFAULT 1 CHECK (version >= 1),
    -- Adapter-managed optimistic-concurrency token (not a domain field).
    row_version     BIGINT NOT NULL DEFAULT 0 CHECK (row_version >= 0),
    created_at      TIMESTAMPTZ NOT NULL,
    updated_at      TIMESTAMPTZ NOT NULL,
    created_by      TEXT,
    access_control  JSONB NOT NULL DEFAULT '{"readers":[],"writers":[]}'::jsonb,
    PRIMARY KEY (tenant_id, id),
    -- RESTRICT (not SET NULL) on composite FKs: SET NULL would null the
    -- NOT NULL tenant_id. Parents are never hard-deleted by the domain.
    FOREIGN KEY (tenant_id, parent_id) REFERENCES documents (tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, folder_id) REFERENCES folders (tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, retention_policy) REFERENCES retention_policies (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX documents_tenant_status_idx ON documents (tenant_id, status);
CREATE INDEX documents_tenant_folder_idx ON documents (tenant_id, folder_id);
CREATE INDEX documents_tenant_type_idx ON documents (tenant_id, doc_type);
CREATE INDEX documents_tags_gin_idx ON documents USING GIN (tags);
CREATE INDEX documents_metadata_gin_idx ON documents USING GIN (metadata);

CREATE TABLE document_versions (
    tenant_id     TEXT NOT NULL,
    document_id   TEXT NOT NULL,
    version       INT NOT NULL CHECK (version >= 1),
    snapshot_at   TIMESTAMPTZ,
    content       TEXT,
    -- Snapshot OCR text, verbatim (may be empty/NULL as in the domain).
    ocr_text      TEXT,
    ocr_version   INT CHECK (ocr_version IS NULL OR ocr_version >= 0),
    metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at    TIMESTAMPTZ,
    created_by    TEXT,
    is_immutable  BOOLEAN NOT NULL DEFAULT TRUE,
    PRIMARY KEY (tenant_id, document_id, version),
    -- RESTRICT: deleting a document must never silently destroy its version
    -- history. The domain soft-deletes documents (status='deleted').
    FOREIGN KEY (tenant_id, document_id) REFERENCES documents (tenant_id, id) ON DELETE RESTRICT
);

CREATE OR REPLACE FUNCTION document_versions_immutable_func() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.is_immutable THEN
        RAISE EXCEPTION 'document version % is immutable', OLD.version
            USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER document_versions_immutable
    BEFORE UPDATE OR DELETE ON document_versions
    FOR EACH ROW EXECUTE FUNCTION document_versions_immutable_func();

-- Legal-hold memberships (materializes LegalHold.documentIds, which is a
-- Set in the domain and cannot round-trip through JSON — Baseline D1).
CREATE TABLE legal_hold_documents (
    tenant_id     TEXT NOT NULL,
    legal_hold_id TEXT NOT NULL,
    document_id   TEXT NOT NULL,
    applied_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, legal_hold_id, document_id),
    FOREIGN KEY (tenant_id, legal_hold_id) REFERENCES legal_holds (tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, document_id) REFERENCES documents (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX legal_hold_documents_document_idx ON legal_hold_documents (tenant_id, document_id);
CREATE INDEX folders_tenant_idx ON folders (tenant_id);
