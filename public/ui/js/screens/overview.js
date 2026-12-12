/**
 * Overview screen — dash-like dashboard.
 * Uses: GET /health, GET /api, GET /api/v1/health
 * All other stats are marked "unavailable (no backend data source)".
 */
(function (global) {
  "use strict";

  const api = global.API;

  async function load() {
    try {
      // Service info
      const h = await api.get("/health");
      const svc = await api.get("/api");
      const v1 = await api.get("/api/v1/health");

      // Optional live aggregates (need an API key with the relevant permissions)
      let docStats = null;
      let revStats = null;
      let recentDocs = [];
      try { docStats = await api.get("/api/v1/documents/stats"); } catch (e) { /* no key / no permission */ }
      try { revStats = await api.get("/api/v1/review-tasks/stats"); } catch (e) { /* no key / no permission */ }
      try { recentDocs = (await api.get("/api/v1/documents?size=5")).items || []; } catch (e) { /* no key / no permission */ }

      const root = document.getElementById("screen-root");
      if (!root) return;

      root.innerHTML = `
        <div class="card">
          <div class="card-header">
            <h5 class="mb-0">Service Status</h5>
          </div>
          <div class="card-body">
            <p><strong>Mode:</strong> ${h.status || "unknown"} (${v1.mode || "legacy"})</p>
            <p><strong>Since:</strong> ${new Date(h.timestamp).toLocaleString()}</p>
            <p><strong>Health:</strong> ${h.status === "ok" ? "Operational" : "Degraded"}</p>
          </div>
        </div>

        <div class="card mt-4">
          <div class="card-header">${escapeHtml(svc.service)}</div>
          <div class="card-body">
            <p><strong>API version:</strong> ${svc.version || "v0"}</p>
            <p><strong>Endpoints:</strong> ${svc.endpoints ? svc.endpoints.join(", ") : "unknown"}</p>
            <p><strong>Languages:</strong> ${svc.supportedLanguages ? svc.supportedLanguages.join(", ") : "unknown"}</p>
            <p><strong>Max file size:</strong> ${svc.maxFileSize || "unknown"}</p>
          </div>
        </div>

        <div class="card mt-4">
          <div class="card-header">Processing Metrics</div>
          <div class="card-body">
            ${docStats || revStats ? `
            <p><strong>Documents processed:</strong> ${docStats ? escapeHtml(docStats.totalDocuments) : "—"}</p>
            <p><strong>Awaiting verification:</strong> ${revStats ? escapeHtml(revStats.pending) : "—"}</p>
            <p><strong>Review in progress:</strong> ${revStats ? escapeHtml(revStats.inProgress) : "—"}</p>
            <p><strong>Active legal holds:</strong> ${docStats ? escapeHtml(docStats.activeLegalHolds) : "—"}</p>` : `
            <p class="text-muted small">Live metrics need an API key — use the <strong>API Key</strong> button in the header (key needs <code>document:read</code> / review permissions).</p>`}
            <p class="text-muted small unavailable-msg mt-2">
              Failed jobs, average processing time, OCR accuracy and throughput: unavailable (no backend data source)
            </p>
          </div>
        </div>

        <div class="card mt-4">
          <div class="card-header">Recent Activity</div>
          <div class="card-body">
            ${recentDocs.length > 0 ? `
            <ul class="list-group list-group-flush small">
              ${recentDocs.map((d) => `
                <li class="list-group-item">
                  ${escapeHtml(d.title || "Untitled")}
                  <span class="badge info">${escapeHtml(d.status || "—")}</span>
                  <span class="text-muted">${escapeHtml(d.docType || "document")}</span>
                </li>`).join("")}
            </ul>` : docStats ? `
            <p class="text-muted small">No documents registered yet.</p>` : `
            <p class="text-muted small unavailable-msg">
              No recent activity data available from backend.
            </p>`}
          </div>
        </div>

        <div class="card mt-4">
          <div class="card-header">Engine / Worker Health</div>
          <div class="card-body">
            <p class="text-muted small unavailable-msg">
              Engine health: unavailable (no backend data source)
            </p>
            <p class="text-muted small unavailable-msg">
              Worker health: unavailable (no backend data source)
            </p>
          </div>
        </div>
      `;
    } catch (err) {
      document.getElementById("screen-root").innerHTML = `
        <div class="alert alert-error">${escapeHtml(err.message || "Overview load failed")}</div>`;
    }
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS.overview = { load };
})(typeof window !== "undefined" ? window : globalThis);