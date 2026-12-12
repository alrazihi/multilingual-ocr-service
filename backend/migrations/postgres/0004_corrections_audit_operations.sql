-- =============================================================================
-- 0004_corrections_audit_operations.sql  (Phase 4C.1 Gate 2)
-- Corrections (immutable content + controlled lifecycle), audit log with a
-- true DB sequence, and the durable idempotency operations table.
-- Applied transactionally by the migration runner. No BEGIN/COMMIT here.
-- Rollback (destructive): 0004_corrections_audit_operations.down.sql
-- =============================================================================

CREATE TABLE corrections (
    tenant_id            TEXT NOT NULL,
    id                   TEXT NOT NULL,
    document_id          TEXT NOT NULL,
    original_ocr_version INT CHECK (original_ocr_version IS NULL OR original_ocr_version >= 0),
    type                 TEXT,
    target_id            TEXT,
    field_name           TEXT,
    -- Typed JSON values: route bodies may carry strings/numbers/objects;
    -- JSONB preserves the exact JSON value round-trip. SQL NULL = domain
    -- `undefined`; JSON 'null' = domain null. Adapter maps both ways.
    original_value       JSONB,
    corrected_value      JSONB,
    reason               TEXT,
    corrected_by         TEXT,
    created_at           TIMESTAMPTZ,
    status               TEXT NOT NULL DEFAULT 'active'
                         CHECK (status IN ('active', 'superseded', 'applied', 'rejected')),
    version              INT NOT NULL DEFAULT 1 CHECK (version >= 1),
    resolved             BOOLEAN NOT NULL DEFAULT FALSE,
    applied_to           TEXT,
    change               JSONB,
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, document_id) REFERENCES documents (tenant_id, id) ON DELETE RESTRICT,
    UNIQUE NULLS NOT DISTINCT (tenant_id, document_id, target_id, version)
);

CREATE INDEX corrections_document_type_idx ON corrections (tenant_id, document_id, type);
CREATE INDEX corrections_document_idx ON corrections (tenant_id, document_id);

-- Coherent correction model (execution order §6.3):
--  * content columns are immutable (trigger below + column grants in 0005);
--  * lifecycle columns (status, resolved, applied_to, reason) may change —
--    this is exactly what CorrectionStore.update/apply/reject mutate;
--  * DELETE is always rejected: correction history is append-only.
CREATE OR REPLACE FUNCTION corrections_immutable_func() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'corrections are append-only history and cannot be deleted'
            USING ERRCODE = '42501';
    END IF;
    IF OLD.original_value IS DISTINCT FROM NEW.original_value
       OR OLD.corrected_value IS DISTINCT FROM NEW.corrected_value
       OR OLD.type IS DISTINCT FROM NEW.type
       OR OLD.target_id IS DISTINCT FROM NEW.target_id
       OR OLD.field_name IS DISTINCT FROM NEW.field_name
       OR OLD.original_ocr_version IS DISTINCT FROM NEW.original_ocr_version
       OR OLD.document_id IS DISTINCT FROM NEW.document_id
       OR OLD.tenant_id IS DISTINCT FROM NEW.tenant_id
       OR OLD.version IS DISTINCT FROM NEW.version
       OR OLD.created_at IS DISTINCT FROM NEW.created_at
       OR OLD.corrected_by IS DISTINCT FROM NEW.corrected_by
       OR OLD.id IS DISTINCT FROM NEW.id THEN
        RAISE EXCEPTION 'immutable correction column modified' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER corrections_immutable
    BEFORE UPDATE OR DELETE ON corrections
    FOR EACH ROW EXECUTE FUNCTION corrections_immutable_func();

-- Audit ordering: a real sequence. `seq` is allocation order, explicitly NOT
-- guaranteed commit order (concurrent transactions may commit out of seq
-- order). No MAX(seq)+1 anywhere.
CREATE SEQUENCE audit_log_seq START 1;

CREATE TABLE audit_log (
    tenant_id     TEXT NOT NULL,
    id            TEXT NOT NULL,
    seq           BIGINT NOT NULL DEFAULT nextval('audit_log_seq'),
    document_id   TEXT,
    task_id       TEXT,
    correction_id TEXT,
    user_id       TEXT,
    -- Free-form domain vocabulary (e.g. 'document.created', 'review.approved'
    -- and per-document addAuditEntry actions). Deliberately no CHECK enum:
    -- constraining it would break existing domain behavior. Enum enforcement
    -- applies to status/state/type columns on their owning tables.
    action        TEXT,
    "timestamp"   TIMESTAMPTZ NOT NULL,
    details       JSONB NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, document_id) REFERENCES documents (tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, task_id) REFERENCES review_tasks (tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, correction_id) REFERENCES corrections (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX audit_log_tenant_seq_idx ON audit_log (tenant_id, seq);
CREATE INDEX audit_log_document_seq_idx ON audit_log (tenant_id, document_id, seq);
CREATE INDEX audit_log_tenant_ts_idx ON audit_log (tenant_id, "timestamp");

-- Durable idempotency: one row per (tenant, client operation key), written in
-- the SAME transaction as the mutation it acknowledges. Presence of the row
-- after an ambiguous COMMIT outcome proves the mutation committed.
CREATE TABLE operations (
    tenant_id          TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
    operation_key      TEXT NOT NULL,
    actor_id           TEXT NOT NULL,
    request_fingerprint TEXT NOT NULL,
    status             TEXT NOT NULL DEFAULT 'committed' CHECK (status IN ('committed')),
    response_status    INT NOT NULL CHECK (response_status >= 100 AND response_status <= 599),
    response_body      TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, operation_key)
);

-- Late FK: review_records created in 0003 may reference corrections.
ALTER TABLE review_records
    ADD FOREIGN KEY (tenant_id, correction_id) REFERENCES corrections (tenant_id, id) ON DELETE RESTRICT;
