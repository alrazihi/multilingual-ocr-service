/**
 * OCR Studio 2.0 — three-panel document workspace.
 * LEFT: Document info, pages, processing details.
 * CENTER: Original document preview (image/PDF), zoom/rotate/fit controls.
 * RIGHT: Extracted text, language/confidence, editable text, copy/export, text tools.
 * Uses real backend endpoints: /text/arabic/analyze, /text/french/analyze.
 * No bounding boxes (no backend capability).
 * Edits are local only (no correction endpoint).
 */
(function (global) {
  "use strict";

  const { UIStore } = global.UIStore || { UIStore: { getLastFile: () => null, getLastResult: () => null, getLastExtractedText: () => "", getLastLanguage: () => null, getLastConfidence: () => null } };
  const { API } = global.API || { API: { postText: () => Promise.reject(new Error("API not loaded")) } };
  const { DS } = global.DS || { DS: { toast: () => {} } };

  const state = {
    page: 0,
    zoom: 1,
    rotation: 0,
    previewObjectUrl: null,
    isPdf: false,
    extractedText: "",
    editedText: "",
    textAnalysis: null,
    textError: null,
  };

  function render() {
    const root = document.getElementById("screen-root");
    if (!root) return;

    const file = UIStore.getLastFile();
    const result = UIStore.getLastResult();

    if (result) {
      state.extractedText = result.text || "";
      state.editedText = state.extractedText;
    }

    root.innerHTML = `
      <div class="ocr-studio grid cols-3" style="gap: 16px; min-height: 600px;">
        <!-- LEFT PANEL: Document Info & Pages -->
        <aside class="card" style="max-width: 280px; flex-shrink: 0;">
          <div class="card-header flex between">
            <span>Document</span>
            <span class="badge ${file ? "ok" : "neutral"}">${file ? "Loaded" : "No file"}</span>
          </div>
          <div class="card-body" id="docInfo">
            ${renderDocInfo(file, result)}
          </div>

          <div class="card-header mt-3">Pages</div>
          <div class="card-body" id="thumbs">
            ${renderPages(file, result)}
          </div>

          <div class="card-header mt-3">Processing</div>
          <div class="card-body">
            ${renderProcessing(result)}
          </div>
        </aside>

        <!-- CENTER PANEL: Document Viewer -->
        <section class="card" style="flex: 1; min-width: 0; display: flex; flex-direction: column;">
          <div class="card-header flex between">
            <span>Viewer</span>
            <span class="flex gap-2">
              <button class="btn sm" id="zoomOut" title="Zoom out">−</button>
              <button class="btn sm" id="zoomFit" title="Fit to page">Fit</button>
              <button class="btn sm" id="zoomIn" title="Zoom in">+</button>
              <button class="btn sm" id="rotate" title="Rotate 90°">⟳</button>
            </span>
          </div>
          <div class="card-body" id="viewer" style="flex: 1; display: flex; align-items: center; justify-content: center; overflow: auto; background: var(--surface-2); position: relative;">
            ${renderViewer(file)}
          </div>
          <div class="text-muted small mt-2 text-center">Bounding-box overlays: unavailable (no backend capability).</div>
        </section>

        <!-- RIGHT PANEL: Extraction -->
        <aside class="card" style="max-width: 380px; flex-shrink: 0; display: flex; flex-direction: column;">
          <div class="card-header flex between">
            <span>Extraction</span>
            <span class="badge ${state.extractedText ? "ok" : "neutral"}">${state.extractedText ? "Ready" : "Empty"}</span>
          </div>
          <div class="card-body" style="flex: 1; overflow: auto; display: flex; flex-direction: column;">
            <div id="extractionInfo" class="mb-3">
              ${renderExtractionInfo(result)}
            </div>

            <div class="label mb-1">Language tools (real endpoints)</div>
            <div class="mb-3">
              <label class="checkbox"><input type="checkbox" id="optNormalizeHamza"> normalizeHamza</label><br>
              <label class="checkbox"><input type="checkbox" id="optRemoveDiacritics"> removeDiacritics</label><br>
              <label class="checkbox"><input type="checkbox" id="optApplyCorrections"> applyOcrCorrections</label>
            </div>

            <div class="label mb-1">Raw OCR text (read-only)</div>
            <div id="rawTextWrapper" class="mb-2">
              <textarea class="textarea mono" id="rawText" rows="5" readonly>${escapeHtml(state.extractedText || "No OCR text available — run OCR from the Inbox.")}</textarea>
            </div>

            <div class="label mb-1">Edited text (local edits only, not persisted)</div>
            <div id="editedTextWrapper" class="mb-2 flex gap-2">
              <textarea class="textarea mono" id="editedText" rows="6" style="flex: 1;">${escapeHtml(state.editedText || state.extractedText)}</textarea>
              <div style="display: flex; flex-direction: column; gap: 4px;">
                <button class="btn sm" id="copyBtn">Copy</button>
                <button class="btn sm" id="exportBtn">Export .txt</button>
              </div>
            </div>

            <button class="btn primary mb-3" id="normalizeBtn">Analyze &amp; normalize</button>

            <div class="label mb-1">Text analysis output</div>
            <div id="textResult" class="flex-auto" style="overflow: auto;">
              ${renderTextAnalysis()}
            </div>
          </div>
        </aside>
      </div>
    `;

    bindEvents();
    updateViewerTransform();
    if (file) loadPreview();
  }

  function renderDocInfo(file, result) {
    if (!file) {
      return `
        <div class="alert info">
          <strong>No document loaded</strong>
          <p>Upload a file from the <strong>Document Inbox</strong> to view it here.</p>
        </div>`;
    }
    const pages = (result && result.pages) ? result.pages : (file.name.toLowerCase().endsWith(".pdf") ? "1 (PDF)" : "1 (image)");
    return `
      <div class="mb-2"><strong>File:</strong> ${escapeHtml(file.name)}</div>
      <div class="mb-2 small"><strong>Type:</strong> ${escapeHtml(file.type || "unknown")}</div>
      <div class="mb-2 small"><strong>Size:</strong> ${(file.size / 1024).toFixed(1)} KB</div>
      <div class="mb-2 small"><strong>Pages:</strong> ${pages}</div>
    `;
  }

  function renderPages(file, result) {
    if (!file) {
      return `<p class="text-muted small">No document loaded.</p>`;
    }
    const isPdf = file.name.toLowerCase().endsWith(".pdf");
    if (isPdf) {
      return `
        <p class="text-muted small">PDF page thumbnails: unavailable (no backend page rendering).</p>
        <div class="d-flex gap-2 mt-2">
          <button class="btn sm" data-page="0">Page 1</button>
          <button class="btn sm disabled" disabled>+</button>
        </div>`;
    }
    return `
      <div class="d-flex justify-content-center">
        <div class="d-flex gap-1">
          <button class="btn sm active" data-page="0">Page 1</button>
        </div>
      </div>
      <p class="text-muted small mt-2">Single-page image. Multi-page support requires backend capability.</p>`;
  }

  function renderProcessing(result) {
    if (!result) {
      return `<p class="text-muted small">No processing info available.</p>`;
    }
    const conf = typeof result.confidence === "number" ? result.confidence.toFixed(1) + "%" : "—";
    const dir = result.direction || "ltr";
    return `
      <div class="mb-1"><strong>Language:</strong> ${escapeHtml(result.language || "—")}</div>
      <div class="mb-1"><strong>Confidence:</strong> ${conf}</div>
      <div class="mb-1"><strong>Direction:</strong> ${dir === "rtl" ? "RTL (Arabic)" : "LTR"}</div>
      <div class="mb-1"><strong>Contains Arabic:</strong> ${result.containsArabic ? "Yes" : "No"}</div>
      <div class="small"><strong>Warning:</strong> ${result.warning ? result.warningMessage || "Yes" : "No"}</div>
    `;
  }

  function renderExtractionInfo(result) {
    if (!result) {
      return `<p class="text-muted small">No extraction yet — run OCR from the Inbox.</p>`;
    }
    const conf = typeof result.confidence === "number" ? result.confidence.toFixed(1) + "%" : "—";
    const dir = result.direction === "rtl" ? "RTL" : "LTR";
    return `
      <div class="d-flex gap-3 flex-wrap">
        <span class="badge ok">Language: ${escapeHtml(result.language || "—")}</span>
        <span class="badge info">Confidence: ${conf}</span>
        <span class="badge ${result.containsArabic ? "warn" : "neutral"}">${dir}</span>
        <span class="badge ${result.warning ? "fail" : "ok"}">${result.warning ? "Low confidence" : "OK"}</span>
      </div>`;
  }

  function renderViewer(file) {
    if (!file) {
      return `
        <div class="alert info" style="max-width: 100%;">
          <strong>No document preview</strong>
          <p>Upload a file from the <strong>Document Inbox</strong> to view it here.</p>
        </div>`;
    }
    const isPdf = file.name.toLowerCase().endsWith(".pdf");
    if (isPdf) {
      return `
        <iframe id="previewPdf" src="about:blank" style="width: 100%; height: 100%; min-height: 400px; border: 1px solid var(--border); border-radius: var(--radius-sm);" title="PDF preview"></iframe>`;
    }
    return `
      <img id="previewImg" alt="Document preview" style="display: block; max-width: 100%; height: auto; transform-origin: center center;" />`;
  }

  function renderTextAnalysis() {
    if (state.textError) {
      return `<div class="alert error">${escapeHtml(state.textError)}</div>`;
    }
    if (state.textAnalysis) {
      return `<pre class="mono small" style="white-space: pre-wrap;">${escapeHtml(JSON.stringify(state.textAnalysis, null, 2))}</pre>`;
    }
    return `<p class="text-muted small">Click "Analyze &amp; normalize" to run text analysis on the edited text.</p>`;
  }

  function bindEvents() {
    document.getElementById("zoomIn").addEventListener("click", () => setZoom(state.zoom + 0.25));
    document.getElementById("zoomOut").addEventListener("click", () => setZoom(Math.max(0.25, state.zoom - 0.25)));
    document.getElementById("zoomFit").addEventListener("click", () => setZoom(1));
    document.getElementById("rotate").addEventListener("click", () => setRotation((state.rotation + 90) % 360));

    document.getElementById("editedText").addEventListener("input", (e) => {
      state.editedText = e.target.value;
    });

    document.getElementById("copyBtn").addEventListener("click", copyEditedText);
    document.getElementById("exportBtn").addEventListener("click", exportEditedText);
    document.getElementById("normalizeBtn").addEventListener("click", runTextAnalysis);

    document.querySelectorAll("[data-page]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.page = parseInt(btn.dataset.page, 10);
        document.querySelectorAll("[data-page]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
      });
    });
  }

  function setZoom(z) {
    state.zoom = z;
    updateViewerTransform();
  }
  function setRotation(r) {
    state.rotation = r;
    updateViewerTransform();
  }
  function updateViewerTransform() {
    const img = document.getElementById("previewImg");
    if (img) {
      img.style.transform = `scale(${state.zoom}) rotate(${state.rotation}deg)`;
    }
  }

  function loadPreview() {
    const file = UIStore.getLastFile();
    if (!file) return;

    state.isPdf = file.name.toLowerCase().endsWith(".pdf");

    if (state.previewObjectUrl) {
      URL.revokeObjectURL(state.previewObjectUrl);
    }

    if (state.isPdf) {
      const iframe = document.getElementById("previewPdf");
      if (iframe) {
        state.previewObjectUrl = URL.createObjectURL(file);
        iframe.src = state.previewObjectUrl;
      }
    } else {
      const img = document.getElementById("previewImg");
      if (img) {
        state.previewObjectUrl = URL.createObjectURL(file);
        img.src = state.previewObjectUrl;
        img.style.display = "block";
        // Reset zoom/rotation on new image
        state.zoom = 1;
        state.rotation = 0;
        updateViewerTransform();
      }
    }
  }

  function copyEditedText() {
    const text = document.getElementById("editedText").value || state.editedText;
    navigator.clipboard.writeText(text).then(() => {
      DS.toast({ type: "success", message: "Edited text copied to clipboard" });
    }).catch(() => {
      DS.toast({ type: "error", message: "Copy failed" });
    });
  }

  function exportEditedText() {
    const text = document.getElementById("editedText").value || state.editedText;
    if (!text.trim()) {
      DS.toast({ type: "warn", message: "No text to export" });
      return;
    }
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ocr-edited-text.txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    DS.toast({ type: "success", message: "Exported as ocr-edited-text.txt" });
  }

  async function runTextAnalysis() {
    const text = document.getElementById("editedText").value || state.editedText || state.extractedText;
    if (!text.trim()) {
      state.textError = "No text to analyze";
      rerenderTextResult();
      return;
    }
    state.textError = null;
    state.textAnalysis = null;
    rerenderTextResult();

    const out = document.getElementById("textResult");
    out.innerHTML = '<div class="skeleton" style="height: 80px;"></div>';

    const query = {};
    if (document.getElementById("optNormalizeHamza").checked) query.normalizeHamza = "true";
    if (document.getElementById("optRemoveDiacritics").checked) query.removeDiacritics = "true";
    if (document.getElementById("optApplyCorrections").checked) query.applyOcrCorrections = "true";

    try {
      // Use Arabic analysis endpoint (real)
      const res = await API.postText("/text/arabic/analyze", text, query);
      state.textAnalysis = res;
    } catch (err) {
      if (err.name === "CancellationError") return;
      state.textError = err.message || "Analysis failed";
    }
    rerenderTextResult();
  }

  function rerenderTextResult() {
    const out = document.getElementById("textResult");
    if (!out) return;
    if (state.textError) {
      out.innerHTML = `<div class="alert error">${escapeHtml(state.textError)}</div>`;
    } else if (state.textAnalysis) {
      out.innerHTML = `<pre class="mono small" style="white-space: pre-wrap;">${escapeHtml(JSON.stringify(state.textAnalysis, null, 2))}</pre>`;
    } else {
      out.innerHTML = `<p class="text-muted small">Click "Analyze &amp; normalize" to run text analysis on the edited text.</p>`;
    }
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS["ocr-studio"] = { render, state };
})(typeof window !== "undefined" ? window : globalThis);