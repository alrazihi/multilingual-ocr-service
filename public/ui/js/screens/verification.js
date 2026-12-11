/**
 * Verification Center — Human-review workstation.
 * Backend review-workstation module with HTTP endpoints now mounted at /api/v1/review-tasks.
 * Shows pending review queue with assignment, approval, rejection, corrections, and audit trail.
 */
(function (global) {
  "use strict";

  const { API } = global.API || { API: { get: () => Promise.reject(new Error("API not loaded")) } };
  const { UIStore } = global.UIStore || { UIStore: { getLastFile: () => null, getLastResult: () => null } };
  const { DS } = global.DS || { DS: { toast: () => {} } };

  function render() {
    const root = document.getElementById("screen-root");
    if (!root) return;

    const state = {
      status: "pending",
      assignedTo: null,
      documentId: null,
      loading: true,
      error: null,
      tasks: [],
      total: 0,
      selectedTask: null,
      detailLoading: false,
    };

    function fetchTasks(reset = false) {
      if (reset) state.selectedTask = null;
      state.loading = true;
      state.error = null;

      const params = new URLSearchParams({
        status: state.status || "pending",
        assignedTo: state.assignedTo || "",
        documentId: state.documentId || "",
      }).toString();

      API.get("/api/v1/review-tasks?" + params)
        .then((data) => {
          state.tasks = data.tasks || [];
          state.total = data.total || state.tasks.length;
          state.loading = false;
          rerender();
        })
        .catch((err) => {
          console.error("Failed to fetch review tasks:", err);
          state.error = err.message || "Failed to load review tasks";
          state.loading = false;
          rerender();
        });
    }

    function fetchTaskDetail(taskId) {
      state.detailLoading = true;
      state.selectedTask = null;
      rerender();

      API.get("/api/v1/review-tasks/" + encodeURIComponent(taskId))
        .then((data) => {
          state.selectedTask = data.task || {};
          state.selectedTask.history = data.history || [];
          state.detailLoading = false;
          rerender();
        })
        .catch((err) => {
          console.error("Failed to fetch task detail:", err);
          state.error = err.message || "Failed to load task detail";
          state.detailLoading = false;
          rerender();
        });
    }

    function rerender() {
      root.innerHTML = `
        <div class="verification-center grid cols-2" style="gap: 16px; min-height: 600px;">
          <!-- LEFT PANEL: Task Queue -->
          <section class="card" style="flex: 1; min-width: 0; display: flex; flex-direction: column;">
            <div class="card-header flex between">
              <span>Review Queue</span>
              <span class="badge ok">${state.tasks.length} of ${state.total}</span>
            </div>
            <div class="card-body small mb-3">
              ${renderFilters()}
            </div>
            <div class="card-body flex-auto" style="overflow: auto;">
              ${renderQueue()}
            </div>
          </section>

          <!-- RIGHT PANEL: Task Detail / Workspace -->
          <section class="card" style="flex: 1; min-width: 0; display: flex; flex-direction: column;">
            <div class="card-header flex between">
              <span>Task Details</span>
              <div class="flex gap-2">
                <button class="btn sm" id="refreshBtn" disabled>Refresh</button>
              </div>
            </div>
            <div class="card-body flex-auto" style="overflow: auto;">
              ${renderDetail()}
            </div>
          </section>
        </div>
      `;

      bindEvents();
    }

    function renderFilters() {
      return `
        <div class="row g-2">
          <div class="col-md-3">
            <label>Status</label>
            <select id="vr-status" class="form-select form-select-sm">
              <option value="pending" ${state.status === "pending" ? "selected" : ""}>Pending</option>
              <option value="in_progress" ${state.status === "in_progress" ? "selected" : ""}>In Progress</option>
              <option value="approved" ${state.status === "approved" ? "selected" : ""}>Approved</option>
              <option value="rejected" ${state.status === "rejected" ? "selected" : ""}>Rejected</option>
              <option value="completed" ${state.status === "completed" ? "selected" : ""}>Completed</option>
            </select>
          </div>
          <div class="col-md-3">
            <label>Assigned To</label>
            <input type="text" id="vr-assignedTo" class="form-control form-control-sm" placeholder="Reviewer ID" value="${escapeHtml(state.assignedTo || "")}">
          </div>
          <div class="col-md-3">
            <label>Document ID</label>
            <input type="text" id="vr-documentId" class="form-control form-control-sm" placeholder="Document ID" value="${escapeHtml(state.documentId || "")}">
          </div>
          <div class="col-md-3 d-flex align-items-end">
            <button class="btn w-100" onclick="applyFilters()">Apply</button>
          </div>
        </div>`;
    }

    function renderQueue() {
      if (state.loading) {
        return `<div class="alert info text-center">Loading review queue…</div>`;
      }
      if (state.error) {
        return `<div class="alert error"><strong>Error:</strong> ${escapeHtml(state.error)}</div>`;
      }
      if (state.tasks.length === 0) {
        return `<div class="alert info text-center">No ${state.status} review tasks found.</div>`;
      }
      return `
        <ul class="list-group list-group-flush">
          ${state.tasks.map((t) => `
            <li class="list-group-item ${state.selectedTask && state.selectedTask.id === t.id ? "active" : ""}" data-task-id="${t.id}">
              <div class="d-flex justify-content-between align-items-center">
                <div>
                  <strong>Task ${escapeHtml(t.id.slice(0, 8))}…</strong>
                  <div class="text-muted small">Document: ${escapeHtml(t.documentId || "—")}</div>
                </div>
                <span class="badge ${getStateBadge(t.state)}">${escapeHtml(t.state || "—")}</span>
              </div>
              <div class="small text-muted mt-1">
                Assigned: ${escapeHtml(t.assignedTo || t.reviewer || "—")} | Created: ${t.createdAt ? new Date(t.createdAt).toLocaleString() : "—"}
              </div>
            </li>
          `).join("")}
        </ul>`;
    }

    function getStateBadge(state) {
      if (!state) return "neutral";
      if (state === "approved") return "ok";
      if (state === "rejected") return "fail";
      if (state === "in_progress") return "info";
      if (state === "completed") return "warn";
      return "warn";
    }

    function renderDetail() {
      if (!state.selectedTask) {
        return `<div class="alert info text-center">Select a task from the queue to view details.</div>`;
      }
      const t = state.selectedTask;
      const doc = t.document || {};

      return `
        <div class="verification-detail">
          <div class="mb-3">
            <h6>Task: ${escapeHtml(t.id)}</h6>
            <div class="d-flex gap-3 flex-wrap">
              <span class="badge ${getStateBadge(t.state)}">${escapeHtml(t.state || "—")}</span>
              <span class="badge info">Document: ${escapeHtml(t.documentId || "—")}</span>
              <span class="badge neutral">Assigned: ${escapeHtml(t.assignedTo || t.reviewer || "—")}</span>
              <span class="badge neutral">Created: ${t.createdAt ? new Date(t.createdAt).toLocaleString() : "—"}</span>
            </div>
          </div>

          <div class="card mb-3">
            <div class="card-header">Document Info</div>
            <div class="card-body small">
              ${doc.id ? `
                <div><strong>Title:</strong> ${escapeHtml(doc.title || "—")}</div>
                <div><strong>Status:</strong> ${escapeHtml(doc.status || "—")}</div>
                <div><strong>Version:</strong> ${escapeHtml(doc.version || "—")}</div>
                <div><strong>OCR Status:</strong> ${escapeHtml(doc.ocrStatus || "—")}</div>
              ` : `<div class="text-muted">Document details not loaded</div>`}
            </div>
          </div>

          <div class="card mb-3">
            <div class="card-header">Workflow</div>
            <div class="card-body">
              <div class="d-flex flex-wrap gap-2">
                ${renderActionButtons(t)}
              </div>
              <div class="mt-2 small text-muted">
                Approvals: ${(t.approvals || []).length} | Rejections: ${(t.rejections || []).length}
              </div>
            </div>
          </div>

          <div class="card mb-3">
            <div class="card-header">Corrections</div>
            <div class="card-body">
              <button class="btn sm" onclick="showCorrectionModal()">Add Correction</button>
              <div class="mt-2">
                ${renderCorrections(t)}
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">Audit Trail</div>
            <div class="card-body small">
              ${renderHistory(t)}
            </div>
          </div>
        </div>`;
    }

    function renderActionButtons(t) {
      const state = t.state;
      if (state === "pending") {
        return `
          <button class="btn primary" onclick="startTask('${t.id}')">Start Review</button>
          <button class="btn" onclick="assignTask('${t.id}')">Assign</button>
        `;
      }
      if (state === "in_progress") {
        return `
          <button class="btn success" onclick="approveTask('${t.id}')">Approve</button>
          <button class="btn danger" onclick="rejectTask('${t.id}')">Reject</button>
          <button class="btn" onclick="addNote('${t.id}')">Add Note</button>
        `;
      }
      if (state === "approved" || state === "rejected" || state === "completed") {
        return `<button class="btn secondary" onclick="viewHistory('${t.id}')">View History</button>`;
      }
      return "";
    }

    function renderCorrections(t) {
      // Corrections would come from the correction store
      // For now show placeholder
      return `<div class="text-muted small">Corrections linked to this task will appear here.</div>`;
    }

    function renderHistory(t) {
      const history = t.history || [];
      if (history.length === 0) return `<div class="text-muted small">No audit entries yet.</div>`;
      return `
        <ul class="list-group list-group-flush small">
          ${history.map((h) => `
            <li class="list-group-item">
              <div class="d-flex justify-content-between">
                <span>${escapeHtml(h.action || "—")}</span>
                <span class="text-muted">${h.timestamp ? new Date(h.timestamp).toLocaleString() : "—"}</span>
              </div>
              <div class="text-muted">${escapeHtml(JSON.stringify(h.details || {}))}</div>
            </li>
          `).join("")}
        </ul>`;
    }

    function escapeHtml(s) {
      return String(s == null ? "" : s)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    function bindEvents() {
      // Queue item click
      root.querySelectorAll("[data-task-id]").forEach((item) => {
        item.addEventListener("click", () => {
          const taskId = item.dataset.taskId;
          fetchTaskDetail(taskId);
        });
      });

      // Filter form
      root.querySelectorAll("#vr-status, #vr-assignedTo, #vr-documentId").forEach((el) => {
        el.addEventListener("change", applyFilters);
      });

      // Refresh button
      const refreshBtn = document.getElementById("refreshBtn");
      if (refreshBtn) {
        refreshBtn.addEventListener("click", () => fetchTasks(true));
      }
    }

    // Expose action functions on window for inline handlers
    global.startTask = (taskId) => updateTask(taskId, { action: "start" });
    global.approveTask = (taskId) => approveTaskApi(taskId);
    global.rejectTask = (taskId) => {
      const reason = prompt("Reason for rejection:");
      if (reason) rejectTaskApi(taskId, reason);
    };
    global.addNote = (taskId) => {
      const note = prompt("Add a review note:");
      if (note) updateTask(taskId, { action: "note", note });
    };
    global.assignTask = (taskId) => {
      const assignee = prompt("Assign to (user ID):");
      if (assignee) updateTask(taskId, { action: "assign", assignedTo: assignee });
    };
    global.showCorrectionModal = () => {
      alert("Correction modal not yet implemented. Use API directly.");
    };
    global.applyFilters = () => {
      state.status = document.getElementById("vr-status")?.value || "pending";
      state.assignedTo = document.getElementById("vr-assignedTo")?.value || null;
      state.documentId = document.getElementById("vr-documentId")?.value || null;
      fetchTasks(true);
    };
    global.viewHistory = (taskId) => {
      // Just re-fetch detail to show history section
      fetchTaskDetail(taskId);
    };

    function updateTask(taskId, data) {
      const userId = global.DS?.toast ? "current-user" : "user";
      data.userId = userId;
      API.patch("/api/v1/review-tasks/" + encodeURIComponent(taskId), data)
        .then(() => {
          DS.toast({ type: "success", message: "Task updated" });
          fetchTaskDetail(taskId);
          fetchTasks(); // Refresh queue too
        })
        .catch((err) => {
          DS.toast({ type: "error", message: err.message || "Update failed" });
        });
    }

    function approveTaskApi(taskId) {
      API.postJson("/api/v1/review-tasks/" + encodeURIComponent(taskId) + "/approve", { userId: global.DS?.toast ? "current-user" : "user" })
        .then(() => {
          DS.toast({ type: "success", message: "Task approved" });
          fetchTaskDetail(taskId);
          fetchTasks();
        })
        .catch((err) => {
          DS.toast({ type: "error", message: err.message || "Approval failed" });
        });
    }

    function rejectTaskApi(taskId, reason) {
      API.postJson("/api/v1/review-tasks/" + encodeURIComponent(taskId) + "/reject", { userId: global.DS?.toast ? "current-user" : "user", reason })
        .then(() => {
          DS.toast({ type: "success", message: "Task rejected" });
          fetchTaskDetail(taskId);
          fetchTasks();
        })
        .catch((err) => {
          DS.toast({ type: "error", message: err.message || "Rejection failed" });
        });
    }

    // Initial load
    fetchTasks();
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS.verification = { render };
})(typeof window !== "undefined" ? window : globalThis);