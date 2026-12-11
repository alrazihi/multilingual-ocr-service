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
            <p class="text-muted small unavailable-msg">
              Documents processed: unavailable (no backend data source)
            </p>
            <p class="text-muted small unavailable-msg">
              Documents pending: unavailable (no backend data source)
            </p>
            <p class="text-muted small unavailable-msg">
              Awaiting verification: unavailable (no backend data source)
            </p>
            <p class="text-muted small unavailable-msg">
              Failed jobs: unavailable (no backend data source)
            </p>
            <p class="text-muted small unavailable-msg">
              Average processing time: unavailable (no backend data source)
            </p>
            <p class="text-muted small unavailable-msg">
              OCR accuracy: unavailable (no backend data source)
            </p>
            <p class="text-muted small unavailable-msg">
              Processing throughput: unavailable (no backend data source)
            </p>
          </div>
        </div>

        <div class="card mt-4">
          <div class="card-header">Recent Activity</div>
          <div class="card-body">
            <p class="text-muted small unavailable-msg">
              No recent activity data available from backend.
            </p>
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