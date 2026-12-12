/**
 * Languages & Engines screen — supported OCR languages and engine surface.
 * Uses real endpoints: GET /api (supportedLanguages, endpoints), GET /health.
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
    try {
      svc = await getAPI().get("/api");
    } catch (err) {
      error = err;
    }
    try {
      health = await getAPI().get("/health");
    } catch (err) {
      if (!error) error = err;
    }

    if (error && !svc) {
      root.innerHTML = `<div class="alert error"><strong>Failed to load service info:</strong> ${escapeHtml(error.message || "request failed")}</div>`;
      return;
    }

    const languages = (svc && svc.supportedLanguages) || [];
    const endpoints = (svc && svc.endpoints) || [];

    root.innerHTML = `
      <div class="card">
        <div class="card-header flex between">
          <span><strong>Languages &amp; Engines</strong></span>
          <span class="badge ${health && health.status === "ok" ? "ok" : "warn"}">Service ${health ? escapeHtml(health.status) : "unknown"}</span>
        </div>
        <div class="card-body">
          <h6>Supported OCR languages</h6>
          <p class="small text-muted">Pass one of these values as <code>lang</code> to <code>POST /ocr</code>. Text pipelines: <code>POST /text/arabic/*</code> and <code>POST /text/french/*</code>.</p>
          <div class="flex gap-2 flex-wrap mb-3">
            ${languages.map((l) => `<span class="badge info">${escapeHtml(l)}</span>`).join("") || '<span class="text-muted small">No language data returned by GET /api.</span>'}
          </div>

          <h6>OCR / text endpoints (default entry point)</h6>
          <ul class="small">
            ${endpoints.map((e) => `<li><code>${escapeHtml(e)}</code></li>`).join("")}
          </ul>
          <p class="small text-muted">Max file size: <code>${escapeHtml((svc && svc.maxFileSize) || "unknown")}</code></p>

          <h6>Engines</h6>
          <table class="table table-sm">
            <thead><tr><th>Engine</th><th>Where it runs</th></tr></thead>
            <tbody>
              <tr><td>Tesseract.js (WASM)</td><td>Default entry point (<code>app.js</code>), in-process — used by OCR Studio / Inbox</td></tr>
              <tr><td>Native Tesseract, PaddleOCR, EasyOCR, Commercial</td><td>Modular entry point adapters (<code>app.modular.js</code>, <code>src/modules/engines/</code>) — external prerequisites not installed by default</td></tr>
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS["languages-engines"] = { load };
})(typeof window !== "undefined" ? window : globalThis);
