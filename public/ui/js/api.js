/**
 * API client for existing backend endpoints.
 * Centralized error handling, request cancellation, typed errors, loading states.
 * Only uses real backend contracts; no invented endpoints.
 */
(function (global) {
  "use strict";

  class APIError extends Error {
    constructor(message, status, path, response) {
      super(message);
      this.name = "APIError";
      this.status = status;
      this.path = path;
      this.response = response;
    }
  }

  class CancellationError extends Error {
    constructor() {
      super("Request cancelled");
      this.name = "CancellationError";
    }
  }

  const API = {
    base: "",
    _pendingRequests: new Map(),
    // Optional API key for /api/v1 endpoints (auth middleware checks x-api-key header)
    apiKey: null,

    setApiKey(key) {
      this.apiKey = key || null;
      try {
        if (typeof localStorage !== "undefined") {
          if (key) localStorage.setItem("sowftApiKey", key);
          else localStorage.removeItem("sowftApiKey");
        }
      } catch (e) { /* storage unavailable (e.g. Node tests) */ }
    },

    get(path, options = {}) {
      return this._fetch("GET", path, null, options);
    },

    postJson(path, body, options = {}) {
      return this._fetch("POST", path, body, { ...options, contentType: "application/json" });
    },

    postForm(path, formData, options = {}) {
      return this._fetch("POST", path, formData, { ...options, contentType: "multipart/form-data" });
    },

    patch(path, body, options = {}) {
      return this._fetch("PATCH", path, body, { ...options, contentType: "application/json" });
    },

    postText(path, text, query = {}, options = {}) {
      const params = new URLSearchParams(query).toString();
      const url = this.base + path + (params ? "?" + params : "");
      return this._request("POST", url, text, {
        ...options,
        contentType: "text/plain",
        bodyAsText: true,
      });
    },

    async _request(method, url, body, options = {}) {
      const controller = new AbortController();
      const requestId = Math.random().toString(36).slice(2);
      this._pendingRequests.set(requestId, controller);

      const headers = { Accept: "application/json" };
      if (options.contentType && options.contentType !== "multipart/form-data") {
        headers["Content-Type"] = options.contentType;
      }
      // Include API key header for authenticated endpoints (x-api-key)
      if (this.apiKey) {
        headers["x-api-key"] = this.apiKey;
      }

      const init = {
        method,
        headers,
        signal: controller.signal,
      };

      if (body !== null && body !== undefined) {
        if (body instanceof FormData) {
          init.body = body;
        } else if (options.bodyAsText) {
          init.body = body;
        } else {
          init.body = JSON.stringify(body);
        }
      }

      try {
        const res = await fetch(url, init);
        this._pendingRequests.delete(requestId);

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new APIError(
            errData.error || method + " " + url + " failed: " + res.status,
            res.status,
            url,
            errData
          );
        }

        const contentType = res.headers.get("content-type") || "";
        if (contentType.includes("application/json")) {
          return res.json();
        }
        return res.text();
      } catch (err) {
        this._pendingRequests.delete(requestId);
        if (err.name === "AbortError" || err instanceof CancellationError) {
          throw new CancellationError();
        }
        throw err;
      }
    },

    _fetch(method, path, body, options = {}) {
      return this._request(method, this.base + path, body, options)
        .catch((err) => {
          if (err instanceof CancellationError || err instanceof APIError) throw err;
          throw new APIError("Request failed: " + (err.message || err), 0, path, null);
        });
    },

    cancelAll() {
      this._pendingRequests.forEach((controller) => controller.abort());
      this._pendingRequests.clear();
    },

    cancelRequest() {
      this.cancelAll();
    },

    isPending() {
      return this._pendingRequests.size > 0;
    },

    pendingCount() {
      return this._pendingRequests.size;
    },
  };

  // Restore a previously saved API key for this browser (if any).
  try {
    if (typeof localStorage !== "undefined") {
      const saved = localStorage.getItem("sowftApiKey");
      if (saved) API.apiKey = saved;
    }
  } catch (e) { /* storage unavailable */ }

  global.API = API;
  global.APIError = APIError;
  global.CancellationError = CancellationError;
})(typeof window !== "undefined" ? window : globalThis);