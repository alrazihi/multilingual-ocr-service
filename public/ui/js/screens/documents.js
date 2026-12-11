/**
 * Documents screen — Enterprise Document Repository.
 * Backend document-repository module with HTTP endpoints now mounted at /api/v1/documents.
 * Shows document list with pagination, metadata, and version management.
 */
(function (global) {
  "use strict";

  const { API } = global.API || { API: { get: () => Promise.reject(new Error("API not loaded")) } };
  const { UIStore } = global.UIStore || { UIStore: { getLastFile: () => null, getLastResult: () => null } };
  const { DS } = global.DS || { DS: { toast: () => {} } };

  function render() {
    const root = document.getElementById("screen-root");
    if (!root) return;

    // State
    const state = {
      page: 1,
      size: 20,
      search: "",
      metadataFilter: null,
      status: null,
      docType: null,
      folderId: null,
      includeArchived: false,
      loading: true,
      error: null,
      documents: [],
      total: 0,
    };

    function fetchDocuments(reset = false) {
      if (reset) state.page = 1;
      state.loading = true;
      state.error = null;

      const params = new URLSearchParams({
        page: state.page,
        size: state.size,
        search: state.search || "",
        status: state.status || "",
        docType: state.docType || "",
        folderId: state.folderId || "",
        includeArchived: state.includeArchived ? "true" : "",
      });
      // Only include metadata param if we have an active filter (backend JSON.parses it)
      if (state.metadataFilter) {
        params.set("metadata", JSON.stringify(state.metadataFilter));
      }

      const queryString = params.toString();
      API.get("/api/v1/documents?" + queryString)
        .then((data) => {
          state.documents = data.items || [];
          state.total = data.total || 0;
          state.loading = false;
          rerender();
        })
        .catch((err) => {
          console.error("Failed to fetch documents:", err);
          state.error = err.message || "Failed to load documents";
          state.loading = false;
          rerender();
        });
    }

    function rerender() {
      root.innerHTML = `
        <div class="card">
          <div class="card-header flex between">
            <span>Document Repository</span>
            <div class="flex gap-2">
              <button class="btn sm" onclick="window.dispatchEvent(new Event('docs:refresh'))">Refresh</button>
              <button class="btn sm primary" onclick="showAddDocModal()">Add Document</button>
            </div>
          </div>
          <div class="card-body p-0">
            ${renderErrorBanner()}
            ${renderTable()}
            ${renderPagination()}
            ${renderFilters()}
          </div>
        </div>
      `;

      bindEvents();
    }

    function renderErrorBanner() {
      if (state.loading) return `<div class="alert info">Loading documents…</div>`;
      if (state.error) return `<div class="alert error"><strong>Error:</strong> ${escapeHtml(state.error)}</div>`;
      if (state.total === 0 && !state.search) return `<div class="alert info">No documents found. Use "Add Document" to register a new document.</div>`;
      return "";
    }

    function renderTable() {
      if (state.documents.length === 0) {
        return `
          <div class="table-responsive">
            <table class="table table-light table-stripped small">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Status</th>
                  <th>Version</th>
                  <th>OCR Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td colspan="5" class="text-center text-muted">No documents</td>
                </tr>
              </tbody>
            </table>
          </div>`;
      }

      return `
        <div class="table-responsive">
          <table class="table table-light table-stripped small">
            <thead>
              <tr>
                <th>Title</th>
                <th>Status</th>
                <th>Version</th>
                <th>OCR Status</th>
                <th style="width: 180px;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${state.documents.map((d) => `
                <tr>
                  <td>
                    <strong>${escapeHtml(d.title || "—")}</strong>
                    <div class="text-muted small">${escapeHtml(d.path || "—")}</div>
                  </td>
                  <td>
                    <span class="badge ${getBadgeClass(d.status)}">${escapeHtml(d.status || "—")}</span>
                  </td>
                  <td>${d.version || "—"}</td>
                  <td>
                    <span class="badge ${d.ocrStatus === "indexed" ? "ok" : d.ocrStatus === "active" ? "info" : "warn"}">
                      ${escapeHtml(d.ocrStatus || "—")}
                    </span>
                  </td>
                  <td>
                    <button class="btn ds-link btn-sm" data-doc-id="${d.id}" title="View Details">📄</button>
                    <button class="btn ds-link btn-sm" data-doc-id="${d.id}" title="View Versions">📦</button>
                    <button class="btn ds-link btn-sm" data-doc-id="${d.id}" title="Verify">✓</button>
                    <button class="btn ds-link btn-sm" data-doc-id="${d.id}" title="Correct">✎</button>
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>`;
    }

    function getBadgeClass(status) {
      if (!status) return "neutral";
      if (status === "active") return "ok";
      if (status === "archived") return "warn";
      if (status === "deleted") return "fail";
      return "info";
    }

    function renderPagination() {
      if (state.total <= state.size || state.total === 0) return "";
      return `
        <nav>
          <ul class="pagination justify-content-center small">
            <li class="page-item ${state.page === 1 ? "disabled" : ""}">
              <button class="page-link" onclick="window.dispatchEvent(new Event('docs:page:prev'))">Prev</button>
            </li>
            <li class="page-item ${state.page * state.size >= state.total ? "disabled" : ""}">
              <button class="page-link" onclick="window.dispatchEvent(new Event('docs:page:next'))">Next</button>
            </li>
          </ul>
        </nav>`;
    }

    function renderFilters() {
      return `
        <div class="card mt-3">
          <div class="card-body small">
            <div class="row">
              <div class="col-md-3">
                <label>Search</label>
                <input type="text" id="docs-search" class="form-control form-control-sm" placeholder="Title, text, metadata..." value="${escapeHtml(state.search)}">
              </div>
              <div class="col-md-2">
                <label>Status</label>
                <select id="docs-status" class="form-select form-select-sm">
                  <option value="">All</option>
                  <option value="draft" ${state.status === "draft" ? "selected" : ""}>Draft</option>
                  <option value="pending_ocr" ${state.status === "pending_ocr" ? "selected" : ""}>Pending OCR</option>
                  <option value="active" ${state.status === "active" ? "selected" : ""}>Active</option>
                  <option value="archived" ${state.status === "archived" ? "selected" : ""}>Archived</option>
                  <option value="deleted" ${state.status === "deleted" ? "selected" : ""}>Deleted</option>
                </select>
              </div>
              <div class="col-md-2">
                <label>Doc Type</label>
                <select id="docs-docType" class="form-select form-select-sm">
                  <option value="">All</option>
                  <option value="document" ${state.docType === "document" ? "selected" : ""}>Document</option>
                </select>
              </div>
              <div class="col-md-2">
                <label>Include Archived</label>
                <input type="checkbox" id="docs-includeArchived" ${state.includeArchived ? "checked" : ""} class="form-check-input">
              </div>
            </div>
          </div>
        </div>`;
    }

    function escapeHtml(s) {
      return String(s == null ? "" : s)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    function bindEvents() {
      // Search input
      const searchInput = document.getElementById("docs-search");
      if (searchInput) {
        let timeoutId;
        searchInput.addEventListener("input", () => {
          clearTimeout(timeoutId);
          timeoutId = setTimeout(() => {
            state.search = searchInput.value;
            fetchDocuments(true);
          }, 300);
        });
      }

      // Status filter
      const statusSelect = document.getElementById("docs-status");
      if (statusSelect) {
        statusSelect.addEventListener("change", (e) => {
          state.status = e.target.value;
          fetchDocuments(true);
        });
      }

      // Doc type filter
      const docTypeSelect = document.getElementById("docs-docType");
      if (docTypeSelect) {
        docTypeSelect.addEventListener("change", (e) => {
          state.docType = e.target.value;
          fetchDocuments(true);
        });
      }

      // Include archived checkbox
      const includeArchived = document.getElementById("docs-includeArchived");
      if (includeArchived) {
        includeArchived.addEventListener("change", (e) => {
          state.includeArchived = e.target.checked;
          fetchDocuments(true);
        });
      }

      // Pagination nav
      const container = root.querySelector(".pagination");
      if (container) {
        container.addEventListener("click", (e) => {
          const btn = e.target.closest(".page-link");
          if (!btn) return;
          if (btn.textContent === "Prev") {
            if (state.page > 1) state.page--;
          } else {
            if (state.page * state.size < state.total) state.page++;
          }
          fetchDocuments();
        });
      }

      // Document action buttons
      root.querySelectorAll("[data-doc-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const docId = btn.dataset.docId;
          // Navigate to detail view
          location.hash = `#/documents/${docId}`;
        });
      });

      // Refresh on global event
      window.addEventListener("docs:refresh", () => fetchDocuments(true));
      window.addEventListener("docs:page:prev", () => { if (state.page > 1) state.page--; fetchDocuments(); });
      window.addEventListener("docs:page:next", () => { if (state.page * state.size < state.total) state.page++; fetchDocuments(); });
    }

    // Initial load
    fetchDocuments();
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS.documents = { render };
})(typeof window !== "undefined" ? window : globalThis);