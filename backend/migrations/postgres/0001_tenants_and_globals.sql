-- =============================================================================
-- 0001_tenants_and_globals.sql  (Phase 4C.1 Gate 2)
-- Tenants registry, folders, retention policies, legal holds + memberships.
-- Applied transactionally by src/modules/persistence/postgres/migrate.js.
-- Do NOT add BEGIN/COMMIT here — the runner owns the transaction.
-- Rollback: 0001_tenants_and_globals.down.sql (DESTRUCTIVE, gated).
-- =============================================================================

CREATE TABLE tenants (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL DEFAULT '',
    description    TEXT,
    root_path      TEXT,
    document_count INT  NOT NULL DEFAULT 0 CHECK (document_count >= 0),
    active_count   INT  NOT NULL DEFAULT 0 CHECK (active_count >= 0),
    created_at     TIMESTAMPTZ NOT NULL,
    updated_at     TIMESTAMPTZ NOT NULL
);

-- Folders: domain existence only (folders map is unused by current routes).
-- PK is composite (tenant_id, id) so every child FK below is tenant-aware.
CREATE TABLE folders (
    tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    id             TEXT NOT NULL,
    parent_id      TEXT,
    name           TEXT NOT NULL DEFAULT '',
    description    TEXT,
    document_count INT NOT NULL DEFAULT 0 CHECK (document_count >= 0),
    children       JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at     TIMESTAMPTZ,
    updated_at     TIMESTAMPTZ,
    PRIMARY KEY (tenant_id, id),
    -- ON DELETE RESTRICT (not SET NULL): a composite FK SET NULL would try to
    -- null tenant_id, which is NOT NULL. Folders are never deleted by the
    -- domain, so RESTRICT is the safe, honest policy.
    FOREIGN KEY (tenant_id, parent_id) REFERENCES folders (tenant_id, id) ON DELETE RESTRICT
);

CREATE TABLE retention_policies (
    tenant_id  TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    id         TEXT NOT NULL,
    name       TEXT NOT NULL DEFAULT '',
    conditions JSONB NOT NULL DEFAULT '{}'::jsonb,
    action     TEXT NOT NULL DEFAULT 'archive' CHECK (action IN ('delete', 'archive')),
    enabled    BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ,
    PRIMARY KEY (tenant_id, id)
);

CREATE TABLE legal_holds (
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    id          TEXT NOT NULL,
    name        TEXT NOT NULL DEFAULT '',
    reason      TEXT,
    applied_at  TIMESTAMPTZ,
    applied_by  TEXT,
    released_at TIMESTAMPTZ,
    released_by TEXT,
    PRIMARY KEY (tenant_id, id)
);

-- NOTE: legal_hold_documents is created in 0002_documents.sql, after the
-- documents table it references with a composite FK.
