/**
 * Unavailable screen — shows when a feature has no backend data source.
 * Called by app.js for nav items without a registered screen module.
 */
(function (global) {
  "use strict";

  function renderUnavailable(screenId, contract) {
    const root = document.getElementById("screen-root");
    if (!root) return;
    const required = contract ? escapeHtml(JSON.stringify(contract, null, 2)) : "No API contract documented.";
    root.innerHTML = `
      <div class="alert unavailable">
        <strong>Feature not available in current backend</strong>
        <p>The screen <code>${escapeHtml(screenId)}</code> requires backend endpoints that are not mounted or implemented.</p>
        <details style="margin-top:8px">
          <summary>Required API contract (for future integration)</summary>
          <pre class="req-contract">${required}</pre>
        </details>
      </div>`;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS.unavailable = { render: renderUnavailable };
})(typeof window !== "undefined" ? window : globalThis);