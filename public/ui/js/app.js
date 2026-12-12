/**
 * Shell router — hash routing, sidebar navigation, theme toggle.
 * Screen registry: overview, inbox, ocr-studio, unavailable.
 */
(function (global) {
  "use strict";

  const NAV = [
    { id: "overview", label: "Overview" },
    { id: "inbox", label: "Document Inbox" },
    { id: "ocr-studio", label: "OCR Studio" },
    { id: "documents", label: "Documents" },
    { id: "pipelines", label: "Processing Pipelines" },
    { id: "verification", label: "Verification Center" },
    { id: "classification", label: "Classification" },
    { id: "languages-engines", label: "Languages & Engines" },
    { id: "analytics", label: "Analytics" },
    { id: "integrations", label: "Integrations" },
    { id: "users-permissions", label: "Users & Permissions" },
    { id: "administration", label: "Administration" },
  ];

  function currentHash() {
    return (location.hash || "#/overview").split("#")[1] || "#/overview";
  }

  function route() {
    const hash = currentHash();
    // currentHash() returns the part after '#', e.g. "/inbox" for "#/inbox".
    // Strip the leading slash (and any query), then take the first segment
    // so subpaths like "/documents/123" resolve to the documents screen.
    const id = hash.replace(/^\//, "").split("?")[0];
    const baseId = id.split("/")[0] || "overview";
    const root = document.getElementById("screen-root");
    if (!root) return;

    // Build sidebar nav
    const navEl = document.getElementById("nav");
    if (navEl) {
      navEl.innerHTML = NAV.map((n) => `
        <div class="ds-nav-item ${n.id === baseId ? "active" : ""}" data-nav="${n.id}">
          <span class="ds-nav-icon">&#9679;</span>
          <span class="ds-nav-label">${n.label}</span>
        </div>`).join("");
      navEl.querySelectorAll(".ds-nav-item").forEach((el) => {
        el.addEventListener("click", () => { location.hash = "#/" + el.dataset.nav; });
      });
    }

    // Render screen
    const screen = global.SCREENS && global.SCREENS[baseId];
    if (screen && typeof screen.load === "function") {
      screen.load().catch(() => {});
    } else if (screen && typeof screen.render === "function") {
      screen.render();
    } else if (global.SCREENS && global.SCREENS.unavailable) {
      global.SCREENS.unavailable.render(id, { note: "No backend endpoint mounted for " + id });
    } else {
      root.innerHTML = '<div class="alert error">Unknown screen</div>';
    }
  }

    function init() {
      // Theme toggle
      const themeToggle = document.getElementById("themeToggle");
      if (themeToggle) {
        themeToggle.addEventListener("click", () => {
          const html = document.documentElement;
          const next = html.getAttribute("data-theme") === "light" ? "dark" : "light";
          html.setAttribute("data-theme", next);
          themeToggle.textContent = next === "dark" ? "☾" : "☀";
        });
      }

      // Help button
      const helpBtn = document.getElementById("helpBtn");
      if (helpBtn && global.DS) {
        helpBtn.addEventListener("click", () => {
          global.DS.modal({
            title: "Enterprise OCR Workspace — Help",
            body: "<p>This is the Sowft DocuCore Enterprise Workspace.</p>" +
              "<p>Use the sidebar to navigate:</p>" +
              "<ul><li><strong>Overview</strong> — Service health and API info</li>" +
              "<li><strong>Document Inbox</strong> — Upload files for OCR processing</li>" +
              "<li><strong>OCR Studio</strong> — View results, analyze text</li>" +
              "<li><strong>Classification, Analytics, Languages &amp; Engines, Users &amp; Permissions, Administration</strong> — live backend data</li>" +
              "<li>Use the <strong>API Key</strong> button (header) or <strong>Users &amp; Permissions</strong> to set your key — Documents, Verification and Analytics need it.</li></ul>" +
              "<p>Theme: toggle via ☾/☀ button. Global search filters navigation.</p>"
          });
        });
      }

      // API key button (header) — stored in this browser, sent as x-api-key
      const apiKeyBtn = document.getElementById("apiKeyBtn");
      if (apiKeyBtn) {
        apiKeyBtn.addEventListener("click", () => {
          const current = (global.API && global.API.apiKey) || "";
          const key = prompt("Enter API key for /api/v1 endpoints (stored only in this browser; empty clears it):", current);
          if (key !== null && global.API) {
            global.API.setApiKey(key.trim());
            if (global.DS) global.DS.toast({ type: "success", message: key.trim() ? "API key saved" : "API key cleared" });
            route();
          }
        });
      }

      // User menu dropdown toggle
      const userMenu = document.getElementById("userMenu");
      if (userMenu) {
        userMenu.addEventListener("click", (e) => {
          e.stopPropagation();
          userMenu.classList.toggle("open");
          const menu = userMenu.nextElementSibling;
          if (menu) menu.classList.toggle("show");
        });
        document.addEventListener("click", () => {
          userMenu.classList.remove("open");
          const menu = userMenu.nextElementSibling;
          if (menu) menu.classList.remove("show");
        });
      }

      // Workspace select
      const ws = document.getElementById("workspaceSelect");
      if (ws) {
        ws.addEventListener("change", () => {
          global.UI && global.UI.setWorkspace(ws.value);
        });
      }

      // Global search (filters nav labels)
      const gs = document.getElementById("globalSearch");
      if (gs) {
        gs.addEventListener("input", () => {
          const q = gs.value.toLowerCase();
          document.querySelectorAll(".ds-nav-item").forEach((el) => {
            const label = el.textContent || "";
            el.style.display = label.toLowerCase().includes(q) ? "" : "none";
          });
        });
      }

      window.addEventListener("hashchange", route);
      route();
    }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  global.route = route;

  global.UI = {
    setWorkspace(ws) {
      if (global.DS) global.DS.toast({ type: "info", message: "Workspace set to " + ws + "…", duration: 3000 });
      console.log("Workspace:", ws);
    },
  };
})(typeof window !== "undefined" ? window : globalThis);