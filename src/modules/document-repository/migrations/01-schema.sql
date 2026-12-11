-- =============================================================================
-- Multilingual OCR Service — PostgreSQL Schema (v1)
-- Document Repository: tenants, documents, versions, retention, legal hold,
-- access control, audit trail, folders, schemas, storage metadata
-- Run order: 01-schema.sql, 02-indexes.sql, 03-constraints.sql, 04-functions.sql
-- =============================================================================

-- ============================================================================
-- 01-schema.sql
-- ============================================================================

-- Tenants (isolation boundary)
CREATE TABLE IF NOT EXISTS tenants (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    description  TEXT,
    root_path    TEXT,
    storage_root TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    document_count BIGINT NOT NULL DEFAULT 0,
    active_count   BIGINT NOT NULL DEFAULT 0,
    deleted_count  BIGINT NOT NULL DEFAULT 0
);

-- Folders (hierarchical)
CREATE TABLE IF NOT EXISTS folders (
    id           TEXT PRIMARY KEY,
    tenant_id    TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    parent_id    TEXT REFERENCES folders(id) ON DELETE SET NULL,
    name         TEXT NOT NULL,
    path         TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Documents (core)
CREATE TABLE IF NOT EXISTS documents (
    id                TEXT PRIMARY KEY,
    tenant_id         TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    folder_id         TEXT REFERENCES folders(id) ON DELETE SET NULL,
    parent_id         TEXT REFERENCES documents(id) ON DELETE SET NULL,
    title             TEXT NOT NULL,
    doc_type          TEXT NOT NULL DEFAULT 'document',
    status            TEXT NOT NULL DEFAULT 'active',
    content           BYTEA,
    extracted_text    TEXT,
    ocr_status        TEXT NOT NULL DEFAULT 'pending',
    ocr_indexed       BOOLEAN NOT NULL DEFAULT FALSE,
    ocr_version       INTEGER NOT NULL DEFAULT 0,
    version           INTEGER NOT NULL DEFAULT 1,
    metadata          JSONB NOT NULL DEFAULT '{}',
    retention_policy  TEXT REFERENCES retention_policies(id) ON DELETE SET NULL,
    legal_hold        BOOLEAN NOT NULL DEFAULT FALSE,
    created_by        TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at        TIMESTAMPTZ
);

-- Document versions (immutable snapshots)
CREATE TABLE IF NOT EXISTS document_versions (
    id              TEXT PRIMARY KEY,
    document_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    version         INTEGER NOT NULL,
    content         BYTEA,
    extracted_text  TEXT,
    ocr_version     INTEGER,
    metadata        JSONB NOT NULL DEFAULT '{}',
    created_by      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (document_id, version)
);

-- Retention policies
CREATE TABLE IF NOT EXISTS retention_policies (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    description     TEXT,
    conditions      JSONB NOT NULL DEFAULT '{}',
    action          TEXT NOT NULL DEFAULT 'archive',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Legal holds
CREATE TABLE IF NOT EXISTS legal_holds (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    description     TEXT,
    status          TEXT NOT NULL DEFAULT 'active',
    custodian       TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    released_at     TIMESTAMPTZ
);

-- Legal hold -> document mapping
CREATE TABLE IF NOT EXISTS legal_hold_documents (
    hold_id         TEXT NOT NULL REFERENCES legal_holds(id) ON DELETE CASCADE,
    document_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    applied_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (hold_id, document_id)
);

-- Access control (RBAC)
CREATE TABLE IF NOT EXISTS access_control_entries (
    id              TEXT PRIMARY KEY,
    document_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    principal_type  TEXT NOT NULL, -- 'user' | 'role' | 'group'
    principal_id    TEXT NOT NULL,
    role            TEXT NOT NULL, -- 'reader' | 'writer' | 'admin'
    granted_by      TEXT,
    granted_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at      TIMESTAMPTZ
);

-- Audit trail (immutable append-only)
CREATE TABLE IF NOT EXISTS audit_log (
    id              BIGSERIAL PRIMARY KEY,
    tenant_id       TEXT REFERENCES tenants(id) ON DELETE SET NULL,
    document_id     TEXT REFERENCES documents(id) ON DELETE SET NULL,
    action          TEXT NOT NULL,
    details         JSONB NOT NULL DEFAULT '{}',
    user_id         TEXT,
    ip_address      INET,
    user_agent      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Metadata schemas
CREATE TABLE IF NOT EXISTS metadata_schemas (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    version         INTEGER NOT NULL DEFAULT 1,
    fields          JSONB NOT NULL DEFAULT '{}',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Document types
CREATE TABLE IF NOT EXISTS document_types (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    description     TEXT,
    schema_id       TEXT REFERENCES metadata_schemas(id) ON DELETE SET NULL,
    required_metadata TEXT[] NOT NULL DEFAULT '{}',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Storage backend metadata (for S3, network, etc.)
CREATE TABLE IF NOT EXISTS storage_objects (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    document_id     TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    version         INTEGER NOT NULL,
    backend_type    TEXT NOT NULL, -- 'local' | 's3' | 'network' | 'linux-mount' | 'enterprise'
    object_key      TEXT NOT NULL,
    etag            TEXT,
    size_bytes      BIGINT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- OCR job queue (for async processing)
CREATE TABLE IF NOT EXISTS ocr_jobs (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    document_id     TEXT REFERENCES documents(id) ON DELETE SET NULL,
    pipeline_id     TEXT,
    status          TEXT NOT NULL DEFAULT 'queued',
    payload         JSONB NOT NULL DEFAULT '{}',
    result          JSONB,
    error           TEXT,
    attempts        INTEGER NOT NULL DEFAULT 0,
    max_attempts    INTEGER NOT NULL DEFAULT 3,
    priority        TEXT NOT NULL DEFAULT 'normal',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at      TIMESTAMPTZ,
    finished_at     TIMESTAMPTZ
);

-- Webhook delivery history
CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id              TEXT PRIMARY KEY,
    endpoint_id     TEXT NOT NULL,
    event_type      TEXT NOT NULL,
    event_id        TEXT,
    payload         JSONB NOT NULL DEFAULT '{}',
    status          TEXT NOT NULL DEFAULT 'pending',
    attempts        INTEGER NOT NULL DEFAULT 0,
    max_attempts    INTEGER NOT NULL DEFAULT 3,
    last_attempt_at TIMESTAMPTZ,
    next_attempt_at TIMESTAMPTZ,
    delivered_at    TIMESTAMPTZ,
    response_status INTEGER,
    error           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Pipeline definitions
CREATE TABLE IF NOT EXISTS pipelines (
    id              TEXT PRIMARY KEY,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    description     TEXT,
    version         INTEGER NOT NULL DEFAULT 1,
    status          TEXT NOT NULL DEFAULT 'draft',
    definition      JSONB NOT NULL DEFAULT '{}',
    created_by      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Pipeline executions
CREATE TABLE IF NOT EXISTS pipeline_executions (
    id              TEXT PRIMARY KEY,
    pipeline_id     TEXT NOT NULL REFERENCES pipelines(id) ON DELETE CASCADE,
    pipeline_version INTEGER NOT NULL,
    tenant_id       TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    input           JSONB NOT NULL DEFAULT '{}',
    status          TEXT NOT NULL DEFAULT 'queued',
    context         JSONB NOT NULL DEFAULT '{}',
    step_results    JSONB NOT NULL DEFAULT '{}',
    current_step_id TEXT,
    error           JSONB,
    created_by      TEXT,
    idempotency_key TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at      TIMESTAMPTZ,
    finished_at     TIMESTAMPTZ
);

-- Default metadata schema
INSERT INTO metadata_schemas (id, name, version, fields) VALUES
('default', 'Default', 1, '{}')
ON CONFLICT (id) DO NOTHING;

-- Default document type
INSERT INTO document_types (id, name, schema_id, required_metadata) VALUES
('invoice', 'Invoice', 'default', ARRAY['title', 'docType'])
ON CONFLICT (id) DO NOTHING;
