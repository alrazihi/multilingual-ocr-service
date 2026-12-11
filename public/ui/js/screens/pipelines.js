/**
 * Pipelines screen — lists registered processing pipelines.
 * Fetches from /api/v1/pipelines (mounted in modular app).
 * Shows pipeline steps, status, and execution options.
 */
(function (global) {
  "use strict";

  let pipelines = [];

  async function load() {
    try {
      const res = await global.API.get("/api/v1/pipelines");
      pipelines = res.pipelines || [];
    } catch (err) {
      // Fallback: keep existing pipelines if any, or mark unavailable
      pipelines = [];
    }

    const root = document.getElementById("screen-root");
    if (!root) return;

    if (pipelines.length === 0) {
      root.innerHTML = `
        <div class="alert unavailable">
          <strong>No pipelines registered</strong>
          <p>Pipelines are defined and managed via the automation platform.</p>
          <p>Use the automation platform API (<code>/api/v1/pipelines</code>) to register pipeline definitions.</p>
        </div>`;
      return;
    }

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h5 class="mb-0">Processing Pipelines</h5>
        </div>
        <div class="card-body">
          <div class="table-responsive">
            <table class="table table-sm">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Name</th>
                  <th>Status</th>
                  <th>Steps</th>
                  <th>Version</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                ${pipelines.map((p, i) => `
                  <tr>
                    <td>${i + 1}</td>
                    <td>${escapeHtml(p.name || "unnamed")}</td>
                    <td><span class="badge ${p.status === "active" ? "ok" : p.status === "archived" ? "neutral" : "warn"}">${escapeHtml(p.status || "unknown")}</span></td>
                    <td>${(p.steps || []).length} step${(p.steps || []).length !== 1 ? "s" : ""}</td>
                    <td>${escapeHtml(p.version || "—")}</td>
                    <td>
                      <button class="btn sm" data-pipeline-id="${p.id}" class="view-pipeline-btn">View</button>
                    </td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>`;

      // Attach view button handlers
      root.querySelectorAll(".view-pipeline-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const pid = btn.dataset.pipelineId;
          viewPipeline(pid);
        });
      });
    } catch (err) {
      root.innerHTML = `
        <div class="alert error">Failed to load pipelines: ${escapeHtml(err.message)}</div>`;
    }
  }

  function viewPipeline(pipelineId) {
    const pipe = pipelines.find((p) => p.id === pipelineId);
    if (!pipe) return;

    const root = document.getElementById("screen-root");
    if (!root) return;

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h5 class="mb-0">Pipeline: ${escapeHtml(pipe.name || "unnamed")}</h5>
        </div>
        <div class="card-body">
          <p><strong>ID:</strong> ${escapeHtml(pipe.id || "—")}</p>
          <p><strong>Status:</strong> <span class="badge ${pipe.status === "active" ? "ok" : pipe.status === "archived" ? "neutral" : "warn"}">${escapeHtml(pipe.status || "unknown")}</span></p>
          <p><strong>Version:</strong> ${escapeHtml(pipe.version || "—")}</p>
          <p><strong>Steps:</strong> ${(pipe.steps || []).map((s, i) => `<div class="mb-1 small"><strong>Step ${i + 1}:</strong> ${escapeHtml(s || "—")}</div>`).join("")}</p>
          <p><strong>Triggers:</strong> ${(pipe.triggers || []).length > 0 ? (pipe.triggers.map((t) => escapeHtml(t.type || "—")).join(", ")) : "none"}</p>
          <button class="btn" data-back>← Back to list</button>
        </div>
      </div>`;

      root.querySelector("[data-back]").addEventListener("click", load);
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS.pipelines = { load };
})(typeof window !== "undefined" ? window : globalThis);