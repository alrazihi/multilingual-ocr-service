const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const m = require("../src/modules/review-workstation/index.js");

describe("Review Workstation — GATE", () => {
  let workstation;

  beforeEach(() => {
    const store = new m.CorrectionStore();
    const workflow = new m.WorkflowEngine();
    const audit = new m.AuditTrail();
    workstation = new m.ReviewWorkstation({ correctionStore: store, workflow, audit });
  });

  describe("Routing", () => {
    it("auto-accepts high confidence", () => {
      const result = {
        documentId: "doc-high",
        classification: { documentType: "invoice", confidence: 0.95, language: "eng" },
      };
      const r = m.routeDocument(result);
      assert.equal(r.route, "accept");
      assert.equal(r.priority, "low");
    });

    it("requires human verification for medium confidence", () => {
      const result = {
        documentId: "doc-med",
        classification: { documentType: "invoice", confidence: 0.7, language: "eng" },
      };
      const r = m.routeDocument(result);
      assert.equal(r.route, "verify");
      assert.equal(r.priority, "medium");
    });

    it("routes low confidence to priority review", () => {
      const result = {
        documentId: "doc-low",
        classification: { documentType: "invoice", confidence: 0.3, language: "eng" },
      };
      const r = m.routeDocument(result);
      assert.equal(r.route, "review");
      assert.equal(r.priority, "high");
    });

    it("supports per-type thresholds", () => {
      const cfg = new m.ThresholdConfig({});
      cfg.byType["invoice"] = { high: 0.95, medium: 0.7 };
      const r = cfg.getThresholds("invoice", "eng");
      assert.equal(r.high, 0.95);
      assert.equal(r.medium, 0.7);
    });

    it("supports per-language thresholds", () => {
      const cfg = new m.ThresholdConfig({});
      cfg.byLanguage["ar"] = { high: 0.8, medium: 0.4 };
      const r = cfg.getThresholds("unknown", "ar");
      assert.equal(r.high, 0.8);
      assert.equal(r.medium, 0.4);
    });
  });

  describe("Correction versioned linkage", () => {
    it("creates versioned corrections linked to original document and OCR version", () => {
      const data = {
        documentId: "doc-1",
        originalOcrVersion: "v1",
        type: "text",
        targetId: "field-1",
        fieldName: "invoice_number",
        originalValue: "INV-001",
        correctedValue: "INV-002",
        reason: "typo",
        userId: "user-a",
      };
      const corr = workstation.correctField(data);
      assert.ok(corr.id);
      assert.equal(corr.version, 1);
      assert.equal(corr.originalOcrVersion, "v1");

      // Second correction for same target -> version 2
      const data2 = { ...data, correctedValue: "INV-003", userId: "user-b" };
      const corr2 = workstation.correctField(data2);
      assert.equal(corr2.version, 2);
      assert.equal(corr2.originalValue, "INV-001", "originalValue should stay original");

      // Latest correction
      const latest = workstation.correctionStore.getLatest("doc-1", "field-1");
      assert.equal(latest.correctedValue, "INV-003");
      assert.equal(latest.version, 2);
    });

    it("never overwrites original OCR (originalValue immutable)", () => {
      workstation.correctField({
        documentId: "doc-2",
        originalOcrVersion: "v1",
        type: "text",
        targetId: "t1",
        fieldName: "f1",
        originalValue: "orig",
        correctedValue: "new",
        userId: "u1",
      });
      const all = workstation.correctionStore.getAll("doc-2");
      assert.equal(all[0].originalValue, "orig");
      assert.equal(all[0].correctedValue, "new");
    });
  });

  describe("Review lifecycle", () => {
    it("full lifecycle: create task, start, note, approve, history", () => {
      const task = workstation.workflow.createTask({
        documentId: "doc-lc",
        reviewer: "u1",
        assignedTo: "u1",
      });
      const taskId = task.id;
      workstation.workflow.assign(taskId, "u1", "initial");
      workstation.workflow.start(taskId, "u1");
      workstation.workflow.addNote(taskId, "u1", "looks good");
      const approved = workstation.workflow.approve(taskId, "u1");
      assert.equal(approved.state, m.REVIEW_STATES.APPROVED);

      const history = workstation.workflow.getHistory(taskId);
      assert.ok(history.length >= 3);
      assert.ok(history.some((h) => h.action === "started"));
      assert.ok(history.some((h) => h.action === "note"));
      assert.ok(history.some((h) => h.action === "approved"));
    });

    it("rejection works with reason", () => {
      const task = workstation.workflow.createTask({ documentId: "doc-rej", reviewer: "u1", assignedTo: "u1" });
      const taskId = task.id;
      workstation.workflow.start(taskId, "u1");
      workstation.workflow.reject(taskId, "u1", "incorrect value");
      const t = workstation.workflow.getTask(taskId);
      assert.equal(t.state, m.REVIEW_STATES.REJECTED);
      assert.ok(t.rejections.length >= 1);
      assert.equal(t.rejections[0].reason, "incorrect value");
    });

    it("review state aggregates task, corrections, audit trail", () => {
      const docId = "doc-state";
      const task = workstation.workflow.createTask({ documentId: docId, reviewer: "u1", assignedTo: "u1" });
      workstation.workflow.start(task.id, "u1");
      workstation.correctField({
        documentId: docId,
        originalOcrVersion: "v1",
        type: "text",
        targetId: "f1",
        fieldName: "f1",
        originalValue: "a",
        correctedValue: "b",
        userId: "u1",
      });
      const state = workstation.getDocumentReviewState(docId);
      assert.ok(state.tasks.length >= 1);
      assert.ok(state.corrections.length >= 1);
      assert.ok(state.auditTrail.length >= 1);
      assert.ok(state.history.length >= 1);
    });
  });

  describe("Concurrent reviewers", () => {
    it("two reviewers can be assigned to different tasks of same document", () => {
      const docId = "doc-conc";
      const t1 = workstation.workflow.createTask({ documentId: docId, reviewer: "u1", assignedTo: "u1" });
      const t2 = workstation.workflow.createTask({ documentId: docId, reviewer: "u2", assignedTo: "u2" });
      assert.notEqual(t1.id, t2.id);
      const u1tasks = workstation.workflow.getTasksByUser("u1");
      const u2tasks = workstation.workflow.getTasksByUser("u2");
      assert.equal(u1tasks.length, 1);
      assert.equal(u2tasks.length, 1);
      assert.equal(workstation.workflow.getTasksByUser("u1")[0].id, t1.id);
      assert.equal(workstation.workflow.getTasksByUser("u2")[0].id, t2.id);
    });
  });

  describe("Audit trail", () => {
    it("logs actions with user ids", () => {
      const docId = "doc-audit";
      workstation.correctField({
        documentId: docId,
        originalOcrVersion: "v1",
        type: "text",
        targetId: "t",
        fieldName: "f",
        originalValue: "x",
        correctedValue: "y",
        userId: "user-9",
      });
      const trail = workstation.audit.getForDocument(docId);
      assert.ok(trail.length >= 1);
      assert.equal(trail[0].userId, "user-9");
      assert.equal(trail[0].action, "correction_created");
    });

    it("filter by user and action works", () => {
      const docId = "doc-audit2";
      workstation.correctField({
        documentId: docId,
        originalOcrVersion: "v1",
        type: "text",
        targetId: "t",
        fieldName: "f",
        originalValue: "x",
        correctedValue: "y",
        userId: "u1",
      });
      const all = workstation.audit.getAll({ documentId: docId });
      assert.equal(all.length, 1);
      const byUser = workstation.audit.getAll({ userId: "u1" });
      assert.equal(byUser.length, 1);
    });
  });

  describe("Viewer utilities", () => {
    it("highlights items by confidence class", () => {
      const lines = [{
        id: "l1",
        text: "Hello world",
        bbox: { x0: 0, y0: 0, x1: 100, y1: 20, pageWidth: 100, pageHeight: 50 },
        words: [
          { text: "Hello", bbox: { x0: 0, y0: 0, x1: 40, y1: 20, pageWidth: 100, pageHeight: 50 }, confidence: 0.95 },
          { text: "world", bbox: { x0: 40, y0: 0, x1: 100, y1: 20, pageWidth: 100, pageHeight: 50 }, confidence: 0.4 },
        ],
      }];
      const views = m.buildPageView(lines);
      assert.equal(views[0].items[0].class, "high");
      assert.equal(views[0].items[1].class, "low");
      const high = m.getHighlightedItems(views[0], "high");
      assert.equal(high.length, 1);
      assert.equal(high[0].text, "Hello");
    });

    it("compares texts before and after", () => {
      const cmp = m.compareTexts("line1\nline2", "line1\nline changed");
      assert.ok(cmp.changedLines.length >= 1);
      assert.equal(cmp.changedLines[0].lineIndex, 1);
      assert.equal(cmp.changedLines[0].original, "line2");
      assert.equal(cmp.changedLines[0].corrected, "line changed");
    });

    it("builds side-by-side view", () => {
      const pages = [{ pageNumber: 1, lines: [{ text: "A B", bbox: { x0: 0, y0: 0, x1: 10, y1: 10 }, words: [] }] }];
      const sbs = m.buildSideBySide(pages);
      assert.ok(sbs[0].document);
      assert.ok(sbs[0].text);
    });
  });

  describe("Review integration via workstation", () => {
    it("reviewDocument routes based on confidence and creates task for verify route", () => {
      const result = {
        documentId: "doc-routing",
        classification: { documentType: "invoice", confidence: 0.6, language: "eng" },
      };
      const r = workstation.reviewDocument(result, { userId: "u1" });
      assert.equal(r.route, "verify");
      assert.ok(r.taskId);
    });

    it("auto-accept route does not create task", () => {
      const result = {
        documentId: "doc-auto",
        classification: { documentType: "invoice", confidence: 0.95, language: "eng" },
      };
      const r = workstation.reviewDocument(result, { userId: "u1" });
      assert.equal(r.autoAccepted, true);
      assert.equal(r.taskId, null);
    });
  });
});
