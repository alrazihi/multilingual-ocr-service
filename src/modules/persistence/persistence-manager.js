const { openDatabase } = require("./db");

const DOC = "documents";
const VER = "document_versions";
const TEN = "tenants";
const POL = "retention_policies";
const HLD = "legal_holds";
const TSK = "review_tasks";
const ASG = "review_assignments";
const REC = "review_records";
const COR = "corrections";
const AUD = "audit_log";

/**
 * SQLitePersistenceManager — durable state serialization layer.
 *
 * Snapshots the in-memory singletons (DocumentRepository, WorkflowEngine,
 * CorrectionStore, AuditTrail) into SQLite tables and rehydrates them.
 * All writes are wrapped in a single SQLite transaction with rollback on
 * any component failure. A save lock prevents overlapping save operations.
 * The underlying domain classes are preserved: loaded values are re-instantiated
 * via the domain constructors so behavior (methods) keeps working.
 */
class SQLitePersistenceManager {
  constructor(opts = {}) {
    this.dbPath = opts.dbPath;
    this.db = null;
    this.opened = false;
    this.saveLock = false;
    this.lastSaveError = null;
  }

  open() {
    if (this.opened) return this.db;
    this.db = openDatabase(this.dbPath);
    this.opened = true;
    return this.db;
  }

  close() {
    if (this.db) {
      try { this.db.close(); } catch (e) { /* ignore */ }
      this.db = null;
      this.opened = false;
    }
  }

  // ========== helpers ==========

  _serializeMap(map) {
    const out = [];
    if (!map) return out;
    for (const [k, v] of map) {
      out.push({ key: k, value: v });
    }
    return out;
  }

  _validateRow(id, data, tableName) {
    if (!id) throw new Error(`Missing id for row in ${tableName}`);
    if (!data) throw new Error(`Missing data for row id=${id} in ${tableName}`);
    try {
      JSON.stringify(data);
    } catch (e) {
      throw new Error(`Row id=${id} in ${tableName} is not JSON-serializable: ${e.message}`);
    }
    return true;
  }

  // ========== repository save/load ==========

  saveRepository(repository) {
    this.open();
    const db = this.db;

    // Tenants
    const tenants = this._serializeMap(repository.tenants);
    db.prepare(`DELETE FROM ${TEN}`).run();
    const insTenant = db.prepare(`INSERT INTO ${TEN} (id, data) VALUES (?, ?)`);
    for (const t of tenants) {
      this._validateRow(t.key, t.value, TEN);
      insTenant.run(t.key, JSON.stringify(t.value));
    }

    // Documents
    const docs = this._serializeMap(repository.documents);
    db.prepare(`DELETE FROM ${DOC}`).run();
    const insDoc = db.prepare(`INSERT INTO ${DOC} (id, data) VALUES (?, ?)`);
    for (const d of docs) {
      this._validateRow(d.key, d.value, DOC);
      insDoc.run(d.key, JSON.stringify(d.value));
    }

    // Versions
    db.prepare(`DELETE FROM ${VER}`).run();
    const insVer = db.prepare(`INSERT INTO ${VER} (id, document_id, version, data) VALUES (?, ?, ?, ?)`);
    for (const [docId, versions] of repository.versionIndex.entries()) {
      for (const v of versions) {
        const id = v.id || `${docId}_v${v.version}`;
        this._validateRow(id, v, VER);
        insVer.run(id, docId, v.version, JSON.stringify(v));
      }
    }

    // Policies
    const policies = this._serializeMap(repository.policies);
    db.prepare(`DELETE FROM ${POL}`).run();
    const insPol = db.prepare(`INSERT INTO ${POL} (id, data) VALUES (?, ?)`);
    for (const p of policies) {
      this._validateRow(p.key, p.value, POL);
      insPol.run(p.key, JSON.stringify(p.value));
    }

    // Legal holds
    const holds = this._serializeMap(repository.legalHolds);
    db.prepare(`DELETE FROM ${HLD}`).run();
    const insHold = db.prepare(`INSERT INTO ${HLD} (id, data) VALUES (?, ?)`);
    for (const h of holds) {
      this._validateRow(h.key, h.value, HLD);
      insHold.run(h.key, JSON.stringify(h.value));
    }
  }

  loadRepository(repository) {
    this.open();
    const db = this.db;

    // Tenants
    repository.tenants.clear();
    const tenantRows = db.prepare(`SELECT id, data FROM ${TEN}`).all();
    const Tenant = require("../document-repository/types").Tenant;
    for (const row of tenantRows) {
      this._validateRow(row.id, row.data, TEN);
      const t = this._safeParse(row.data, TEN, row.id);
      repository.tenants.set(row.id, new Tenant(t));
    }

    // Documents
    repository.documents.clear();
    const docRows = db.prepare(`SELECT id, data FROM ${DOC}`).all();
    const DocumentRecord = require("../document-repository/types").DocumentRecord;
    for (const row of docRows) {
      this._validateRow(row.id, row.data, DOC);
      const d = this._safeParse(row.data, DOC, row.id);
      repository.documents.set(row.id, new DocumentRecord(d));
    }

    // Versions
    repository.versionIndex.clear();
    const verRows = db.prepare(`SELECT document_id, data FROM ${VER}`).all();
    const DocumentVersion = require("../document-repository/types").DocumentVersion;
    const versionsByDoc = new Map();
    for (const row of verRows) {
      this._validateRow(row.document_id, row.data, VER);
      const v = this._safeParse(row.data, VER, row.document_id);
      if (!versionsByDoc.has(row.document_id)) versionsByDoc.set(row.document_id, []);
      versionsByDoc.get(row.document_id).push(new DocumentVersion(v));
    }
    for (const [docId, versions] of versionsByDoc.entries()) {
      repository.versionIndex.set(docId, versions);
    }

    // Policies
    repository.policies.clear();
    const polRows = db.prepare(`SELECT id, data FROM ${POL}`).all();
    const RetentionPolicy = require("../document-repository/types").RetentionPolicy;
    for (const row of polRows) {
      this._validateRow(row.id, row.data, POL);
      const p = this._safeParse(row.data, POL, row.id);
      repository.policies.set(row.id, new RetentionPolicy(p));
    }

    // Legal holds
    repository.legalHolds.clear();
    const hldRows = db.prepare(`SELECT id, data FROM ${HLD}`).all();
    const LegalHold = require("../document-repository/types").LegalHold;
    for (const row of hldRows) {
      this._validateRow(row.id, row.data, HLD);
      const h = this._safeParse(row.data, HLD, row.id);
      repository.legalHolds.set(row.id, new LegalHold(h));
    }

    // Search index (rebuild from documents)
    repository.searchIndex = [];
    for (const d of repository.documents.values()) {
      repository.searchIndex.push(d);
    }
  }

  // ========== workflow save/load ==========

  saveWorkflow(workflow) {
    this.open();
    const db = this.db;

    const taskRows = this._serializeMap(workflow.tasks);
    db.prepare(`DELETE FROM ${TSK}`).run();
    const insTask = db.prepare(`INSERT INTO ${TSK} (id, data) VALUES (?, ?)`);
    for (const t of taskRows) {
      this._validateRow(t.key, t.value, TSK);
      insTask.run(t.key, JSON.stringify(t.value));
    }

    db.prepare(`DELETE FROM ${ASG}`).run();
    const insAsg = db.prepare(`INSERT INTO ${ASG} (task_id, idx, data) VALUES (?, ?, ?)`);
    for (const [taskId, assignments] of workflow.assignments.entries()) {
      for (let i = 0; i < assignments.length; i++) {
        this._validateRow(`${taskId}_${i}`, assignments[i], ASG);
        insAsg.run(taskId, i, JSON.stringify(assignments[i]));
      }
    }

    db.prepare(`DELETE FROM ${REC}`).run();
    const insRec = db.prepare(`INSERT INTO ${REC} (task_id, idx, data) VALUES (?, ?, ?)`);
    for (const [taskId, records] of workflow.records.entries()) {
      for (let i = 0; i < records.length; i++) {
        this._validateRow(`${taskId}_${i}`, records[i], REC);
        insRec.run(taskId, i, JSON.stringify(records[i]));
      }
    }
  }

  loadWorkflow(workflow) {
    this.open();
    const db = this.db;

    workflow.tasks.clear();
    workflow.assignments.clear();
    workflow.records.clear();

    const taskRows = db.prepare(`SELECT id, data FROM ${TSK}`).all();
    const ReviewTask = require("../review-workstation/models").ReviewTask;
    const ReviewAssignment = require("../review-workstation/models").ReviewAssignment;
    const ReviewRecord = require("../review-workstation/models").ReviewRecord;

    for (const row of taskRows) {
      this._validateRow(row.id, row.data, TSK);
      const t = this._safeParse(row.data, TSK, row.id);
      workflow.tasks.set(row.id, new ReviewTask(t));
      workflow.records.set(row.id, []);
      workflow.assignments.set(row.id, []);
    }

    const asgRows = db.prepare(`SELECT task_id, data FROM ${ASG} ORDER BY idx ASC`).all();
    for (const row of asgRows) {
      this._validateRow(row.task_id, row.data, ASG);
      const a = this._safeParse(row.data, ASG, row.task_id);
      const arr = workflow.assignments.get(row.task_id) || [];
      arr.push(new ReviewAssignment(a));
      workflow.assignments.set(row.task_id, arr);
    }

    const recRows = db.prepare(`SELECT task_id, data FROM ${REC} ORDER BY idx ASC`).all();
    for (const row of recRows) {
      this._validateRow(row.task_id, row.data, REC);
      const r = this._safeParse(row.data, REC, row.task_id);
      const arr = workflow.records.get(row.task_id) || [];
      arr.push(new ReviewRecord(r));
      workflow.records.set(row.task_id, arr);
    }
  }

  // ========== corrections save/load ==========

  saveCorrections(correctionStore) {
    this.open();
    const db = this.db;

    const corrRows = [];
    for (const [docId, corrMap] of correctionStore.corrections.entries()) {
      for (const [corrId, c] of corrMap.entries()) {
        corrRows.push({ id: corrId, docId, data: c });
      }
    }
    db.prepare(`DELETE FROM ${COR}`).run();
    const insCorr = db.prepare(`INSERT INTO ${COR} (id, data) VALUES (?, ?)`);
    for (const r of corrRows) {
      this._validateRow(r.id, r.data, COR);
      insCorr.run(r.id, JSON.stringify(r.data));
    }
  }

  loadCorrections(correctionStore) {
    this.open();
    const db = this.db;

    const rows = db.prepare(`SELECT id, data FROM ${COR}`).all();
    const Correction = require("../review-workstation/models").Correction;
    for (const row of rows) {
      this._validateRow(row.id, row.data, COR);
      const c = this._safeParse(row.data, COR, row.id);
      if (!correctionStore.corrections.has(c.documentId)) {
        correctionStore.corrections.set(c.documentId, new Map());
      }
      correctionStore.corrections.get(c.documentId).set(c.id, new Correction(c));
    }
  }

  // ========== audit save/load ==========

  saveAudit(auditTrail) {
    this.open();
    const db = this.db;

    const all = [];
    const seenIds = new Set();
    const addEntry = (e) => {
      const id = e.id || `audit_${crypto.randomUUID()}`;
      if (seenIds.has(id)) return;
      seenIds.add(id);
      all.push({ id, entry: e });
    };
    if (auditTrail.entries) {
      for (const [docId, entries] of auditTrail.entries.entries()) {
        for (const e of entries) addEntry(e);
      }
    }
    if (auditTrail.globalEntries) {
      for (const e of auditTrail.globalEntries) addEntry(e);
    }

    db.prepare(`DELETE FROM ${AUD}`).run();
    const insAud = db.prepare(`INSERT INTO ${AUD} (id, data) VALUES (?, ?)`);
    for (const { id, entry } of all) {
      this._validateRow(id, entry, AUD);
      insAud.run(id, JSON.stringify(entry));
    }
  }

  loadAudit(auditTrail) {
    this.open();
    const db = this.db;

    const rows = db.prepare(`SELECT id, data FROM ${AUD}`).all();
    for (const row of rows) {
      this._validateRow(row.id, row.data, AUD);
      const e = this._safeParse(row.data, AUD, row.id);
      // Mirror AuditTrail.log() behavior: entries go into both the per-document
      // map (when documentId is set) and globalEntries.
      if (e.documentId) {
        if (!auditTrail.entries.has(e.documentId)) {
          auditTrail.entries.set(e.documentId, []);
        }
        auditTrail.entries.get(e.documentId).push(e);
      }
      if (!auditTrail.globalEntries) auditTrail.globalEntries = [];
      auditTrail.globalEntries.push(e);
    }
  }

  // ========== shared ==========

  _safeParse(json, tableName, id) {
    try {
      const parsed = JSON.parse(json);
      if (!parsed || typeof parsed !== "object") {
        throw new Error(`Row id=${id} in ${tableName} did not parse to an object`);
      }
      return parsed;
    } catch (e) {
      throw new Error(`Corrupt record id=${id} in ${tableName}: ${e.message}`);
    }
  }

  // ========== combined (atomic) ==========

  saveAll({ repository, workflow, correctionStore, auditTrail }) {
    this.open();
    if (this.saveLock) {
      const err = new Error("A save operation is already in progress");
      this.lastSaveError = err;
      throw err;
    }

    this.saveLock = true;
    this.lastSaveError = null;
    const db = this.db;

    try {
      db.prepare("BEGIN IMMEDIATE").run();

      if (repository) this.saveRepository(repository);
      if (workflow) this.saveWorkflow(workflow);
      if (correctionStore) this.saveCorrections(correctionStore);
      if (auditTrail) this.saveAudit(auditTrail);

      db.prepare("COMMIT").run();
    } catch (e) {
      try { db.prepare("ROLLBACK").run(); } catch (rollbackErr) { /* ignore */ }
      this.lastSaveError = e;
      throw e;
    } finally {
      this.saveLock = false;
    }
  }

  loadAll({ repository, workflow, correctionStore, auditTrail }) {
    this.open();
    if (repository) this.loadRepository(repository);
    if (workflow) this.loadWorkflow(workflow);
    if (correctionStore) this.loadCorrections(correctionStore);
    if (auditTrail) this.loadAudit(auditTrail);
  }
}

module.exports = { SQLitePersistenceManager };
