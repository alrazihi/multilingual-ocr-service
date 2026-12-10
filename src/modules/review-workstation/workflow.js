/**
 * @fileoverview Review Workflow Engine.
 * Manages assignments, states, approvals, rejections, and history.
 * @module modules/review-workstation/workflow
 */
const { ReviewTask, ReviewRecord, ReviewAssignment, REVIEW_STATES, ROLES } = require("./models");

class WorkflowEngine {
  constructor() {
    this.tasks = new Map(); // taskId -> ReviewTask
    this.assignments = new Map(); // taskId -> ReviewAssignment[]
    this.records = new Map(); // taskId -> ReviewRecord[]
    this.docTasks = new Map(); // docId -> [taskId]
    this.userTasks = new Map(); // userId -> [taskId]
  }

  /**
   * Create a review task for a document.
   * @param {Object} data - { documentId, reviewer, assignedTo }
   * @returns {ReviewTask}
   */
  createTask(data) {
    const task = new ReviewTask(data);
    this.tasks.set(task.id, task);
    this.records.set(task.id, []);
    this.assignments.set(task.id, []);

    // Track by document
    if (!this.docTasks.has(data.documentId)) this.docTasks.set(data.documentId, []);
    this.docTasks.get(data.documentId).push(task.id);

    // Track by user
    const assignee = data.assignedTo || data.reviewer;
    if (assignee) {
      if (!this.userTasks.has(assignee)) this.userTasks.set(assignee, []);
      this.userTasks.get(assignee).push(task.id);
    }

    this._log(task.id, { action: "created", details: { documentId: data.documentId, reviewer: data.reviewer } });

    return task;
  }

  /**
   * Assign/reassign a task.
   * @param {string} taskId
   * @param {string} assignee
   * @param {string} assignmentType
   * @returns {ReviewAssignment}
   */
  assign(taskId, assignee, assignmentType = "reassign") {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error("Task not found");
    task.assignedTo = assignee;

    const assignment = new ReviewAssignment({
      taskId,
      documentId: task.documentId,
      assignee,
      assignmentType,
    });
    this.assignments.get(taskId).push(assignment);

    // Track user
    if (!this.userTasks.has(assignee)) this.userTasks.set(assignee, []);
    this.userTasks.get(assignee).push(taskId);

    this._log(taskId, { action: "assigned", details: { assignee, assignmentType } });
    return assignment;
  }

  /**
   * Start working on a task.
   * @param {string} taskId
   * @param {string} userId
   * @returns {ReviewTask}
   */
  start(taskId, userId) {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error("Task not found");
    if (task.state !== REVIEW_STATES.PENDING) throw new Error("Task not in pending state");
    task.state = REVIEW_STATES.IN_PROGRESS;
    task.assignedTo = userId;
    this._log(taskId, { action: "started", details: { reviewer: userId } });
    return task;
  }

  /**
   * Add a review note.
   * @param {string} taskId
   * @param {string} userId
   * @param {string} note
   * @returns {ReviewRecord}
   */
  addNote(taskId, userId, note) {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error("Task not found");
    task.reviewNotes.push({ userId, note, timestamp: new Date().toISOString() });
    return this._log(taskId, { action: "note", details: { note } });
  }

  /**
   * Approve a task.
   * @param {string} taskId
   * @param {string} userId
   * @returns {ReviewTask}
   */
  approve(taskId, userId) {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error("Task not found");
    task.approvals.push(userId);
    if (task.state === REVIEW_STATES.IN_PROGRESS) {
      task.state = REVIEW_STATES.APPROVED;
      task.completedAt = new Date().toISOString();
    }
    this._log(taskId, { action: "approved", details: { approver: userId } });
    return task;
  }

  /**
   * Reject a task (send back for revision).
   * @param {string} taskId
   * @param {string} userId
   * @param {string} reason
   * @returns {ReviewTask}
   */
  reject(taskId, userId, reason) {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error("Task not found");
    task.rejections.push({ userId, reason, timestamp: new Date().toISOString() });
    task.state = REVIEW_STATES.REJECTED;
    task.completedAt = new Date().toISOString();
    this._log(taskId, { action: "rejected", details: { rejecter: userId, reason } });
    return task;
  }

  /**
   * Complete a task (for verification tasks).
   * @param {string} taskId
   * @param {string} userId
   * @returns {ReviewTask}
   */
  complete(taskId, userId) {
    const task = this.tasks.get(taskId);
    if (!task) throw new Error("Task not found");
    if (task.state !== REVIEW_STATES.IN_PROGRESS) throw new Error("Task not in progress");
    task.state = REVIEW_STATES.COMPLETED;
    task.completedAt = new Date().toISOString();
    this._log(taskId, { action: "completed", details: { user: userId } });
    return task;
  }

  /**
   * Get task by ID.
   */
  getTask(taskId) {
    return this.tasks.get(taskId) || null;
  }

  /**
   * Get all tasks for a document.
   */
  getTasksByDocument(docId) {
    const ids = this.docTasks.get(docId) || [];
    return ids.map((id) => this.tasks.get(id)).filter(Boolean);
  }

  /**
   * Get tasks assigned to a user.
   */
  getTasksByUser(userId) {
    const ids = this.userTasks.get(userId) || [];
    return ids.map((id) => this.tasks.get(id)).filter(Boolean);
  }

  /**
   * Get review history for a task.
   */
  getHistory(taskId) {
    return this.records.get(taskId) || [];
  }

  /**
   * Get review history for a document.
   */
  getDocumentHistory(docId) {
    const tasks = this.getTasksByDocument(docId);
    return tasks.flatMap((t) => this.getHistory(t.id)).sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  }

  _log(taskId, entry) {
    const record = new ReviewRecord({ taskId, ...entry });
    this.records.get(taskId).push(record);
    return record;
  }
}

const workflow = new WorkflowEngine();

module.exports = { WorkflowEngine, workflow };
