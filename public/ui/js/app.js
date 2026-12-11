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
    const id = hash.replace("#/", "").split("?")[0];
    const root = document.getElementById("screen-root");
    if (!root) return;

    // Build sidebar nav
    const navEl = document.getElementById("nav");
    if (navEl) {
      navEl.innerHTML = NAV.map((n) => `
        <div class="ds-nav-item ${n.id === id ? "active" : ""}" data-nav="${n.id}">
          <span class="ds-nav-icon">&#9679;</span>
          <span class="ds-nav-label">${n.label}</span>
        </div>`).join("");
      navEl.querySelectorAll(".ds-nav-item").forEach((el) => {
        el.addEventListener("click", () => { location.hash = "#/" + el.dataset.nav; });
      });
    }

    // Render screen
    const screen = global.SCREENS && global.SCREENS[id];
    if (screen && typeof screen.render === "function") {
      if (typeof screen.load === "function") { screen.load().catch(() => {}); }
      else { screen.render(); }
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
            body: "<p>This is the Multilingual OCR Service Enterprise Workspace.</p>" +
              "<p>Use the sidebar to navigate:</p>" +
              "<ul><li><strong>Overview</strong> — Service health and API info</li>" +
              "<li><strong>Document Inbox</strong> — Upload files for OCR processing</li>" +
              "<li><strong>OCR Studio</strong> — View results, analyze text</li>" +
              "<li>Other screens require additional backend endpoints</li></ul>" +
              "<p>Theme: toggle via ☾/☀ button. Global search filters navigation.</p>"
          });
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