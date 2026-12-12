# Phase 4C PostgreSQL DDL and Tenant-Isolation Model

This document extracts and summarizes the proposed PostgreSQL schema and tenant-isolation model from `PHASE4C_ARCHITECTURE.md`. The definitive DDL is in the architecture document (§4.1, §5.1, §5.3).

---

## DDL Execution Order

The schema is created in FK-topological order to ensure all referenced tables exist before dependent tables are created:

1. **Enums** — `tenant_status`, `document_status`, `ocr_status`, `review_task_state`, `review_assignment_type`, `correction_status`, `audit_action`
2. **Tables:**
   - `tenants`
   - `documents`
   - `document_versions`
   - `folders`
   - `retention_policies`
   - `legal_holds`
   - `legal_hold_documents`
   - `review_tasks`
   - `review_assignments`
   - `review_records`
   - `corrections`
   - `audit_log` + sequence `audit_log_seq`
3. **Triggers:** `document_versions_immutable`, `corrections_immutable`
4. **Indexes**
5. **Grants:** Role-based permissions for `ocr_app`, `ocr_mig`

---

## Table Summary

| Table | Tenant-Scoped? | PK | Key Constraints |
|-------|---------------|-----|-----------------|
| `tenants` | N/A (is the tenant) | `id` | `tenant_key UNIQUE` |
| `documents` | Yes — `tenant_id FK→tenants` | `id` | `tenant_id` RESTRICT |
| `document_versions` | Yes — `tenant_id FK→tenants` | `(document_id, version)` | `UNIQUE(document_id, version)`; `is_immutable` trigger |
| `folders` | Yes — `tenant_id FK→tenants` | `id` | Self-ref `parent_id` |
| `retention_policies` | Yes — `owner_tenant_id FK→tenants` | `id` | Policy ownership enforced |
| `legal_holds` | Yes — `owner_tenant_id FK→tenants` | `id` | Ownership explicit |
| `legal_hold_documents` | Yes — `tenant_id FK→tenants` | `(legal_hold_id, document_id)` | FKs to both parents |
| `review_tasks` | Yes — `tenant_id FK→tenants` | `id` | `(tenant_id, document_id)` → documents |
| `review_assignments` | Yes — `tenant_id FK→tenants` | `id BIGSERIAL` | `(task_id, assignee, type)` UNIQUE |
| `review_records` | Yes — `tenant_id FK→tenants` | `id BIGSERIAL` | FK to task/document |
| `corrections` | Yes — `tenant_id FK→tenants` | `id` | `UNIQUE(document_id, target_id, version)`; immutability trigger |
| `audit_log` | Yes — `tenant_id FK→tenants` | `id` | `seq BIGINT DEFAULT nextval('audit_log_seq')`; append-only |

---

## Composite Tenant-Aware Foreign Keys

Every child-parent relationship uses composite FKs to guarantee same-tenant references:

### Documents
```sql
-- documents: tenant FK (simple)
tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT

-- documents: retention policy FK (composite via tenant check)
retention_policy TEXT REFERENCES retention_policies(id)
-- (tenant consistency enforced by RLS + adapter WHERE tenant_id = $1)
```

### Document Versions
```sql
FOREIGN KEY (tenant_id, document_id) REFERENCES documents(tenant_id, id) ON DELETE CASCADE
```

### Legal Hold Documents
```sql
FOREIGN KEY (tenant_id, legal_hold_id) REFERENCES legal_holds(tenant_id, id) ON DELETE CASCADE,
FOREIGN KEY (tenant_id, document_id) REFERENCES documents(tenant_id, id) ON DELETE CASCADE
```
**Note:** The previous invalid `CHECK (tenant_id = (SELECT ...))` subquery is **removed**. Composite FKs provide the same guarantee without cross-table subqueries.

### Review Tasks
```sql
FOREIGN KEY (tenant_id, document_id) REFERENCES documents(tenant_id, id) ON DELETE CASCADE
```

### Review Assignments & Records
```sql
FOREIGN KEY (tenant_id, task_id) REFERENCES review_tasks(tenant_id, id) ON DELETE CASCADE,
FOREIGN KEY (tenant_id, document_id) REFERENCES documents(tenant_id, id) ON DELETE CASCADE
```

### Corrections
```sql
FOREIGN KEY (tenant_id, document_id) REFERENCES documents(tenant_id, id) ON DELETE CASCADE
```

### Audit Log
```sql
FOREIGN KEY (tenant_id, document_id) REFERENCES documents(tenant_id, id) ON DELETE SET NULL,
FOREIGN KEY (tenant_id, task_id) REFERENCES review_tasks(tenant_id, id) ON DELETE SET NULL
```

---

## Deletion Policies

| Relationship | Policy | Rationale |
|--------------|--------|-----------|
| `tenants → documents` | `RESTRICT` | Cannot delete tenant with documents |
| `tenants → legal_holds`, `retention_policies` | `RESTRICT` | Cannot delete tenant with policies/holds |
| `documents → document_versions` | `CASCADE` | Versions lose meaning when document deleted |
| `documents → review_tasks` | `CASCADE` | Tasks tied to document lifecycle |
| `documents → corrections` | `CASCADE` | Corrections tied to document |
| `review_tasks → review_assignments`, `review_records` | `CASCADE` | Assignments/records tied to task lifecycle |
| `legal_holds → legal_hold_documents` | `CASCADE` | Membership rows die with hold |
| `documents → legal_hold_documents` | `CASCADE` | Membership rows die with document |
| `folders → documents.folder_id`, `documents.parent_id` | `SET NULL` | Document survives folder deletion |
| `documents → audit_log.document_id` | `SET NULL` | Audit history preserved even if document deleted |
| `review_tasks → audit_log.task_id` | `SET NULL` | Audit history preserved |

---

## Tenant Isolation Model

### RLS Policies

Every tenant-scoped table has:
```sql
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON documents
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
```

**Key properties:**
- `FORCE ROW LEVEL SECURITY` ensures even table owner is subject to policies.
- `current_setting('app.tenant_id', true)` returns `NULL` if unset → policy denies all rows (fails closed).
- The `WITH CHECK` clause prevents inserting a row for a different tenant than the active context.

### Role Matrix

| Role | BYPASSRLS | Permissions | Usage |
|------|-----------|-------------|-------|
| `ocr_app` | **NO** | `SELECT`, `INSERT` on tenant-scoped tables; `UPDATE` on mutable columns only; cannot read other tenants | All request handling, `loadAll`/`saveAll` |
| `ocr_mig` | **YES** (only via separate process) | Full DDL/DML; `SET ROLE ocr_mig` only in migration/backup scripts | One-time schema migration, data import, `pg_basebackup`, `pg_dump` |
| `ocr_super` | **YES** (explicit `SET ROLE`) | `GRANT`, `REVOKE`, `ALTER` | Org-level administration; not in normal request path |

### Tenant Context

- Set **transaction-scoped** inside each flush: `SELECT set_config('app.tenant_id', tenantId, true)`
- Never `SET` at session scope on pooled connections (would leak across requests)
- Resolved from authenticated principal (`req.tenantId`) at request start
- New connections start with no tenant context → RLS denies all → fail closed

### Grant Examples

**`audit_log` (append-only):**
```sql
GRANT SELECT (id, tenant_id, document_id, task_id, user_id, action, timestamp, details, correction_id, seq)
  ON audit_log TO ocr_app;
GRANT INSERT (id, tenant_id, document_id, task_id, user_id, action, details, correction_id, seq)
  ON audit_log TO ocr_app;
-- No UPDATE/DELETE grant for ocr_app
```

**`corrections` (immutable fields):**
```sql
GRANT SELECT ... ON corrections TO ocr_app;
GRANT INSERT ... ON corrections TO ocr_app;
GRANT UPDATE (status, resolved, applied_to, reason) ON corrections TO ocr_app;
-- original_value, corrected_value, etc. have NO UPDATE grant
```

---

## Audit Ordering

- `seq BIGINT NOT NULL DEFAULT nextval('audit_log_seq')` — sequence allocation order
- **Honest guarantee:** Sequence ensures monotonic allocation order but does **NOT** guarantee transaction commit order (concurrent transactions may interleave).
- **Within-flush ordering:** Adapter reserves contiguous seq block via `setval` for the N audit entries in a single `saveAll` flush, then inserts with explicit seq values. Within-flush chronological ordering preserved.
- **Cross-flush ordering:** Follows sequence allocation order — the correct semantics for append-only history.

---

## Correction-History Immutability

Two-level enforcement (see `REVIEW_PACKAGE_BLOCKER_RESPONSE.md` Blocker 3 for full detail):
1. **Column-level grants:** `ocr_app` cannot UPDATE immutable columns
2. **Trigger:** `corrections_immutable` raises `SQLSTATE '42501'` if any immutable column differs between `OLD` and `NEW`

**Lifecycle:** `active` → `superseded` (allowed via `status` UPDATE); new version = new row.

---

## Document-Version Integrity

- `is_immutable BOOLEAN NOT NULL DEFAULT true`
- `BEFORE UPDATE OR DELETE` trigger: `document_versions_immutable` raises if `OLD.is_immutable`
- `UNIQUE(document_id, version)` prevents version number collisions
- `content` and `ocr_text` are `TEXT`, stored verbatim via parameterized queries

---

## Indexes

| Table | Indexes |
|-------|---------|
| `documents` | `(tenant_id, status)`, `(tenant_id, folder_id)`, `(tenant_id, doc_type)`; GIN on `tags`, `metadata` |
| `document_versions` | PK `(document_id, version)` |
| `review_tasks` | `(tenant_id, state)`, `(document_id)`, `(assigned_to)` |
| `corrections` | `(document_id, target_id, version)`, `(document_id, type)` |
| `audit_log` | `(tenant_id, seq)`, `(document_id, seq)`, `(action)`, `(tenant_id, timestamp)` |
| `legal_hold_documents` | PK `(legal_hold_id, document_id)`; `(document_id)` |
| `tenants` | `tenant_key` UNIQUE |
| `folders` | `(tenant_id)` |

---

*This summary extracts the essential DDL and isolation model. The definitive, executable DDL is in `PHASE4C_ARCHITECTURE.md` §4.1 and §5.*
