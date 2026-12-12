/**
 * Users & Permissions screen — API key management for this browser and the
 * server-side RBAC model. Keys/roles are provisioned on the server via the
 * API_KEYS and RBAC_ASSIGNMENTS environment variables (restart required);
 * there is no user-administration endpoint, and none is invented here.
 */
(function (global) {
  "use strict";

  function getAPI() {
    return global.API || { get: () => Promise.reject(new Error("API not loaded")), setApiKey: () => {} };
  }

  async function load() {
    const root = document.getElementById("screen-root");
    if (!root) return;

    const currentKey = (global.API && global.API.apiKey) || "";

    root.innerHTML = `
      <div class="card">
        <div class="card-header"><strong>API Key (this browser)</strong></div>
        <div class="card-body">
          <p class="small text-muted">Sent as the <code>x-api-key</code> header to <code>/api/v1/*</code>. Stored only in this browser's local storage. Leave empty to clear.</p>
          <div class="flex gap-2">
            <input type="password" id="up-apiKeyInput" class="input" style="flex:1" placeholder="Paste API key" value="${escapeHtml(currentKey)}" autocomplete="off">
            <button class="btn primary sm" id="up-saveKeyBtn">Save Key</button>
            <button class="btn sm" id="up-testKeyBtn">Test Key</button>
          </div>
          <div id="up-testResult" class="small mt-2"></div>
        </div>
      </div>

      <div class="card mt-4">
        <div class="card-header"><strong>Server RBAC model (deny-by-default)</strong></div>
        <div class="card-body">
          <table class="table table-sm">
            <thead><tr><th>Role</th><th>Permissions</th></tr></thead>
            <tbody>
              <tr><td><code>admin</code></td><td>All permissions</td></tr>
              <tr><td><code>approver</code></td><td><code>review:read</code>, <code>review:edit</code>, <code>review:approve</code>, <code>review:reject</code></td></tr>
              <tr><td><code>reviewer</code></td><td><code>review:read</code>, <code>review:edit</code></td></tr>
              <tr><td><code>reader</code></td><td><code>document:read</code></td></tr>
            </tbody>
          </table>
          <p class="small text-muted">Provisioned server-side via <code>API_KEYS</code> (comma-separated keys) and <code>RBAC_ASSIGNMENTS</code> (<code>principalId=role</code> pairs), e.g. <code>RBAC_ASSIGNMENTS=mykey=admin</code>. Deny-by-default: a key without a role assignment authenticates but is granted no permissions. Changing assignments requires a server restart.</p>
        </div>
      </div>`;

    const input = root.querySelector("#up-apiKeyInput");
    const result = root.querySelector("#up-testResult");

    root.querySelector("#up-saveKeyBtn").addEventListener("click", () => {
      getAPI().setApiKey(input.value.trim());
      if (global.DS) global.DS.toast({ type: "success", message: input.value.trim() ? "API key saved in this browser" : "API key cleared" });
    });

    root.querySelector("#up-testKeyBtn").addEventListener("click", async () => {
      getAPI().setApiKey(input.value.trim());
      result.innerHTML = `<span class="text-muted">Testing key against GET /api/v1/documents …</span>`;
      try {
        await getAPI().get("/api/v1/documents?size=1");
        result.innerHTML = `<span class="badge ok">Key accepted</span> <span class="small">document:read granted for this key.</span>`;
      } catch (err) {
        result.innerHTML = `<span class="badge fail">Key rejected / insufficient permission</span> <span class="small">${escapeHtml(err.message || "")} — check the key and its RBAC_ASSIGNMENTS role on the server.</span>`;
      }
    });
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS["users-permissions"] = { load };
})(typeof window !== "undefined" ? window : globalThis);
