/**
 * PostgreSQL persistence manager (Phase 4C.1 Gates 4+5).
 *
 * Implements the existing persistence-manager contract (open/close/loadAll/
 * saveAll) against PostgreSQL WITHOUT changing domain interfaces:
 * DocumentRepository / WorkflowEngine / CorrectionStore / AuditTrail keep
 * their exact public behavior; this adapter only reads/writes their state.
 *
 * Request-path persistence is tenant-scoped and single-transaction:
 * `persistTenantSlice({ tenantId, diff, after, operation })` writes the
 * changed entities of ONE tenant plus the durable operations row atomically
 * (see durable-boundary.js). `saveAll` (startup/shutdown/classic contract)
 * persists every dirty tenant sequentially and reports per-tenant results —
 * it never claims cross-tenant atomicity.
 */
const { loadPostgresConfig } = require("./config");
const { createPostgresPool } = require("./pool");
const { PgPersistenceError, classifyPgError } = require("./errors");
const { serializeSingletons, restorePlainState, diffStates, emptyPlainState } = require("./serialize");

class OperationReplayError extends Error {
  constructor(responseStatus, responseBody) {
    super("Idempotent operation replay");
    this.name = "OperationReplayError";
    this.isOperationReplay = true;
    this.responseStatus = responseStatus;
    this.responseBody = responseBody;
  }
}

function conflict(message) {
  return new PgPersistenceError("conflict", message);
}

function toIsoOrNull(v) {
  if (v === null || v === undefined) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function jsonParam(v) {
  // Always JSON-encode: a raw string param cast to ::jsonb would be parsed
  // as a JSON number/bool when it happens to look like one ("125.00" -> 125).
  if (v === undefined) return null;
  return JSON.stringify(v);
}

function topoSort(items, parentOf) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const done = new Set();
  const out = [];
  let progress = true;
  while (out.length < items.length && progress) {
    progress = false;
    for (const item of items) {
      if (done.has(item.id)) continue;
      const parent = parentOf(item);
      if (!parent || !byId.has(parent) || done.has(parent)) {
        done.add(item.id);
        out.push(item);
        progress = true;
      }
    }
  }
  // Cycle or missing-parent residue: append in original order; the FK will
  // fail the transaction safely if the graph is truly invalid.
  for (const item of items) if (!done.has(item.id)) out.push(item);
  return out;
}

class PostgresPersistenceManager {
  constructor(opts = {}) {
    this.config = opts.config || loadPostgresConfig(opts.env);
    this.requirePersistence = opts.requirePersistence === true || process.env.PERSISTENCE_REQUIRED === "true";
    this.pool = opts.pool || createPostgresPool(this.config);
    this.enabled = true;
    this._singletons = null;
    this._baseline = null; // last persisted plain state (classic saveAll)
    this._versions = new Map(); // "d|<tenant>|<id>" / "t|<tenant>|<id>" -> row_version
  }

  async open() {
    const ok = await this.pool.healthCheck();
    if (!ok) {
      const err = new PgPersistenceError("unavailable", "PostgreSQL health check failed at open()");
      if (this.requirePersistence) throw err;
      throw err;
    }
    // Fail fast on unmigrated schema (no silent empty-start).
    try {
      await this.pool.query("SELECT version FROM schema_migrations LIMIT 1");
      const who = await this.pool.query("SELECT current_user AS u");
      const user = who.rows[0].u;
      if (user === "ocr_migrator" && process.env.NODE_ENV === "production") {
        throw new PgPersistenceError(
          "insufficient_privilege",
          "Serving process must not connect as ocr_migrator in production (credential segregation)"
        );
      }
    } catch (err) {
      if (err && err.code === "42P01") {
        throw new PgPersistenceError(
          "undefined_table",
          "PostgreSQL schema is not migrated (schema_migrations missing). Run scripts/postgres-migrate.js first."
        );
      }
      throw err;
    }
    return this;
  }

  async close() {
    await this.pool.close();
  }

  async healthCheck() {
    return this.pool.healthCheck();
  }

  _versionKey(kind, tenantId, id) {
    return `${kind}|${tenantId}|${id}`;
  }

  async _listTenantIds() {
    const client = await this.pool.connect();
    try {
      const { rows } = await client.query("SELECT list_tenant_ids() AS id");
      return rows.map((r) => r.id);
    } catch (err) {
      throw classifyPgError(err, "query");
    } finally {
      client.release();
    }
  }

  /** Load every tenant (startup hydration as ocr_app, per-tenant RLS txns). */
  async loadAll(singletons) {
    this._singletons = singletons;
    const combined = emptyPlainState();
    const holdById = new Map();
    const policyById = new Map();
    this._versions.clear();

    const tenantIds = await this._listTenantIds();
    for (const tenantId of tenantIds) {
      const slice = await this._loadTenantSlice(tenantId);
      combined.tenants.push(...slice.tenants);
      combined.documents.push(...slice.documents);
      combined.versions.push(...slice.versions);
      combined.folders.push(...slice.folders);
      for (const p of slice.policies) if (!policyById.has(p.id)) { policyById.set(p.id, p); combined.policies.push(p); }
      for (const h of slice.holds) {
        if (!holdById.has(h.id)) { holdById.set(h.id, h); combined.holds.push(h); }
        else {
          const existing = holdById.get(h.id);
          existing.documentIds = [...new Set([...(existing.documentIds || []), ...(h.documentIds || [])])];
        }
      }
      combined.tasks.push(...slice.tasks);
      Object.assign(combined.assignments, slice.assignments);
      Object.assign(combined.records, slice.records);
      combined.corrections.push(...slice.corrections);
      combined.auditEntries.push(...slice.auditEntries);
      for (const d of slice.documents) this._versions.set(this._versionKey("d", tenantId, d.id), d._rowVersion);
      for (const t of slice.tasks) this._versions.set(this._versionKey("t", tenantId, t.id), t._rowVersion);
    }
    // Strip adapter-internal fields before restore.
    for (const d of combined.documents) delete d._rowVersion;
    for (const t of combined.tasks) delete t._rowVersion;

    restorePlainState(combined, singletons);
    this._baseline = serializeSingletons(singletons);
    return this;
  }

  async _loadTenantSlice(tenantId) {
    let slice;
    await this.pool.withTransaction(async (client) => {
      const q = (text, params) => client.query(text, params);
      const tenants = (await q("SELECT id, name, description, root_path, document_count, active_count, created_at, updated_at FROM tenants WHERE id = $1", [tenantId])).rows;
      const docs = (await q("SELECT * FROM documents WHERE tenant_id = $1 ORDER BY id", [tenantId])).rows;
      const versions = (await q("SELECT * FROM document_versions WHERE tenant_id = $1 ORDER BY document_id, version", [tenantId])).rows;
      const folders = (await q("SELECT * FROM folders WHERE tenant_id = $1 ORDER BY id", [tenantId])).rows;
      const policies = (await q("SELECT * FROM retention_policies WHERE tenant_id = $1 ORDER BY id", [tenantId])).rows;
      const holds = (await q("SELECT * FROM legal_holds WHERE tenant_id = $1 ORDER BY id", [tenantId])).rows;
      const memberships = (await q("SELECT legal_hold_id, document_id FROM legal_hold_documents WHERE tenant_id = $1", [tenantId])).rows;
      const tasks = (await q("SELECT * FROM review_tasks WHERE tenant_id = $1 ORDER BY id", [tenantId])).rows;
      const assignments = (await q("SELECT * FROM review_assignments WHERE tenant_id = $1 ORDER BY id", [tenantId])).rows;
      const records = (await q("SELECT * FROM review_records WHERE tenant_id = $1 ORDER BY id", [tenantId])).rows;
      const corrections = (await q("SELECT * FROM corrections WHERE tenant_id = $1 ORDER BY document_id, version, id", [tenantId])).rows;
      const audit = (await q("SELECT * FROM audit_log WHERE tenant_id = $1 ORDER BY seq", [tenantId])).rows;

      const membershipByHold = new Map();
      for (const m of memberships) {
        if (!membershipByHold.has(m.legal_hold_id)) membershipByHold.set(m.legal_hold_id, []);
        membershipByHold.get(m.legal_hold_id).push(m.document_id);
      }
      const assignmentsByTask = {};
      for (const a of assignments) {
        (assignmentsByTask[a.task_id] = assignmentsByTask[a.task_id] || []).push({
          taskId: a.task_id, documentId: a.document_id, assignee: a.assignee,
          assignedAt: toIsoOrNull(a.assigned_at), assignmentType: a.assignment_type,
        });
      }
      const recordsByTask = {};
      for (const r of records) {
        (recordsByTask[r.task_id] = recordsByTask[r.task_id] || []).push({
          taskId: r.task_id, documentId: r.document_id, reviewer: r.reviewer, action: r.action,
          timestamp: toIsoOrNull(r.timestamp), details: r.details || {}, correctionId: r.correction_id,
        });
      }
      const embeddedAuditByDoc = new Map();
      const auditEntries = [];
      for (const e of audit) {
        const details = e.details || {};
        if (details && typeof details === "object" && details.__domainEntry) {
          if (!embeddedAuditByDoc.has(e.document_id)) embeddedAuditByDoc.set(e.document_id, []);
          embeddedAuditByDoc.get(e.document_id).push(details.__domainEntry);
        } else {
          auditEntries.push({
            id: e.id, timestamp: toIsoOrNull(e.timestamp), documentId: e.document_id,
            taskId: e.task_id, userId: e.user_id, action: e.action,
            details: details || {}, correctionId: e.correction_id,
          });
        }
      }

      slice = {
        tenants: tenants.map((t) => ({
          id: t.id, name: t.name, description: t.description, rootPath: t.root_path,
          documentCount: t.document_count, activeCount: t.active_count,
          createdAt: toIsoOrNull(t.created_at), updatedAt: toIsoOrNull(t.updated_at),
        })),
        documents: docs.map((d) => ({
          _rowVersion: Number(d.row_version),
          id: d.id, tenantId: d.tenant_id, docType: d.doc_type, title: d.title, path: d.path,
          parentId: d.parent_id, folderId: d.folder_id, status: d.status, ocrStatus: d.ocr_status,
          content: d.content, extractedText: d.extracted_text, ocrIndexed: d.ocr_indexed,
          ocrVersion: d.ocr_version, metadata: d.metadata || {}, tags: d.tags || [],
          legalHold: d.legal_hold, retentionPolicy: d.retention_policy, version: d.version,
          createdAt: toIsoOrNull(d.created_at), updatedAt: toIsoOrNull(d.updated_at),
          createdBy: d.created_by, accessControl: d.access_control || { readers: [], writers: [] },
          versions: [], auditTrail: embeddedAuditByDoc.get(d.id) || [],
        })),
        versions: versions.map((v) => ({
          documentId: v.document_id, version: v.version, snapshotAt: toIsoOrNull(v.snapshot_at),
          content: v.content, ocrText: v.ocr_text, ocrVersion: v.ocr_version,
          metadata: v.metadata || {}, createdAt: toIsoOrNull(v.created_at),
          createdBy: v.created_by, isImmutable: v.is_immutable,
        })),
        folders: folders.map((f) => ({
          id: f.id, tenantId: f.tenant_id, parentId: f.parent_id, name: f.name,
          description: f.description, documentCount: f.document_count, children: f.children || [],
          createdAt: toIsoOrNull(f.created_at), updatedAt: toIsoOrNull(f.updated_at),
        })),
        policies: policies.map((p) => ({
          id: p.id, name: p.name, conditions: p.conditions || {}, action: p.action,
          enabled: p.enabled, createdAt: toIsoOrNull(p.created_at),
        })),
        holds: holds.map((h) => ({
          id: h.id, name: h.name, reason: h.reason,
          documentIds: membershipByHold.get(h.id) || [],
          appliedAt: toIsoOrNull(h.applied_at), appliedBy: h.applied_by,
          releasedAt: toIsoOrNull(h.released_at), releasedBy: h.released_by,
        })),
        tasks: tasks.map((t) => ({
          _rowVersion: Number(t.row_version),
          id: t.id, documentId: t.document_id, reviewer: t.reviewer, assignedTo: t.assigned_to,
          state: t.state, createdAt: toIsoOrNull(t.created_at), completedAt: toIsoOrNull(t.completed_at),
          approvals: t.approvals || [], rejections: t.rejections || [], reviewNotes: t.review_notes || [],
        })),
        assignments: assignmentsByTask,
        records: recordsByTask,
        corrections: corrections.map((c) => ({
          id: c.id, documentId: c.document_id, originalOcrVersion: c.original_ocr_version,
          type: c.type, targetId: c.target_id, fieldName: c.field_name,
          originalValue: c.original_value === null ? undefined : c.original_value,
          correctedValue: c.corrected_value === null ? undefined : c.corrected_value,
          reason: c.reason, correctedBy: c.corrected_by, createdAt: toIsoOrNull(c.created_at),
          status: c.status, version: c.version, resolved: c.resolved,
          appliedTo: c.applied_to, change: c.change === null ? undefined : c.change,
        })),
        auditEntries,
      };
    }, {
      setup: async (client) => {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        await client.query(`SET LOCAL statement_timeout = ${this.config.queryTimeoutMs}`);
      },
    });
    return slice;
  }

  /** Classic-contract saveAll: persist every dirty tenant sequentially. */
  async saveAll(singletons) {
    const current = serializeSingletons(singletons);
    const before = this._baseline || emptyPlainState();
    const diff = diffStates(before, current);
    if (diff.orphans.length > 0) {
      throw conflict(`saveAll cannot persist orphaned entities tenant-safely: ${diff.orphans.join(", ")}`);
    }
    const results = { committed: [], failed: [] };
    for (const tenantId of diff.tenants) {
      try {
        await this.persistTenantSlice({ tenantId, diff, before, after: current, operation: null });
        results.committed.push(tenantId);
      } catch (err) {
        results.failed.push({ tenantId, kind: err.kind || "unknown", message: err.message });
      }
    }
    if (results.failed.length === 0) {
      this._baseline = current;
    } else {
      const err = new PgPersistenceError(
        "conflict",
        `saveAll partial failure: committed=[${results.committed.join(",")}] failed=[${results.failed.map((f) => f.tenantId).join(",")}]`
      );
      err.results = results;
      throw err;
    }
    return results;
  }

  // Individual save* methods are intentionally unsupported on the PG adapter:
  // partial-domain writes would bypass the single-tenant transaction and the
  // durability boundary. No existing caller uses them against this manager.
  _unsupported(name) {
    throw new PgPersistenceError(
      "invalid_parameter",
      `${name} is not supported by PostgresPersistenceManager; use saveAll() or persistTenantSlice()`
    );
  }
  async saveRepository() { this._unsupported("saveRepository"); }
  async saveWorkflow() { this._unsupported("saveWorkflow"); }
  async saveCorrections() { this._unsupported("saveCorrections"); }
  async saveAudit() { this._unsupported("saveAudit"); }
  async loadRepository() { this._unsupported("loadRepository"); }
  async loadWorkflow() { this._unsupported("loadWorkflow"); }
  async loadCorrections() { this._unsupported("loadCorrections"); }
  async loadAudit() { this._unsupported("loadAudit"); }

  async _checkOptimistic(client, kind, tenantId, id) {
    const table = kind === "d" ? "documents" : "review_tasks";
    const key = this._versionKey(kind, tenantId, id);
    const base = this._versions.get(key);
    const { rows } = await client.query(
      `SELECT row_version FROM ${table} WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [tenantId, id]
    );
    if (rows.length === 0) {
      if (base !== undefined) throw conflict(`${table} ${id} disappeared concurrently (tenant ${tenantId})`);
      return { exists: false, nextVersion: 0 };
    }
    if (base === undefined) {
      throw conflict(`${table} ${id} exists in database but has no registered base version (concurrent creation or missing loadAll)`);
    }
    if (Number(rows[0].row_version) !== base) {
      throw conflict(`${table} ${id} was modified concurrently (base row_version=${base}, db=${rows[0].row_version})`);
    }
    return { exists: true, nextVersion: base + 1 };
  }

  /**
   * Persist one tenant's dirty slice + optional idempotency operation in a
   * single transaction. Throws OperationReplayError when the operation was
   * already committed with identical fingerprint+actor.
   */
  async persistTenantSlice({ tenantId, diff, before, after, operation }) {
    const slice = diff.perTenant.get(tenantId);
    if (!slice) throw conflict(`No changes attributed to tenant ${tenantId}`);
    if (slice.removedDocumentIds.length > 0) throw conflict(`Hard document deletion is not supported by the PostgreSQL adapter: ${slice.removedDocumentIds.join(",")}`);
    if (slice.removedTaskIds.length > 0) throw conflict(`Hard task deletion is not supported by the PostgreSQL adapter: ${slice.removedTaskIds.join(",")}`);
    if (slice.removedCorrectionIds.length > 0) throw conflict(`Correction removal is not supported (append-only history): ${slice.removedCorrectionIds.join(",")}`);
    if (slice.changedAuditEntryIds.length > 0) throw conflict(`Audit entries were mutated in memory (append-only): ${slice.changedAuditEntryIds.join(",")}`);

    const afterDocs = new Map((after.documents || []).map((d) => [d.id, d]));
    const beforeDocs = new Map((before.documents || []).map((d) => [d.id, d]));
    const appliedVersions = []; // [kind, tenantId, id, rowVersion]

    await this.pool.withCommitClassification(async (client) => {
      // --- idempotency pre-check (same transaction) ---
      if (operation) {
        const { rows } = await client.query(
          "SELECT actor_id, request_fingerprint, response_status, response_body FROM operations WHERE tenant_id = $1 AND operation_key = $2",
          [tenantId, operation.key]
        );
        if (rows.length > 0) {
          const existing = rows[0];
          if (existing.request_fingerprint === operation.fingerprint && existing.actor_id === operation.actorId) {
            throw new OperationReplayError(existing.response_status, existing.response_body);
          }
          throw conflict("Idempotency-Key reused with a different request or actor");
        }
      }

      // --- tenant row ---
      for (const t of slice.changedTenants) {
        await client.query(
          `INSERT INTO tenants (id, name, description, root_path, document_count, active_count, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, description=EXCLUDED.description,
             root_path=EXCLUDED.root_path, document_count=EXCLUDED.document_count,
             active_count=EXCLUDED.active_count, updated_at=EXCLUDED.updated_at`,
          [t.id, t.name || "", t.description ?? null, t.rootPath ?? null, t.documentCount || 0, t.activeCount || 0,
           toIsoOrNull(t.createdAt) || new Date(0).toISOString(), toIsoOrNull(t.updatedAt) || new Date(0).toISOString()]
        );
      }

      // --- folders (topological) ---
      for (const f of topoSort(slice.changedFolders, (x) => x.parentId)) {
        await client.query(
          `INSERT INTO folders (tenant_id, id, parent_id, name, description, document_count, children, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
           ON CONFLICT (tenant_id, id) DO UPDATE SET parent_id=EXCLUDED.parent_id, name=EXCLUDED.name,
             description=EXCLUDED.description, document_count=EXCLUDED.document_count,
             children=EXCLUDED.children, updated_at=EXCLUDED.updated_at`,
          [tenantId, f.id, f.parentId || null, f.name || "", f.description ?? null, f.documentCount || 0,
           JSON.stringify(f.children || []), toIsoOrNull(f.createdAt), toIsoOrNull(f.updatedAt)]
        );
      }
      for (const id of slice.removedFolderIds) {
        // deferred until after documents (RESTRICT FK from documents.folder_id)
      }

      // --- retention policies referenced by this tenant ---
      for (const p of slice.changedPolicies) {
        await client.query(
          `INSERT INTO retention_policies (tenant_id, id, name, conditions, action, enabled, created_at)
           VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)
           ON CONFLICT (tenant_id, id) DO UPDATE SET name=EXCLUDED.name, conditions=EXCLUDED.conditions,
             action=EXCLUDED.action, enabled=EXCLUDED.enabled`,
          [tenantId, p.id, p.name || "", JSON.stringify(p.conditions || {}), p.action || "archive",
           p.enabled !== false, toIsoOrNull(p.createdAt)]
        );
      }

      // --- legal holds (definitions now; memberships after documents) ---
      const deferredMembershipHolds = [];
      for (const h of slice.changedHolds) {
        await client.query(
          `INSERT INTO legal_holds (tenant_id, id, name, reason, applied_at, applied_by, released_at, released_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (tenant_id, id) DO UPDATE SET name=EXCLUDED.name, reason=EXCLUDED.reason,
             applied_at=EXCLUDED.applied_at, applied_by=EXCLUDED.applied_by,
             released_at=EXCLUDED.released_at, released_by=EXCLUDED.released_by`,
          [tenantId, h.id, h.name || "", h.reason ?? null, toIsoOrNull(h.appliedAt), h.appliedBy || null,
           toIsoOrNull(h.releasedAt), h.releasedBy || null]
        );
        deferredMembershipHolds.push(h);
      }
      for (const id of slice.removedHoldIds) {
        await client.query("DELETE FROM legal_hold_documents WHERE tenant_id = $1 AND legal_hold_id = $2", [tenantId, id]);
        await client.query("DELETE FROM legal_holds WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
      }

      // --- documents (topological by parentId within the changed set) ---
      const sortedDocs = topoSort(slice.changedDocuments, (d) => d.parentId);
      for (const d of sortedDocs) {
        const existedBefore = beforeDocs.has(d.id);
        const chk = existedBefore
          ? await this._checkOptimistic(client, "d", tenantId, d.id)
          : { exists: false, nextVersion: 0 };
        const content = d.content === null || d.content === undefined
          ? null
          : (typeof d.content === "string" ? d.content : JSON.stringify(d.content));
        await client.query(
          `INSERT INTO documents (tenant_id, id, doc_type, title, path, parent_id, folder_id, status, ocr_status,
             content, extracted_text, ocr_indexed, ocr_version, metadata, tags, legal_hold, retention_policy,
             version, row_version, created_at, updated_at, created_by, access_control)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19,$20,$21,$22,$23::jsonb)
           ON CONFLICT (tenant_id, id) DO UPDATE SET doc_type=EXCLUDED.doc_type, title=EXCLUDED.title,
             path=EXCLUDED.path, parent_id=EXCLUDED.parent_id, folder_id=EXCLUDED.folder_id,
             status=EXCLUDED.status, ocr_status=EXCLUDED.ocr_status, content=EXCLUDED.content,
             extracted_text=EXCLUDED.extracted_text, ocr_indexed=EXCLUDED.ocr_indexed,
             ocr_version=EXCLUDED.ocr_version, metadata=EXCLUDED.metadata, tags=EXCLUDED.tags,
             legal_hold=EXCLUDED.legal_hold, retention_policy=EXCLUDED.retention_policy,
             version=EXCLUDED.version, row_version=EXCLUDED.row_version,
             updated_at=EXCLUDED.updated_at, created_by=EXCLUDED.created_by,
             access_control=EXCLUDED.access_control`,
          [tenantId, d.id, d.docType || "document", d.title || "", d.path ?? null, d.parentId || null,
           d.folderId || null, d.status || "active", d.ocrStatus || "pending_ocr", content,
           d.extractedText === undefined ? null : d.extractedText, d.ocrIndexed === true,
           d.ocrVersion || 0, JSON.stringify(d.metadata || {}),
           (d.tags || []).map((x) => String(x)), d.legalHold === true, d.retentionPolicy || null,
           d.version || 1, chk.nextVersion,
           toIsoOrNull(d.createdAt) || new Date(0).toISOString(),
           toIsoOrNull(d.updatedAt) || new Date(0).toISOString(),
           d.createdBy || null, JSON.stringify(d.accessControl || { readers: [], writers: [] })]
        );
        appliedVersions.push(["d", tenantId, d.id, chk.nextVersion]);
      }

      // Deferred: hold memberships + folder removals (documents now exist).
      for (const h of deferredMembershipHolds) {
        await client.query("DELETE FROM legal_hold_documents WHERE tenant_id = $1 AND legal_hold_id = $2", [tenantId, h.id]);
        for (const docId of h.documentIds || []) {
          const doc = afterDocs.get(docId);
          if (!doc || doc.tenantId !== tenantId) continue;
          await client.query(
            "INSERT INTO legal_hold_documents (tenant_id, legal_hold_id, document_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
            [tenantId, h.id, docId]
          );
        }
      }
      for (const id of slice.removedFolderIds) {
        await client.query("DELETE FROM folders WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
      }

      // --- document versions (append-only inserts) ---
      for (const [docId, versions] of slice.versionsByDocument) {
        for (const v of versions) {
          await client.query(
            `INSERT INTO document_versions (tenant_id, document_id, version, snapshot_at, content, ocr_text,
               ocr_version, metadata, created_at, created_by, is_immutable)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11)
             ON CONFLICT (tenant_id, document_id, version) DO NOTHING`,
            [tenantId, docId, v.version, toIsoOrNull(v.snapshotAt),
             v.content === undefined ? null : v.content, v.ocrText === undefined ? null : v.ocrText,
             v.ocrVersion === undefined ? null : v.ocrVersion, JSON.stringify(v.metadata || {}),
             toIsoOrNull(v.createdAt), v.createdBy || null, v.isImmutable !== false]
          );
        }
      }

      // --- corrections (insert new; lifecycle-only update on conflict) ---
      for (const c of slice.changedCorrections) {
        await client.query(
          `INSERT INTO corrections (tenant_id, id, document_id, original_ocr_version, type, target_id, field_name,
             original_value, corrected_value, reason, corrected_by, created_at, status, version, resolved, applied_to, change)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17::jsonb)
           ON CONFLICT (tenant_id, id) DO UPDATE SET status=EXCLUDED.status, resolved=EXCLUDED.resolved,
             applied_to=EXCLUDED.applied_to, reason=EXCLUDED.reason`,
          [tenantId, c.id, c.documentId, c.originalOcrVersion ?? null, c.type ?? null,
           c.targetId ?? null, c.fieldName ?? null, jsonParam(c.originalValue), jsonParam(c.correctedValue),
           c.reason ?? null, c.correctedBy ?? null, toIsoOrNull(c.createdAt),
           c.status || "active", c.version || 1, c.resolved === true, c.appliedTo ?? null, jsonParam(c.change)]
        );
      }

      // --- review tasks + sub-rows ---
      const beforeTasks = new Map((before.tasks || []).map((t) => [t.id, t]));
      for (const t of slice.changedTasks) {
        const existedBefore = beforeTasks.has(t.id);
        const chk = existedBefore
          ? await this._checkOptimistic(client, "t", tenantId, t.id)
          : { exists: false, nextVersion: 0 };
        await client.query(
          `INSERT INTO review_tasks (tenant_id, id, document_id, reviewer, assigned_to, state, created_at,
             completed_at, approvals, rejections, review_notes, row_version)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12)
           ON CONFLICT (tenant_id, id) DO UPDATE SET document_id=EXCLUDED.document_id, reviewer=EXCLUDED.reviewer,
             assigned_to=EXCLUDED.assigned_to, state=EXCLUDED.state, completed_at=EXCLUDED.completed_at,
             approvals=EXCLUDED.approvals, rejections=EXCLUDED.rejections, review_notes=EXCLUDED.review_notes,
             row_version=EXCLUDED.row_version`,
          [tenantId, t.id, t.documentId, t.reviewer || null, t.assignedTo || null, t.state || "pending",
           toIsoOrNull(t.createdAt), toIsoOrNull(t.completedAt),
           (t.approvals || []).map((x) => String(x)), JSON.stringify(t.rejections || []),
           JSON.stringify(t.reviewNotes || []), chk.nextVersion]
        );
        appliedVersions.push(["t", tenantId, t.id, chk.nextVersion]);

        await client.query("DELETE FROM review_assignments WHERE tenant_id = $1 AND task_id = $2", [tenantId, t.id]);
        for (const a of after.assignments?.[t.id] || []) {
          await client.query(
            `INSERT INTO review_assignments (tenant_id, task_id, document_id, assignee, assigned_at, assignment_type)
             VALUES ($1,$2,$3,$4,$5,$6)`,
            [tenantId, t.id, a.documentId || null, a.assignee || null, toIsoOrNull(a.assignedAt), a.assignmentType || null]
          );
        }
        await client.query("DELETE FROM review_records WHERE tenant_id = $1 AND task_id = $2", [tenantId, t.id]);
        for (const r of after.records?.[t.id] || []) {
          await client.query(
            `INSERT INTO review_records (tenant_id, task_id, document_id, reviewer, action, "timestamp", details, correction_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
            [tenantId, t.id, r.documentId || null, r.reviewer || null, r.action || null,
             toIsoOrNull(r.timestamp), JSON.stringify(r.details || {}), r.correctionId || null]
          );
        }
      }

      // --- audit log (append-only inserts) ---
      const insertedAuditIds = new Set();
      for (const e of slice.newAuditEntries) {
        if (insertedAuditIds.has(e.id)) continue;
        insertedAuditIds.add(e.id);
        await client.query(
          `INSERT INTO audit_log (tenant_id, id, document_id, task_id, correction_id, user_id, action, "timestamp", details)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
           ON CONFLICT (tenant_id, id) DO NOTHING`,
          [tenantId, e.id, e.documentId || null, e.taskId || null, e.correctionId || null,
           e.userId || null, e.action || null, toIsoOrNull(e.timestamp) || new Date(0).toISOString(),
           JSON.stringify(e.details || {})]
        );
      }
      // Per-document embedded auditTrail entries of changed documents.
      for (const d of slice.changedDocuments) {
        const beforeIds = new Set((beforeDocs.get(d.id)?.auditTrail || []).map((x) => x.id));
        for (const entry of d.auditTrail || []) {
          if (!entry || !entry.id || beforeIds.has(entry.id) || insertedAuditIds.has(entry.id)) continue;
          insertedAuditIds.add(entry.id);
          const details = { ...(entry.details && typeof entry.details === "object" ? entry.details : {}), __domainEntry: entry };
          const userId = entry.userId || entry.details?.createdBy || entry.details?.verifiedBy || entry.createdBy || null;
          await client.query(
            `INSERT INTO audit_log (tenant_id, id, document_id, task_id, correction_id, user_id, action, "timestamp", details)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
             ON CONFLICT (tenant_id, id) DO NOTHING`,
            [tenantId, entry.id, d.id, null, null, userId, entry.action || null,
             toIsoOrNull(entry.timestamp) || new Date(0).toISOString(), JSON.stringify(details)]
          );
        }
      }

      // --- durable operation record (same transaction) ---
      if (operation) {
        await client.query(
          `INSERT INTO operations (tenant_id, operation_key, actor_id, request_fingerprint, status, response_status, response_body)
           VALUES ($1,$2,$3,$4,'committed',$5,$6)`,
          [tenantId, operation.key, operation.actorId, operation.fingerprint, operation.responseStatus, operation.responseBody]
        );
      }
    }, {
      setup: async (client) => {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        await client.query(`SET LOCAL statement_timeout = ${this.config.queryTimeoutMs}`);
      },
    });

    // Commit succeeded: only now advance the version registry + baseline.
    for (const [kind, tId, id, rowVersion] of appliedVersions) {
      this._versions.set(this._versionKey(kind, tId, id), rowVersion);
    }
    this._noteBaselineSlice(tenantId, before, after);
    return { tenantId };
  }

  _noteBaselineSlice(tenantId, before, after) {
    if (!this._baseline) { this._baseline = after; return; }
    // Merge: baseline's entities for this tenant become `after`'s; others stay.
    const b = this._baseline;
    const docIdsOf = (st) => new Set((st.documents || []).filter((d) => d.tenantId === tenantId).map((d) => d.id));
    const oldDocIds = docIdsOf(b);
    const newDocIds = docIdsOf(after);
    b.tenants = (b.tenants || []).filter((t) => t.id !== tenantId);
    b.tenants.push(...(after.tenants || []).filter((t) => t.id === tenantId));
    b.documents = (b.documents || []).filter((d) => d.tenantId !== tenantId);
    b.documents.push(...(after.documents || []).filter((d) => d.tenantId === tenantId));
    b.versions = (b.versions || []).filter((v) => !oldDocIds.has(v.documentId));
    b.versions.push(...(after.versions || []).filter((v) => newDocIds.has(v.documentId)));
    b.folders = (b.folders || []).filter((f) => f.tenantId !== tenantId);
    b.folders.push(...(after.folders || []).filter((f) => f.tenantId === tenantId));
    const taskIdsOf = (st) => new Set((st.tasks || []).filter((t) => newDocIds.has(t.documentId) || oldDocIds.has(t.documentId)).map((t) => t.id));
    const oldTaskIds = taskIdsOf(b);
    b.tasks = (b.tasks || []).filter((t) => !oldTaskIds.has(t.id));
    b.tasks.push(...(after.tasks || []).filter((t) => newDocIds.has(t.documentId)));
    for (const id of taskIdsOf(after)) {
      b.assignments[id] = after.assignments?.[id] || [];
      b.records[id] = after.records?.[id] || [];
    }
    b.corrections = (b.corrections || []).filter((c) => !oldDocIds.has(c.documentId));
    b.corrections.push(...(after.corrections || []).filter((c) => newDocIds.has(c.documentId)));
    const oldAuditIds = new Set((b.auditEntries || []).filter((e) => oldDocIds.has(e.documentId)).map((e) => e.id));
    b.auditEntries = (b.auditEntries || []).filter((e) => !oldAuditIds.has(e.id));
    b.auditEntries.push(...(after.auditEntries || []).filter((e) => newDocIds.has(e.documentId)));
    // Policies/holds: adopt after-state wholesale for this tenant's refs is
    // complex; simplest correct baseline for shutdown saveAll is a full
    // re-serialize at that point (saveAll diffs against baseline per entity —
    // stale policy baseline entries would only cause harmless re-upserts).
    this._baseline = b;
  }

  /** After an ambiguous COMMIT proven committed via operations lookup. */
  async refreshTenantVersions(tenantId) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const docs = await client.query("SELECT id, row_version FROM documents WHERE tenant_id = $1", [tenantId]);
      for (const r of docs.rows) this._versions.set(this._versionKey("d", tenantId, r.id), Number(r.row_version));
      const tasks = await client.query("SELECT id, row_version FROM review_tasks WHERE tenant_id = $1", [tenantId]);
      for (const r of tasks.rows) this._versions.set(this._versionKey("t", tenantId, r.id), Number(r.row_version));
      await client.query("COMMIT");
    } catch (err) {
      try { await client.query("ROLLBACK"); } catch (e) { /* ignore */ }
      throw classifyPgError(err, "query");
    } finally {
      client.release();
    }
  }

  /** Public wrapper used after ambiguous COMMIT is proven committed. */
  noteCommittedSlice(tenantId, before, after) {
    this._noteBaselineSlice(tenantId, before, after);
  }

  /** Persist only the idempotency operation row (mutation touched no domain state). */
  async recordOperationOnly({ tenantId, operation }) {
    await this.pool.withCommitClassification(async (client) => {
      const { rows } = await client.query(
        "SELECT actor_id, request_fingerprint, response_status, response_body FROM operations WHERE tenant_id = $1 AND operation_key = $2",
        [tenantId, operation.key]
      );
      if (rows.length > 0) {
        const existing = rows[0];
        if (existing.request_fingerprint === operation.fingerprint && existing.actor_id === operation.actorId) {
          throw new OperationReplayError(existing.response_status, existing.response_body);
        }
        throw conflict("Idempotency-Key reused with a different request or actor");
      }
      await client.query(
        `INSERT INTO operations (tenant_id, operation_key, actor_id, request_fingerprint, status, response_status, response_body)
         VALUES ($1,$2,$3,$4,'committed',$5,$6)`,
        [tenantId, operation.key, operation.actorId, operation.fingerprint, operation.responseStatus, operation.responseBody]
      );
    }, {
      setup: async (client) => {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
        await client.query(`SET LOCAL statement_timeout = ${this.config.queryTimeoutMs}`);
      },
    });
  }

  /** Look up a committed operation (ambiguous-commit reconciliation). */
  async findOperation(tenantId, key) {
    let found = null;
    await this.pool.withTransaction(async (client) => {
      const { rows } = await client.query(
        "SELECT actor_id, request_fingerprint, response_status, response_body FROM operations WHERE tenant_id = $1 AND operation_key = $2",
        [tenantId, key]
      );
      found = rows[0] || null;
    }, {
      setup: async (client) => {
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      },
    });
    return found;
  }
}

module.exports = { PostgresPersistenceManager, OperationReplayError };
