/**
 * Classification screen — groups repository documents by docType.
 * Uses real endpoint: GET /api/v1/documents (docType assigned at registration,
 * default "document"). Grouping is computed client-side from live data.
 */
(function (global) {
  "use strict";

  function getAPI() {
    return global.API || { get: () => Promise.reject(new Error("API not loaded")) };
  }

  async function load() {
    const root = document.getElementById("screen-root");
    if (!root) return;

    let items = [];
    let error = null;
    try {
      const res = await getAPI().get("/api/v1/documents?size=100&includeArchived=true");
      items = res.items || [];
    } catch (err) {
      error = err;
    }

    if (error) {
      root.innerHTML = `
        <div class="alert error">
          <strong>Failed to load documents:</strong> ${escapeHtml(error.message || "request failed")}
          <p class="small mt-2">This screen uses <code>GET /api/v1/documents</code>. Use the <strong>API Key</strong> button in the header if your key has the <code>document:read</code> permission.</p>
        </div>`;
      return;
    }

    const groups = new Map();
    for (const d of items) {
      const type = d.docType || d.type || "document";
      if (!groups.has(type)) groups.set(type, []);
      groups.get(type).push(d);
    }

    const groupCards = [...groups.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([type, docs]) => `
        <div class="card">
          <div class="card-body text-center">
            <div class="h4 mb-0">${docs.length}</div>
            <div class="small text-muted">${escapeHtml(type)}</div>
          </div>
        </div>`)
      .join("");

    root.innerHTML = `
      <div class="card">
        <div class="card-header flex between">
          <span><strong>Document Classification</strong></span>
          <span class="badge info">${items.length} classified document${items.length === 1 ? "" : "s"}</span>
        </div>
        <div class="card-body">
          <p class="small text-muted">Classification is the <code>docType</code> assigned when a document is registered in the repository (default: <code>document</code>). Counts below are computed live from <code>GET /api/v1/documents</code>.</p>
          ${items.length === 0
            ? `<div class="alert info">No documents registered yet. Add one from the <strong>Documents</strong> screen or upload via <strong>Document Inbox</strong>.</div>`
            : `<div class="grid cols-3 mb-3" style="gap:12px">${groupCards}</div>
               <table class="table table-sm">
                 <thead><tr><th>Title</th><th>Type</th><th>Status</th><th>OCR Status</th></tr></thead>
                 <tbody>
                   ${items.map((d) => `
                     <tr>
                       <td>${escapeHtml(d.title || "—")}</td>
                       <td><span class="badge info">${escapeHtml(d.docType || d.type || "document")}</span></td>
                       <td>${escapeHtml(d.status || "—")}</td>
                       <td>${escapeHtml(d.ocrStatus || "—")}</td>
                     </tr>`).join("")}
                 </tbody>
               </table>`}
        </div>
      </div>`;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS.classification = { load };
})(typeof window !== "undefined" ? window : globalThis);
