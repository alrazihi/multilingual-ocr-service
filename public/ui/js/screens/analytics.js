/**
 * Analytics screen — live aggregate counts.
 * Uses real endpoints: GET /api/v1/documents/stats, GET /api/v1/review-tasks/stats.
 * No invented metrics: accuracy/throughput figures have no backend source and are not shown.
 */
(function (global) {
  "use strict";

  function getAPI() {
    return global.API || { get: () => Promise.reject(new Error("API not loaded")) };
  }

  function countRows(obj) {
    const entries = Object.entries(obj || {});
    if (entries.length === 0) return '<tr><td colspan="2" class="text-muted">No data</td></tr>';
    return entries
      .map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`)
      .join("");
  }

  async function load() {
    const root = document.getElementById("screen-root");
    if (!root) return;

    root.innerHTML = `<div class="alert info">Loading analytics…</div>`;

    let docStats = null;
    let revStats = null;
    const errors = [];
    try {
      docStats = await getAPI().get("/api/v1/documents/stats");
    } catch (err) {
      errors.push("documents/stats: " + (err.message || err.status || "failed"));
    }
    try {
      revStats = await getAPI().get("/api/v1/review-tasks/stats");
    } catch (err) {
      errors.push("review-tasks/stats: " + (err.message || err.status || "failed"));
    }

    if (!docStats && !revStats) {
      root.innerHTML = `
        <div class="alert error">
          <strong>Analytics unavailable:</strong> ${escapeHtml(errors.join("; "))}
          <p class="small mt-2">These endpoints require an API key with <code>document:read</code> / review permissions. Use the <strong>API Key</strong> button in the header, then reload this screen.</p>
        </div>`;
      return;
    }

    root.innerHTML = `
      <div class="grid cols-3 mb-3" style="gap:12px">
        <div class="card"><div class="card-body text-center">
          <div class="h4 mb-0">${docStats ? escapeHtml(docStats.totalDocuments) : "—"}</div>
          <div class="small text-muted">Total documents</div>
        </div></div>
        <div class="card"><div class="card-body text-center">
          <div class="h4 mb-0">${revStats ? escapeHtml(revStats.pending) : "—"}</div>
          <div class="small text-muted">Review tasks pending</div>
        </div></div>
        <div class="card"><div class="card-body text-center">
          <div class="h4 mb-0">${docStats ? escapeHtml(docStats.activeLegalHolds) : "—"}</div>
          <div class="small text-muted">Active legal holds</div>
        </div></div>
      </div>

      <div class="grid cols-2" style="gap:16px">
        <div class="card">
          <div class="card-header"><strong>Documents by status</strong></div>
          <div class="card-body">
            ${docStats
              ? `<p class="small text-muted">Storage backend: <code>${escapeHtml(docStats.totalStorageBackend || "—")}</code></p>
                 <table class="table table-sm"><thead><tr><th>Status</th><th>Count</th></tr></thead>
                 <tbody>${countRows(docStats.statusCounts)}</tbody></table>`
              : `<p class="text-muted small">Not loaded — ${escapeHtml(errors[0] || "")}</p>`}
          </div>
        </div>
        <div class="card">
          <div class="card-header"><strong>Review tasks by state</strong></div>
          <div class="card-body">
            ${revStats
              ? `<p class="small text-muted">Total: <code>${escapeHtml(revStats.total)}</code></p>
                 <table class="table table-sm"><thead><tr><th>State</th><th>Count</th></tr></thead>
                 <tbody>${countRows(revStats.byState)}</tbody></table>`
              : `<p class="text-muted small">Not loaded — ${escapeHtml(errors[errors.length - 1] || "")}</p>`}
          </div>
        </div>
      </div>
      <p class="small text-muted mt-3">Source: <code>GET /api/v1/documents/stats</code> and <code>GET /api/v1/review-tasks/stats</code> (live tenant-scoped aggregates). OCR accuracy and throughput are not shown: the backend exposes no such metrics.</p>`;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS.analytics = { load };
})(typeof window !== "undefined" ? window : globalThis);
