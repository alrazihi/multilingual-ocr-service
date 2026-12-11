/**
 * Inbox screen — drag-and-drop uploads to POST /ocr and POST /ocr/batch.
 * Shows upload progress, validation errors, OCR results.
 * Stores last result in UIStore for cross-screen access.
 */
(function (global) {
  "use strict";

  const { UIStore } = global.UIStore || { UIStore: { setLastResult: () => {}, getLastResult: () => {} } };

  const state = {
    files: [],
    results: [],
    totals: { processed: 0 },
    loading: false,
  };

  function render() {
    const root = document.getElementById("screen-root");
    if (!root) return;

    root.innerHTML = `
      <div class="card">
        <div class="card-header">Document Inbox</div>
        <div class="card-body">
          <div id="dropZone" class="drop-zone">
            <p class="mb-2">Drag &amp; drop files here, or click to browse</p>
            <input type="file" id="fileInput" multiple class="d-none" accept=".png,.jpg,.jpeg,.tiff,.bmp,.pdf">
            <label class="btn btn-primary" for="fileInput">Select files</label>
          </div>
          <div id="inboxFiles" class="mt-4"></div>
        </div>
      </div>
    `;

    const dropZone = document.getElementById("dropZone");
    const fileInput = document.getElementById("fileInput");
    dropZone.addEventListener("dragover", (e) => { e.preventDefault(); dropZone.classList.add("drag-active"); });
    dropZone.addEventListener("dragleave", () => dropZone.classList.remove("drag-active"));
    dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropZone.classList.remove("drag-active");
      state.files = Array.from(e.dataTransfer.files);
      renderFiles();
      uploadAll();
    });
    fileInput.addEventListener("change", () => {
      state.files = Array.from(fileInput.files);
      renderFiles();
      uploadAll();
    });
  }

  function renderFiles() {
    const container = document.getElementById("inboxFiles");
    if (!container) return;
    if (!state.files.length) {
      container.innerHTML = '<p class="text-muted small">No files selected</p>';
      return;
    }
    container.innerHTML = state.files.map((f, i) => `
      <div class="d-flex justify-content-between align-items-center py-2 border-bottom">
        <span>${escapeHtml(f.name)} <span class="text-muted small">${(f.size / 1024).toFixed(1)} KB</span></span>
        <span id="file-status-${i}">pending</span>
      </div>
    `).join("");
  }

  async function uploadAll() {
    if (!state.files.length) return;
    state.results = [];
    state.loading = true;

    // Single file: use /ocr for precision
    if (state.files.length === 1) {
      const fd = new FormData();
      fd.append("file", state.files[0]);
      const status = document.getElementById("file-status-0");
      status.textContent = "uploading…";
      try {
        const res = await fetch("/ocr", { method: "POST", body: fd });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "OCR failed (" + res.status + ")");
        status.textContent = "done";
        status.className = "badge ok";
        state.results.push({ file: state.files[0].name, ...data });

        // Store in UIStore for cross-screen access
        UIStore.setLastFile(state.files[0]);
        UIStore.setLastResult(data);

        state.totals.processed = 1;
      } catch (err) {
        status.textContent = "error";
        status.className = "badge fail";
        state.results.push({ file: state.files[0].name, error: err.message });
      }
    } else {
      // Multiple: use /ocr/batch (max 10)
      const fd = new FormData();
      state.files.forEach((f) => fd.append("files", f));
      state.files.forEach((f, i) => { const s = document.getElementById("file-status-" + i); if (s) s.textContent = "uploading…"; });
      try {
        const res = await fetch("/ocr/batch", { method: "POST", body: fd });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Batch failed (" + res.status + ")");
        state.results = data.results || [];
        state.totals.processed = data.processed || state.results.length;
        state.results.forEach((r, i) => {
          const s = document.getElementById("file-status-" + i);
          if (s) {
            s.textContent = r.error ? "error" : "done";
            s.className = r.error ? "badge fail" : "badge ok";
          }
        });
        // Store single result if only one file, or last result from batch
        if (data.results && data.results.length > 0) {
          UIStore.setLastFile(state.files[state.files.length - 1]);
          UIStore.setLastResult(data.results[data.results.length - 1]);
        }
      } catch (err) {
        state.files.forEach((f, i) => {
          const s = document.getElementById("file-status-" + i);
          if (s) { s.textContent = "error"; s.className = "badge fail"; }
        });
        state.results.push({ file: state.files[0].name, error: err.message });
      }
    }
    state.loading = false;
    renderResults();
  }

  function renderResults() {
    const container = document.getElementById("inboxFiles");
    if (!container) return;
    container.innerHTML += `
      <div class="card mt-4">
        <div class="card-header">Results (${state.results.length})</div>
        <div class="card-body">
          ${state.results.map((r) => r.error
            ? `<div class="alert alert-error mb-2">${escapeHtml(r.file)}: ${escapeHtml(r.error)}</div>`
            : `<pre class="mono">${escapeHtml(JSON.stringify(r, null, 2))}</pre>`
          ).join("")}
        </div>
      </div>`;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS.inbox = { render, state };
})(typeof window !== "undefined" ? window : globalThis);