/**
 * @fileoverview Review Tasks HTTP API Adapter.
 * Express routes for human verification workflow (task queue, assignment, approval/rejection, corrections, audit).
 * @module modules/review-workstation/http-adapter
 */
const express = require("express");
const {
  createSharedAuthMiddleware,
  rbacMiddleware,
  requirePerm,
  perms,
} = require("../../security/middleware");
const {
  workflow,
  WorkflowEngine,
  CorrectionStore,
  store: correctionStore,
  routeDocument,
  routeByConfidence,
  requiresReview,
  isAutoAcceptable,
  AuditTrail,
  audit,
  REVIEW_STATES,
  ROLES,
  buildPageView,
  buildSideBySide,
  compareTexts,
} = require("./index");

const router = express.Router();

// Auth middleware (API key or Bearer token) with RBAC
const authMiddleware = createSharedAuthMiddleware();
const rbac = rbacMiddleware();

// Route guard middleware chains
const readGuard = [authMiddleware, rbac, requirePerm(perms.REVIEW_READ)];
const assignGuard = [authMiddleware, rbac, requirePerm(perms.REVIEW_ASSIGN)];
const editGuard = [authMiddleware, rbac, requirePerm(perms.REVIEW_EDIT)];
const approveGuard = [authMiddleware, rbac, requirePerm(perms.REVIEW_APPROVE)];
const rejectGuard = [authMiddleware, rbac, requirePerm(perms.REVIEW_REJECT)];

/**
 * Helper: format a ReviewTask for API response.
 */
function formatTask(task, document = null) {
  if (!task) return null;
  return {
    id: task.id,
    documentId: task.documentId,
    reviewer: task.reviewer,
    assignedTo: task.assignedTo,
    state: task.state,
    createdAt: task.createdAt,
    completedAt: task.completedAt,
    approvals: task.approvals || [],
    rejections: task.rejections || [],
    reviewNotes: task.reviewNotes || [],
    // Optionally include embedded document info for workspace display
    ...(document ? { document: { id: document.id, title: document.title, status: document.status } } : {}),
  };
}

/**
 * GET /api/v1/review-tasks
 * List review tasks with filters: status, assignedTo, documentId, tenantId (from auth)
 */
router.get("/review-tasks", ...readGuard, async (req, res) => {
  try {
    const tenantId = req.tenantId;
    const status = req.query.status || null;
    const assignedTo = req.query.assignedTo || null;
    const documentId = req.query.documentId || null;

    let tasks = Array.from(workflow.tasks.values());

    // Tenant isolation: only return tasks for documents in this tenant
    // Workflow doesn't store tenantId on task; filtering happens in app layer via document repository
    // For now, we return all tasks (in-memory mode) - tenant filtering requires additional data layer

    // Filter by status
    if (status) {
      tasks = tasks.filter((t) => t.state === status);
    }

    // Filter by assignedTo
    if (assignedTo) {
      tasks = tasks.filter((t) => t.assignedTo === assignedTo || t.reviewer === assignedTo);
    }

    // Filter by documentId
    if (documentId) {
      tasks = tasks.filter((t) => t.documentId === documentId);
    }

    res.json({ tasks: tasks.map((t) => formatTask(t)), total: tasks.length });
  } catch (err) {
    console.error("List review-tasks error:", err.message);
    res.status(500).json({ error: "Failed to list review tasks", details: err.message });
  }
});

/**
 * GET /api/v1/review-tasks/stats
 * Get review queue statistics.
 */
router.get("/review-tasks/stats", ...readGuard, async (req, res) => {
  try {
    const tasks = Array.from(workflow.tasks.values());
    const byState = {};
    for (const task of tasks) {
      byState[task.state] = (byState[task.state] || 0) + 1;
    }

    const pending = byState[REVIEW_STATES.PENDING] || 0;
    const inProgress = byState[REVIEW_STATES.IN_PROGRESS] || 0;
    const approved = byState[REVIEW_STATES.APPROVED] || 0;
    const rejected = byState[REVIEW_STATES.REJECTED] || 0;
    const completed = byState[REVIEW_STATES.COMPLETED] || 0;

    res.json({ total: tasks.length, byState, pending, inProgress, approved, rejected, completed });
  } catch (err) {
    console.error("Review-tasks stats error:", err.message);
    res.status(500).json({ error: "Failed to get stats", details: err.message });
  }
});

/**
 * GET /api/v1/review-tasks/:id
 * Get a single review task with document details, corrections, and history.
 */
router.get("/review-tasks/:id", ...readGuard, async (req, res) => {
  try {
    const task = workflow.getTask(req.params.id);
    if (!task) return res.status(404).json({ error: "Review task not found" });

    // Get document info if available
    let document = null;
    try {
      const { DocumentRepository } = require("../document-repository");
      // NOTE: This is using the in-memory repository instance from http-adapter
      // In production, this should use a shared repository instance
      if (task.documentId) {
        const repo = require("../document-repository/http-adapter").repository;
        if (repo) {
          document = repo.getDocument(task.documentId);
        }
      }
    } catch (e) {
      // Document lookup is non-critical; continue without it
      console.warn("Failed to lookup document for task:", e.message);
    }

    const history = workflow.getHistory(task.id);

    res.json({
      task: formatTask(task, document),
      document,
      history,
    });
  } catch (err) {
    console.error("Get review-task error:", err.message);
    res.status(500).json({ error: "Failed to get review task", details: err.message });
  }
});

/**
 * POST /api/v1/review-tasks
 * Create a new review task for a document.
 * Body: { documentId, reviewer?, assignedTo? }
 */
router.post("/review-tasks", ...assignGuard, async (req, res) => {
  try {
    const { documentId, reviewer, assignedTo } = req.body || {};
    if (!documentId) return res.status(400).json({ error: "documentId required" });

    // Verify document exists (optional, for data integrity)
    try {
      const repo = require("../document-repository/http-adapter").repository;
      if (repo) {
        const doc = repo.getDocument(documentId);
        if (!doc) {
          // Allow task creation even if document lookup fails (doc may be in separate store)
          console.warn(`Document ${documentId} not found in repository during task creation`);
        }
      }
    } catch (e) {
      console.warn("Document validation skipped:", e.message);
    }

    const task = workflow.createTask({
      documentId,
      reviewer: reviewer || req.user?.sub || req.authSource,
      assignedTo: assignedTo || null,
    });

    res.status(201).json({ task: formatTask(task) });
  } catch (err) {
    console.error("Create review-task error:", err.message);
    res.status(500).json({ error: "Failed to create review task", details: err.message });
  }
});

/**
 * PATCH /api/v1/review-tasks/:id
 * Update a review task (assign, start, add note, correct, reassign).
 */
router.patch("/review-tasks/:id", ...editGuard, async (req, res) => {
  try {
    const task = workflow.getTask(req.params.id);
    if (!task) return res.status(404).json({ error: "Review task not found" });

    const { action, assignedTo, note, userId } = req.body || {};
    const actor = userId || req.user?.sub || req.authSource;

    switch (action) {
      case "assign":
      case "reassign": {
        if (!assignedTo) return res.status(400).json({ error: "assignedTo required for assignment" });
        workflow.assign(task.id, assignedTo, action);
        break;
      }
      case "start": {
        workflow.start(task.id, actor);
        break;
      }
      case "note": {
        if (!note) return res.status(400).json({ error: "note required" });
        workflow.addNote(task.id, actor, note);
        break;
      }
      case "correct": {
        const { type, targetId, fieldName, originalValue, correctedValue, reason } = req.body || {};
        if (!type || !targetId || correctedValue === undefined) {
          return res.status(400).json({ error: "type, targetId, and correctedValue required for correction" });
        }
        const correction = correctionStore.create({
          documentId: task.documentId,
          originalOcrVersion: null, // Link via document
          type,
          targetId,
          fieldName,
          originalValue,
          correctedValue,
          reason: reason || "",
          correctedBy: actor,
        });
        workflow.addNote(task.id, actor, `Correction submitted: ${correction.id}`);
        break;
      }
      default: {
        // Direct field updates (e.g., reassign to new reviewer)
        if (assignedTo) {
          workflow.assign(task.id, assignedTo, "reassign");
        } else {
          return res.status(400).json({ error: "Unsupported action. Use: assign, reassign, start, note, correct" });
        }
      }
    }

    const updatedTask = workflow.getTask(req.params.id);
    res.json({ task: formatTask(updatedTask) });
  } catch (err) {
    console.error("Update review-task error:", err.message);
    res.status(400).json({ error: err.message || "Failed to update review task" });
  }
});

/**
 * POST /api/v1/review-tasks/:id/approve
 * Approve a review task.
 */
router.post("/review-tasks/:id/approve", ...approveGuard, async (req, res) => {
  try {
    const task = workflow.getTask(req.params.id);
    if (!task) return res.status(404).json({ error: "Review task not found" });

    const userId = req.body?.userId || req.user?.sub || req.authSource;
    const approvedTask = workflow.approve(task.id, userId);

    res.json({ task: formatTask(approvedTask) });
  } catch (err) {
    console.error("Approve review-task error:", err.message);
    res.status(400).json({ error: err.message || "Failed to approve task" });
  }
});

/**
 * POST /api/v1/review-tasks/:id/reject
 * Reject a review task (send back for revision).
 */
router.post("/review-tasks/:id/reject", ...rejectGuard, async (req, res) => {
  try {
    const task = workflow.getTask(req.params.id);
    if (!task) return res.status(404).json({ error: "Review task not found" });

    const { userId, reason } = req.body || {};
    if (!reason) return res.status(400).json({ error: "reason required for rejection" });

    const actor = userId || req.user?.sub || req.authSource;
    const rejectedTask = workflow.reject(task.id, actor, reason);

    res.json({ task: formatTask(rejectedTask) });
  } catch (err) {
    console.error("Reject review-task error:", err.message);
    res.status(400).json({ error: err.message || "Failed to reject task" });
  }
});
module.exports = { router };