/**
 * Administration screen — live service info and operator references.
 * Uses real endpoints: GET /api, GET /health, GET /api/v1/openapi.json (link).
 */
(function (global) {
  "use strict";

  function getAPI() {
    return global.API || { get: () => Promise.reject(new Error("API not loaded")) };
  }

  async function load() {
    const root = document.getElementById("screen-root");
    if (!root) return;

    let svc = null;
    let health = null;
    let error = null;
    try { svc = await getAPI().get("/api"); } catch (err) { error = err; }
    try { health = await getAPI().get("/health"); } catch (err) { if (!error) error = err; }

    if (error && !svc) {
      root.innerHTML = `<div class="alert error"><strong>Failed to load service info:</strong> ${escapeHtml(error.message || "request failed")}</div>`;
      return;
    }

    root.innerHTML = `
      <div class="card">
        <div class="card-header flex between">
          <span><strong>Administration — Service</strong></span>
          <span class="badge ${health && health.status === "ok" ? "ok" : "warn"}">Health: ${escapeHtml((health && health.status) || "unknown")}</span>
        </div>
        <div class="card-body">
          <p><strong>Service ID:</strong> <code>${escapeHtml((svc && svc.service) || "—")}</code> <span class="small text-muted">(legacy identifier, kept for API compatibility)</span></p>
          <p><strong>Status:</strong> ${escapeHtml((svc && svc.status) || "—")}</p>
          <p><strong>Health checked:</strong> ${health && health.timestamp ? escapeHtml(new Date(health.timestamp).toLocaleString()) : "—"}</p>
          <p><strong>Max file size:</strong> ${escapeHtml((svc && svc.maxFileSize) || "—")}</p>
          <p class="small mt-2">
            <a href="/api/v1/openapi.json" target="_blank" rel="noopener">OpenAPI document (/api/v1/openapi.json)</a> ·
            <a href="/health" target="_blank" rel="noopener">/health</a> ·
            <a href="/legacy-form" target="_blank" rel="noopener">Legacy form</a> ·
            <a href="/api" target="_blank" rel="noopener">/api</a>
          </p>
        </div>
      </div>

      <div class="card mt-4">
        <div class="card-header"><strong>Key environment configuration</strong></div>
        <div class="card-body">
          <table class="table table-sm">
            <thead><tr><th>Variable</th><th>Purpose</th></tr></thead>
            <tbody>
              <tr><td><code>PORT</code></td><td>HTTP listen port (default 5000)</td></tr>
              <tr><td><code>API_KEYS</code> / <code>RBAC_ASSIGNMENTS</code></td><td>API authentication and role assignment (required in production)</td></tr>
              <tr><td><code>CORS_ORIGINS</code></td><td>Browser origin allowlist</td></tr>
              <tr><td><code>DATABASE_PATH</code> / <code>PERSISTENCE_ENABLED</code></td><td>Durable SQLite (default backend)</td></tr>
              <tr><td><code>POSTGRES_ENABLED</code> + <code>DATABASE_URL</code></td><td>Opt-in PostgreSQL backend (never selected by DATABASE_URL alone)</td></tr>
              <tr><td><code>OCR_TIMEOUT_MS</code> / <code>MAX_FILE_SIZE</code></td><td>OCR job timeout and upload size limit</td></tr>
            </tbody>
          </table>
          <p class="small text-muted">Full annotated list: <code>.env.example</code>. This screen reads values from <code>GET /api</code> and <code>GET /health</code> only; the server does not expose raw environment values.</p>
        </div>
      </div>`;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS.administration = { load };
})(typeof window !== "undefined" ? window : globalThis);
