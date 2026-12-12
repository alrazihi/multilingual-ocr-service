/**
 * Domain-state serialization, snapshot/restore, and diffing for the
 * PostgreSQL adapter (Phase 4C.1 Gates 4+5).
 *
 * Plain-state shapes are JSON-safe and shared by three paths:
 *  1. snapshot capture before a mutation (Gate 4 restore);
 *  2. restore after a failed flush;
 *  3. database load (rows -> plain state -> singletons).
 *
 * Restore rebuilds ALL derived indexes (searchIndex, versionIndex, docTasks,
 * userTasks, versionMap, byType) — the frozen SQLite loader loses several of
 * these (Baseline D2/D3); the PostgreSQL loader must not.
 */
const { Tenant, Folder, DocumentVersion, DocumentRecord, RetentionPolicy, LegalHold } =
  require("../../document-repository/types");
const { ReviewTask, ReviewAssignment, ReviewRecord, Correction } =
  require("../../review-workstation/models");

function toPlain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

function serializeSingletons({ repository, workflow, correctionStore, auditTrail }) {
  const state = {
    tenants: [],
    documents: [],
    versions: [], // [{documentId, ...DocumentVersion fields}]
    folders: [],
    policies: [],
    holds: [], // documentIds materialized to arrays (domain Set)
    repositoryAudit: [],
    tasks: [],
    assignments: {}, // taskId -> [ReviewAssignment plain]
    records: {}, // taskId -> [ReviewRecord plain]
    corrections: [], // flat Correction plain
    auditEntries: [], // deduped AuditTrail entries (globalEntries canonical)
  };

  if (repository) {
    for (const t of repository.tenants.values()) state.tenants.push(toPlain(t));
    for (const d of repository.documents.values()) state.documents.push(toPlain(d));
    for (const [docId, versions] of repository.versionIndex.entries()) {
      for (const v of versions) state.versions.push({ documentId: docId, ...toPlain(v) });
    }
    for (const f of repository.folders.values()) state.folders.push(toPlain(f));
    for (const p of repository.policies.values()) state.policies.push(toPlain(p));
    for (const h of repository.legalHolds.values()) {
      state.holds.push({ ...toPlain({ ...h, documentIds: undefined }), documentIds: [...h.documentIds] });
    }
    state.repositoryAudit = toPlain(repository.auditLog || []);
  }

  if (workflow) {
    for (const t of workflow.tasks.values()) state.tasks.push(toPlain(t));
    for (const [taskId, list] of workflow.assignments.entries()) {
      state.assignments[taskId] = list.map((a) => toPlain(a));
    }
    for (const [taskId, list] of workflow.records.entries()) {
      state.records[taskId] = list.map((r) => toPlain(r));
    }
  }

  if (correctionStore) {
    for (const byId of correctionStore.corrections.values()) {
      for (const c of byId.values()) state.corrections.push(toPlain(c));
    }
  }

  if (auditTrail) {
    const seen = new Set();
    const push = (e) => {
      if (!e || !e.id || seen.has(e.id)) return;
      seen.add(e.id);
      state.auditEntries.push(toPlain(e));
    };
    for (const e of auditTrail.globalEntries || []) push(e);
    for (const list of auditTrail.entries.values()) for (const e of list) push(e);
  }

  return state;
}

/**
 * Replace ALL singleton state from plain state. Domain constructors are used
 * for rehydration (interfaces unchanged); derived indexes are rebuilt.
 */
function restorePlainState(state, { repository, workflow, correctionStore, auditTrail }) {
  const s = state || {};
  if (repository) {
    repository.tenants.clear();
    for (const t of s.tenants || []) {
      const tenant = new Tenant(t);
      // Tenant constructor resets counters; restore persisted values.
      tenant.documentCount = t.documentCount || 0;
      tenant.activeCount = t.activeCount || 0;
      repository.tenants.set(tenant.id, tenant);
    }
    repository.documents.clear();
    for (const d of s.documents || []) {
      const doc = new DocumentRecord(d);
      repository.documents.set(doc.id, doc);
    }
    repository.folders.clear();
    for (const f of s.folders || []) {
      const folder = new Folder(f);
      repository.folders.set(folder.id, folder);
    }
    repository.policies.clear();
    for (const p of s.policies || []) {
      repository.policies.set(p.id, new RetentionPolicy(p));
    }
    repository.legalHolds.clear();
    for (const h of s.holds || []) {
      const hold = new LegalHold({ ...h, documentIds: new Set(h.documentIds || []) });
      repository.legalHolds.set(hold.id, hold);
    }
    repository.auditLog = toPlain(s.repositoryAudit || []);
    // Derived indexes rebuilt from primary data.
    repository.searchIndex = Array.from(repository.documents.values());
    repository.versionIndex.clear();
    for (const v of s.versions || []) {
      const { documentId, ...fields } = v;
      const version = new DocumentVersion(fields);
      if (!repository.versionIndex.has(documentId)) repository.versionIndex.set(documentId, []);
      repository.versionIndex.get(documentId).push(version);
    }
  }

  if (workflow) {
    workflow.tasks.clear();
    workflow.assignments.clear();
    workflow.records.clear();
    workflow.docTasks.clear();
    workflow.userTasks.clear();
    for (const t of s.tasks || []) {
      const task = new ReviewTask(t);
      workflow.tasks.set(task.id, task);
      if (task.documentId) {
        if (!workflow.docTasks.has(task.documentId)) workflow.docTasks.set(task.documentId, []);
        workflow.docTasks.get(task.documentId).push(task.id);
      }
      for (const userId of [task.reviewer, task.assignedTo]) {
        if (userId) {
          if (!workflow.userTasks.has(userId)) workflow.userTasks.set(userId, []);
          if (!workflow.userTasks.get(userId).includes(task.id)) workflow.userTasks.get(userId).push(task.id);
        }
      }
    }
    for (const [taskId, list] of Object.entries(s.assignments || {})) {
      workflow.assignments.set(taskId, (list || []).map((a) => new ReviewAssignment(a)));
    }
    for (const [taskId, list] of Object.entries(s.records || {})) {
      workflow.records.set(taskId, (list || []).map((r) => new ReviewRecord(r)));
    }
  }

  if (correctionStore) {
    correctionStore.corrections.clear();
    correctionStore.versionMap.clear();
    correctionStore.byType.clear();
    for (const c of s.corrections || []) {
      const correction = new Correction(c);
      // Mirror CorrectionStore.create()'s indexing (private _getDocMap is the
      // store's own helper; version/target/type indexes rebuilt here so the
      // PG loader does not repeat Baseline D2).
      const docMap = correctionStore._getDocMap(correction.documentId);
      docMap.set(correction.id, correction);
      const targetArr = correctionStore.versionMap.get(correction.documentId).get(correction.targetId) || [];
      targetArr.push(correction);
      correctionStore.versionMap.get(correction.documentId).set(correction.targetId, targetArr);
      const typeArr = correctionStore.byType.get(correction.documentId).get(correction.type) || [];
      typeArr.push(correction);
      correctionStore.byType.get(correction.documentId).set(correction.type, typeArr);
    }
  }

  if (auditTrail) {
    auditTrail.entries.clear();
    auditTrail.globalEntries = [];
    for (const e of s.auditEntries || []) {
      const entry = toPlain(e);
      auditTrail.globalEntries.push(entry);
      if (entry.documentId) {
        if (!auditTrail.entries.has(entry.documentId)) auditTrail.entries.set(entry.documentId, []);
        auditTrail.entries.get(entry.documentId).push(entry);
      }
    }
  }
}

function indexBy(list, keyFn) {
  const map = new Map();
  for (const item of list || []) map.set(keyFn(item), item);
  return map;
}

function changedIds(beforeList, afterList, keyFn) {
  const before = indexBy(beforeList, keyFn);
  const after = indexBy(afterList, keyFn);
  const changed = [];
  const removed = [];
  for (const [key, item] of after) {
    if (!before.has(key) || stableStringify(before.get(key)) !== stableStringify(item)) changed.push(item);
  }
  for (const key of before.keys()) {
    if (!after.has(key)) removed.push(key);
  }
  return { changed, removed };
}

/**
 * Diff two plain states and attribute every change to a tenant.
 * Returns { tenants:Set, perTenant:Map, orphans:[], unattributableAudit:[] }.
 * Orphans (tasks/corrections whose document is missing) and audit entries
 * without a document cannot be tenant-assigned without fabrication — the
 * caller must fail closed when they are touched by this mutation.
 */
function diffStates(before, after) {
  const perTenant = new Map();
  const orphans = [];
  const unattributableAudit = [];

  const sliceFor = (tenantId) => {
    if (!perTenant.has(tenantId)) {
      perTenant.set(tenantId, {
        tenantId,
        changedTenants: [], changedDocuments: [], removedDocumentIds: [],
        changedFolders: [], removedFolderIds: [],
        changedPolicies: [], removedPolicyIds: [],
        changedHolds: [], removedHoldIds: [],
        changedTasks: [], removedTaskIds: [],
        changedCorrections: [], removedCorrectionIds: [],
        newAuditEntries: [], changedAuditEntryIds: [],
        versionsByDocument: new Map(),
      });
    }
    return perTenant.get(tenantId);
  };

  const beforeDocs = indexBy(before.documents, (d) => d.id);
  const afterDocs = indexBy(after.documents, (d) => d.id);
  const docTenantOf = (docId) => {
    const d = afterDocs.get(docId) || beforeDocs.get(docId);
    return d ? d.tenantId : null;
  };

  // Tenants
  {
    const { changed } = changedIds(before.tenants, after.tenants, (t) => t.id);
    for (const t of changed) sliceFor(t.id).changedTenants.push(t);
  }
  // Documents
  {
    const { changed, removed } = changedIds(before.documents, after.documents, (d) => d.id);
    for (const d of changed) sliceFor(d.tenantId).changedDocuments.push(d);
    for (const id of removed) {
      const tenantId = beforeDocs.get(id)?.tenantId;
      if (tenantId) sliceFor(tenantId).removedDocumentIds.push(id);
    }
  }
  // Folders
  {
    const { changed, removed } = changedIds(before.folders, after.folders, (f) => f.id);
    for (const f of changed) sliceFor(f.tenantId).changedFolders.push(f);
    const beforeFolders = indexBy(before.folders, (f) => f.id);
    for (const id of removed) {
      const tenantId = beforeFolders.get(id)?.tenantId;
      if (tenantId) sliceFor(tenantId).removedFolderIds.push(id);
    }
  }
  // Versions (grouped by document)
  {
    const group = (list) => {
      const m = new Map();
      for (const v of list || []) {
        if (!m.has(v.documentId)) m.set(v.documentId, []);
        m.get(v.documentId).push(v);
      }
      return m;
    };
    const bGroups = group(before.versions);
    const aGroups = group(after.versions);
    for (const [docId, versions] of aGroups) {
      const bKeys = new Set((bGroups.get(docId) || []).map((v) => v.version));
      const newVersions = versions.filter((v) => !bKeys.has(v.version));
      if (newVersions.length === 0) continue;
      const tenantId = docTenantOf(docId);
      if (!tenantId) { orphans.push(`version:${docId}`); continue; }
      sliceFor(tenantId).versionsByDocument.set(docId, newVersions);
    }
  }
  // Policies: attributed via referencing documents (after, else before)
  {
    const { changed, removed } = changedIds(before.policies, after.policies, (p) => p.id);
    const docsReferencing = (policyId, docs) =>
      docs.filter((d) => d.retentionPolicy === policyId).map((d) => d.tenantId);
    for (const p of changed) {
      const tenants = new Set([
        ...docsReferencing(p.id, after.documents || []),
        ...docsReferencing(p.id, before.documents || []),
      ]);
      for (const tenantId of tenants) sliceFor(tenantId).changedPolicies.push(p);
    }
    void removed; // policy removal handled via doc changes; see L2
  }
  // Holds: attributed via member documents (after, else before)
  {
    const { changed, removed } = changedIds(before.holds, after.holds, (h) => h.id);
    const beforeHolds = indexBy(before.holds, (h) => h.id);
    for (const h of changed) {
      const tenants = new Set();
      for (const docId of h.documentIds || []) { const t = docTenantOf(docId); if (t) tenants.add(t); }
      const prev = beforeHolds.get(h.id);
      for (const docId of prev?.documentIds || []) { const t = docTenantOf(docId); if (t) tenants.add(t); }
      for (const tenantId of tenants) sliceFor(tenantId).changedHolds.push(h);
    }
    for (const id of removed) {
      const prev = beforeHolds.get(id);
      const tenants = new Set();
      for (const docId of prev?.documentIds || []) { const t = docTenantOf(docId); if (t) tenants.add(t); }
      for (const tenantId of tenants) sliceFor(tenantId).removedHoldIds.push(id);
    }
  }
  // Tasks (+assignments/records ride along with changed tasks)
  {
    const { changed, removed } = changedIds(before.tasks, after.tasks, (t) => t.id);
    const beforeTasks = indexBy(before.tasks, (t) => t.id);
    const taskTouched = (taskId) => {
      const a = (after.assignments || {})[taskId] || [];
      const b = (before.assignments || {})[taskId] || [];
      if (stableStringify(a) !== stableStringify(b)) return true;
      const ar = (after.records || {})[taskId] || [];
      const br = (before.records || {})[taskId] || [];
      return stableStringify(ar) !== stableStringify(br);
    };
    const allTaskIds = new Set([...(before.tasks || []).map((t) => t.id), ...(after.tasks || []).map((t) => t.id)]);
    for (const taskId of allTaskIds) {
      const isChanged = changed.some((t) => t.id === taskId) || taskTouched(taskId);
      if (!isChanged) continue;
      const task = after.tasks?.find((t) => t.id === taskId) || beforeTasks.get(taskId);
      const tenantId = task ? docTenantOf(task.documentId) : null;
      if (!tenantId) { orphans.push(`task:${taskId}`); continue; }
      if (task) sliceFor(tenantId).changedTasks.push(task);
    }
    for (const id of removed) {
      const task = beforeTasks.get(id);
      const tenantId = task ? docTenantOf(task.documentId) : null;
      if (tenantId) sliceFor(tenantId).removedTaskIds.push(id);
      else orphans.push(`task-removed:${id}`);
    }
  }
  // Corrections
  {
    const { changed, removed } = changedIds(before.corrections, after.corrections, (c) => c.id);
    for (const c of changed) {
      const tenantId = docTenantOf(c.documentId);
      if (!tenantId) { orphans.push(`correction:${c.id}`); continue; }
      sliceFor(tenantId).changedCorrections.push(c);
    }
    const beforeCorrections = indexBy(before.corrections, (c) => c.id);
    for (const id of removed) {
      const c = beforeCorrections.get(id);
      const tenantId = c ? docTenantOf(c.documentId) : null;
      if (tenantId) sliceFor(tenantId).removedCorrectionIds.push(id);
    }
  }
  // Audit entries (AuditTrail source)
  {
    const beforeAudit = indexBy(before.auditEntries, (e) => e.id);
    for (const e of after.auditEntries || []) {
      const prev = beforeAudit.get(e.id);
      if (prev && stableStringify(prev) === stableStringify(e)) continue;
      if (!e.documentId) { unattributableAudit.push(e.id); continue; }
      const tenantId = docTenantOf(e.documentId);
      if (!tenantId) { orphans.push(`audit:${e.id}`); continue; }
      const slice = sliceFor(tenantId);
      if (!prev) slice.newAuditEntries.push(e);
      else slice.changedAuditEntryIds.push(e.id);
    }
  }
  // Per-document embedded auditTrail entries ride with changed documents
  // (handled by the adapter when persisting changedDocuments).

  return { tenants: new Set(perTenant.keys()), perTenant, orphans, unattributableAudit };
}

function emptyPlainState() {
  return {
    tenants: [], documents: [], versions: [], folders: [], policies: [], holds: [],
    repositoryAudit: [], tasks: [], assignments: {}, records: {}, corrections: [], auditEntries: [],
  };
}

module.exports = {
  serializeSingletons,
  restorePlainState,
  diffStates,
  stableStringify,
  emptyPlainState,
  indexBy,
};
