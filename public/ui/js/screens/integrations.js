/**
 * Integrations screen — manages webhook endpoints.
 * Uses real backend endpoints: GET/POST /api/v1/webhooks/endpoints, POST /api/v1/webhooks/register, GET /api/v1/webhooks/endpoints/:id/deliveries.
 */
(function (global) {
  "use strict";

  let endpoints = [];

  async function load() {
    const root = document.getElementById("screen-root");
    if (!root) return;

    try {
      const res = await global.API.get("/api/v1/webhooks/endpoints");
      endpoints = res.endpoints || res || [];
    } catch (err) {
      endpoints = [];
    }

    root.innerHTML = `
      <div class="card">
        <div class="card-header flex between">
          <span><strong>Webhook Endpoints</strong></span>
          <button class="btn sm" id="regWebhookBtn">Register Endpoint</button>
        </div>
        <div class="card-body">
          ${endpoints.length === 0
            ? `<p class="text-muted small">No webhook endpoints registered.</p>`
            : `<table class="table table-sm mt-2">
                 <thead>
                   <tr><th>ID</th><th>URL</th><th>Retries</th><th>Actions</th></tr>
                 </thead>
                 <tbody>
                   ${endpoints.map((e) => `
                     <tr>
                       <td class="mono small">${escapeHtml(e.id || "—")}</td>
                       <td class="small">${escapeHtml(e.url || "—")}</td>
                       <td>${e.retries || "—"}</td>
                       <td><button class="btn sm view-deliveries" data-deliveries="${escapeHtml(e.id || "")}">Deliveries</button></td>
                     </tr>`).join("")}
                 </tbody>
               </table>`}
        </div>
      </div>
      <div id="regForm" class="card mt-4">
        <div class="card-header">Register Webhook Endpoint</div>
        <div class="card-body">
          <label class="label mb-2 block">Webhook URL</label>
          <input type="url" id="webhookUrl" class="input w-full mb-3" placeholder="https://example.com/webhook">
          <button class="btn primary sm" id="submitWebhookBtn">Register</button>
        </div>
      </div>`;

    const regBtn = document.getElementById("regWebhookBtn");
    const form = document.getElementById("regForm");
    if (regBtn && form) {
      regBtn.addEventListener("click", () => { form.style.display = form.style.display === "none" ? "" : "none"; });
      form.style.display = "none";
    }

    const submitBtn = document.getElementById("submitWebhookBtn");
    const urlInput = document.getElementById("webhookUrl");
    if (submitBtn && urlInput) {
      submitBtn.addEventListener("click", async () => {
        const url = urlInput.value.trim();
        if (!url) return;
        try {
          const res = await global.API.postJson("/api/v1/webhooks/register", { url });
          global.DS.toast({ type: "success", message: "Webhook registered: " + (res.endpoint ? res.endpoint.id : "ok") });
          load();
        } catch (err) {
          global.DS.toast({ type: "error", message: "Register failed: " + err.message });
        }
      });
    }

    root.querySelectorAll(".view-deliveries").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.deliveries;
        viewDeliveries(id);
      });
    });
  }

  async function viewDeliveries(endpointId) {
    const root = document.getElementById("screen-root");
    if (!root) return;

    try {
      const res = await global.API.get("/api/v1/webhooks/endpoints/" + encodeURIComponent(endpointId) + "/deliveries");
      const deliveries = res.deliveries || res || [];

      root.innerHTML = `
        <div class="card">
          <div class="card-header">
            <button class="btn sm" data-back>← Back</button>
            <h5 class="mb-0 inline">Deliveries — ${escapeHtml(endpointId)}</h5>
          </div>
          <div class="card-body">
            ${deliveries.length === 0
              ? `<p class="text-muted small">No delivery records.</p>`
              : `<table class="table table-sm mt-2">
                   <thead>
                     <tr><th>Event ID</th><th>Status</th><th>Attempts</th><th>Timestamp</th></tr>
                   </thead>
                   <tbody>
                     ${deliveries.map((d) => `
                       <tr>
                         <td class="mono small">${escapeHtml(d.eventId || "—")}</td>
                         <td><span class="badge ${d.status === "delivered" ? "ok" : d.status === "failed" ? "fail" : "warn"}">${escapeHtml(d.status || "unknown")}</span></td>
                         <td>${d.attempts || "—"}</td>
                         <td>${escapeHtml(d.timestamp || "—")}</td>
                       </tr>`).join("")}
                   </tbody>
                 </table>`}
          </div>
        </div>`;

      root.querySelector("[data-back]").addEventListener("click", load);
    } catch (err) {
      root.innerHTML = `
        <div class="alert error">Failed to load deliveries: ${escapeHtml(err.message)}</div>`;
    }
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  global.SCREENS = global.SCREENS || {};
  global.SCREENS.integrations = { load };
})(typeof window !== "undefined" ? window : globalThis);