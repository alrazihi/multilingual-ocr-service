/**
 * API client for the existing backend endpoints.
 * Only uses real backend contracts; no invented endpoints.
 */
(function (global) {
  "use strict";

  const API = {
    base: "",

    async get(path) {
      const res = await fetch(this.base + path, { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error("GET " + path + " failed: " + res.status);
      return res.json();
    },
    async postJson(path, body) {
      const res = await fetch(this.base + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("POST " + path + " failed: " + res.status);
      return res.json();
    },
    async postForm(path, formData) {
      const res = await fetch(this.base + path, { method: "POST", body: formData });
      return res.json().then((data) => ({ ok: res.ok, status: res.status, data })).catch(() => ({ ok: res.ok, status: res.status, data: null }));
    },
    async postText(path, text, query = {}) {
      const params = new URLSearchParams(query).toString();
      const url = this.base + path + (params ? "?" + params : "");
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: text,
      });
      if (!res.ok) throw new Error("POST " + path + " failed: " + res.status);
      return res.json();
    },
  };

  global.API = API; // postTextRaw no longer needed
})();