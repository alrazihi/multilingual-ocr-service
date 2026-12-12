-- =============================================================================
-- 0003_workflow.sql  (Phase 4C.1 Gate 2)
-- Review tasks, assignments, records. Tenant is derived from the linked
-- document by the adapter (ReviewTask has no tenantId in the domain).
-- Applied transactionally by the migration runner. No BEGIN/COMMIT here.
-- Rollback (destructive): 0003_workflow.down.sql
-- =============================================================================

CREATE TABLE review_tasks (
    tenant_id    TEXT NOT NULL,
    id           TEXT NOT NULL,
    document_id  TEXT NOT NULL,
    reviewer     TEXT,
    assigned_to  TEXT,
    state        TEXT NOT NULL DEFAULT 'pending'
                 CHECK (state IN ('pending', 'in_progress', 'approved', 'rejected', 'completed')),
    created_at   TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    approvals    TEXT[] NOT NULL DEFAULT '{}',
    rejections   JSONB NOT NULL DEFAULT '[]'::jsonb,
    review_notes JSONB NOT NULL DEFAULT '[]'::jsonb,
    row_version  BIGINT NOT NULL DEFAULT 0 CHECK (row_version >= 0),
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, document_id) REFERENCES documents (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX review_tasks_tenant_state_idx ON review_tasks (tenant_id, state);
CREATE INDEX review_tasks_document_idx ON review_tasks (tenant_id, document_id);
CREATE INDEX review_tasks_assigned_idx ON review_tasks (tenant_id, assigned_to);

-- Append-only history sub-rows. `id` is a DB identity (allocation order =
-- insertion order); the adapter rewrites a task's sub-rows inside the slice
-- transaction (DELETE+INSERT of identical content), so no domain id exists.
CREATE TABLE review_assignments (
    tenant_id       TEXT NOT NULL,
    id              BIGINT GENERATED ALWAYS AS IDENTITY,
    task_id         TEXT NOT NULL,
    document_id     TEXT,
    assignee        TEXT,
    assigned_at     TIMESTAMPTZ,
    assignment_type TEXT CHECK (assignment_type IS NULL OR assignment_type IN ('assign', 'reassign', 'auto')),
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, task_id) REFERENCES review_tasks (tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, document_id) REFERENCES documents (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX review_assignments_task_idx ON review_assignments (tenant_id, task_id);

CREATE TABLE review_records (
    tenant_id     TEXT NOT NULL,
    id            BIGINT GENERATED ALWAYS AS IDENTITY,
    task_id       TEXT NOT NULL,
    document_id   TEXT,
    reviewer      TEXT,
    action        TEXT,
    "timestamp"   TIMESTAMPTZ,
    details       JSONB NOT NULL DEFAULT '{}'::jsonb,
    correction_id TEXT,
    PRIMARY KEY (tenant_id, id),
    FOREIGN KEY (tenant_id, task_id) REFERENCES review_tasks (tenant_id, id) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, document_id) REFERENCES documents (tenant_id, id) ON DELETE RESTRICT
);

CREATE INDEX review_records_task_idx ON review_records (tenant_id, task_id);
