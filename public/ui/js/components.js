/**
 * Design system JS components — Phase 2 reusable UI primitives.
 * Exposes a global `DS` object for the SPA shell. No framework.
 *
 * Available:
 *   DS.toast({ type, message })
 *   DS.modal({ title, body, footer, onClose })
 *   DS.drawer({ title, body, onClose })
 *   DS.tooltip({ text })
 *   DS.tabs({ tabs: [{id,label}], active })
 *   DS.pagination({ items, page, pageSize, onChange })
 */
(function (global) {
  "use strict";

  const DS = {
    toast: function ({ type = "info", message = "", duration = 4000 }) {
      const id = "toast_" + Math.random().toString(36).slice(2);
      const el = document.createElement("div");
      el.className = "toast " + (type || "info");
      el.setAttribute("role", "alert");
      el.innerHTML = "<div>" + escapeHtml(message) + "</div>";
      el.addEventListener("click", () => el.remove());
      document.body.appendChild(el);
      setTimeout(() => el.remove(), duration);
      return id;
    },
    modal: function ({ title = "", body = "", footer = null, onClose = null }) {
      return new Promise((resolve) => {
        const overlay = document.createElement("div");
        overlay.className = "overlay";
        const modal = document.createElement("div");
        modal.className = "modal";
        modal.innerHTML = "<div class=\"modal-header\"><span>" + escapeHtml(title) + "</span><button class=\"btn icon\" data-close>×</button></div>" +
          "<div class=\"modal-body\">" + body + "</div>" +
          (footer ? "<div class=\"modal-footer\">" + footer + "</div>" : "");
        overlay.appendChild(modal);
        document.body.appendChild(overlay);
        modal.addEventListener("click", (e) => { if (e.target === overlay && onClose) { onClose(); overlay.remove(); resolve(true); } });
        modal.addEventListener("click", (e) => { if (e.target && e.target.dataset && e.target.dataset.close) { if (onClose) onClose(); overlay.remove(); resolve(true); } });
        resolve(null);
      });
    },
    drawer: function ({ title = "", body = "", onClose = null }) {
      return new Promise((resolve) => {
        const drawer = document.createElement("div");
        drawer.className = "drawer";
        drawer.innerHTML = "<div class=\"drawer-header\"><span>" + escapeHtml(title) + "</span><button class=\"btn icon\" data-close>×</button></div><div class=\"drawer-body\">" + body + "</div>";
        document.body.appendChild(drawer);
        drawer.addEventListener("click", (e) => { if (e.target && e.target.dataset && e.target.dataset.close) { if (onClose) onClose(); drawer.remove(); resolve(true); } });
        resolve(null);
      });
    },
    tabs: function ({ tabs = [], active = null, onChange = null }) {
      const wrap = document.createElement("div");
      wrap.className = "tabs";
      tabs.forEach((t) => {
        const btn = document.createElement("div");
        btn.className = "tab" + (t.id === active ? " active" : "");
        btn.textContent = t.label;
        btn.dataset.tab = t.id;
        btn.addEventListener("click", () => { if (onChange) onChange(t.id); });
        wrap.appendChild(btn);
      });
      return wrap;
    },
    pagination: function ({ total, page, pageSize = 10, onChange = null }) {
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const wrap = document.createElement("div");
      wrap.className = "pagination";
      const btn = (label, disabled, onClick) => {
        const b = document.createElement("div");
        b.className = "page-btn" + (disabled ? " disabled" : "");
        b.textContent = label;
        b.disabled = disabled;
        b.addEventListener("click", () => { if (onClick && !disabled) onClick(parseInt(label, 10) - 1); });
        return b;
      };
      wrap.appendChild(btn("‹", page <= 0, null));
      for (let i = 0; i < pages; i++) {
        const b = document.createElement("div");
        b.className = "page-btn" + (i === page ? " active" : "");
        b.textContent = i + 1;
        b.addEventListener("click", () => { if (onChange) onChange(i); });
        wrap.appendChild(b);
      }
      wrap.appendChild(btn("›", page >= pages - 1, null));
      return wrap;
    }
  };

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  global.DS = DS;
})(typeof window !== "undefined" ? window : globalThis);