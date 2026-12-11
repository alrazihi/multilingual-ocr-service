/**
 * OCR Studio screen.
 * Left: page thumbnails (from uploaded file preview; backend has no pages endpoint).
 * Center: image viewer with zoom/rotation/fit — UI-only controls; bounding boxes
 * are unavailable (no backend capability).
 * Right: extracted text (last /ocr result), language/confidence, text-endpoint toggles.
 */
(function (global) {
  "use strict";

  const state = {
    page: 0,
    zoom: 1,
    rotation: 0,
    lastResult: null,
    previewUrl: null,
  };

  function render() {
    const root = document.getElementById("screen-root");
    if (!root) return;

    root.innerHTML = `
      <div class="ocr-studio grid cols-3">
        <aside class="card">
          <div class="card-header">Pages</div>
          <div class="card-body" id="thumbs">
            <p class="text-muted small">No pages — backend has no page listing.</p>
          </div>
        </aside>

        <section class="card">
          <div class="card-header flex between">
            <span>Viewer</span>
            <span class="flex gap-2">
              <button class="btn sm" id="zoomOut">−</button>
              <button class="btn sm" id="zoomFit">Fit</button>
              <button class="btn sm" id="zoomIn">+</button>
              <button class="btn sm" id="rotate">Rotate</button>
            </span>
          </div>
          <div class="card-body" id="viewer">
            <div class="alert unavailable">
              No document loaded. Upload from the Document Inbox.
              <span class="req-contract">Requires: GET /api/v1/documents/:id/preview (image/PDF content)</span>
            </div>
            <div id="previewArea" class="mt-3">
              <img id="previewImg" alt="Document preview" style="display:none;max-width:100%" />
            </div>
            <p class="text-muted small mt-3">Bounding-box overlays: unavailable (no backend capability).</p>
          </div>
        </section>

        <aside class="card">
          <div class="card-header">Extraction</div>
          <div class="card-body">
            <div id="extractionInfo">
              <p class="text-muted small">No extraction yet — run OCR from the Inbox.</p>
            </div>

            <div class="mt-3">
              <div class="label">Text tools (real endpoints)</div>
              <label class="checkbox"><input type="checkbox" id="optNormalizeHamza"> normalizeHamza</label><br>
              <label class="checkbox"><input type="checkbox" id="optRemoveDiacritics"> removeDiacritics</label><br>
              <label class="checkbox"><input type="checkbox" id="optApplyCorrections"> applyOcrCorrections</label>
            </div>

            <div class="mt-3">
              <label class="label" for="rawText">Raw OCR text</label>
              <textarea class="textarea mono" id="rawText" rows="6"></textarea>
              <button class="btn mt-2" id="normalizeBtn">Analyze &amp; normalize</button>
            </div>

            <div id="textResult" class="mt-3">
              <p class="text-muted small">Text analysis output will appear here (from /text/arabic/analyze, /text/french/analyze).</p>
            </div>
          </div>
        </aside>
      </div>
    `;

    document.getElementById("zoomIn").addEventListener("click", () => setZoom(state.zoom + 0.25));
    document.getElementById("zoomOut").addEventListener("click", () => setZoom(Math.max(0.25, state.zoom - 0.25)));
    document.getElementById("zoomFit").addEventListener("click", () => setZoom(1));
    document.getElementById("rotate").addEventListener("click", () => setRotation((state.rotation + 90) % 360));

    document.getElementById("normalizeBtn").addEventListener("click", runTextAnalysis);
  }

  function setZoom(z) {
    state.zoom = z;
    const img = document.getElementById("previewImg");
    if (img) img.style.transform = "scale(" + z + ") rotate(" + state.rotation + "deg)";
  }
  function setRotation(r) {
    state.rotation = r;
    const img = document.getElementById("previewImg");
    if (img) img.style.transform = "scale(" + state.zoom + ") rotate(" + r + "deg)";
  }

  async function runTextAnalysis() {
    const text = document.getElementById("rawText").value || "";
    const out = document.getElementById("textResult");
    const query = {};
    if (document.getElementById("optNormalizeHamza").checked) query.normalizeHamza = "true";
    if (document.getElementById("optRemoveDiacritics").checked) query.removeDiacritics = "true";
    if (document.getElementById("optApplyCorrections").checked) query.applyOcrCorrections = "true";

    try {
      out.innerHTML = '<div class="skeleton" style="height:80px"></div>';
      // Arabic analysis endpoint (real)
      const res = await global.API.postText("/text/arabic/analyze", text, query);
      out.innerHTML = `<pre class="mono">${escapeHtml(JSON.stringify(res, null, 2))}</pre>`;
    } catch (err) {
      out.innerHTML = `<div class="alert error">${escapeHtml(err.message)}</div>`;
    }
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS.ocrStudio = { render, state };
})(typeof window !== "undefined" ? window : globalThis);