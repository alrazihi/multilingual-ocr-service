/**
 * @fileoverview Generic Enterprise Content Management (ECM) adapter.
 * Supports CMIS, REST, file-share, and custom integrations. Config-driven
 * so new ECM platforms can be supported without code changes.
 * @module automation/adapters/ecm
 */
class EcmAdapter {
  constructor(opts = {}) {
    this.type = opts.type || "rest"; // "cmis" | "rest" | "file-share" | "custom"
    this.config = opts.config || {};
    this.session = null;
  }

  async connect() {
    switch (this.type) {
      case "cmis": return this._connectCmis();
      case "rest": return this._connectRest();
      case "file-share": return this._connectFileShare();
      case "custom": return this._connectCustom();
      default: throw new Error(`Unsupported ECM type: ${this.type}`);
    }
  }

  async _connectCmis() {
    // Placeholder for CMIS connection (uses cmis-client or similar)
    this.session = { type: "cmis", connected: true, timestamp: new Date().toISOString() };
    return this.session;
  }

  async _connectRest() {
    const { baseUrl, auth } = this.config;
    if (!baseUrl) throw new Error("ECM rest type requires config.baseUrl");
    this.session = { type: "rest", baseUrl, auth: auth || {}, connected: true, timestamp: new Date().toISOString() };
    return this.session;
  }

  async _connectFileShare() {
    const { path: sharePath } = this.config;
    if (!sharePath) throw new Error("ECM file-share type requires config.path");
    this.session = { type: "file-share", path: sharePath, connected: true, timestamp: new Date().toISOString() };
    return this.session;
  }

  async _connectCustom() {
    // Custom handler — user provides connect function
    if (!this.config.connectFn) throw new Error("ECM custom type requires config.connectFn");
    this.session = await this.config.connectFn(this.config);
    return this.session;
  }

  async createDocument(params = {}) {
    if (!this.session) await this.connect();
    const { path, name, content, metadata } = params;
    switch (this.type) {
      case "cmis": return this._createDocumentCmis(params);
      case "rest": return this._createDocumentRest(params);
      case "file-share": return this._createDocumentFileShare(params);
      case "custom": return this._createDocumentCustom(params);
      default: throw new Error(`Unsupported ECM type: ${this.type}`);
    }
  }

  async _createDocumentRest(params) {
    const { baseUrl, auth } = this.session;
    const res = await fetch(`${baseUrl}/documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(auth.header ? { [auth.header]: auth.value } : {}) },
      body: JSON.stringify({ path: params.path, name: params.name, metadata: params.metadata }),
    });
    if (!res.ok) throw new Error(`ECM REST create failed: ${res.status}`);
    const doc = await res.json();
    if (params.content) {
      await this._uploadContentRest(doc.id, params.content);
    }
    return { documentId: doc.id, success: true };
  }

  async _createDocumentFileShare(params) {
    const { path: sharePath } = this.session;
    const fs = require("fs");
    const fullPath = require("path").join(sharePath, params.path || "", params.name);
    fs.mkdirSync(require("path").dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, params.content || Buffer.from(""));
    return { documentId: fullPath, success: true };
  }

  async _createDocumentCmis(params) {
    throw new Error("CMIS createDocument not implemented — use a CMIS client library");
  }

  async _createDocumentCustom(params) {
    if (!this.config.createDocumentFn) throw new Error("ECM custom type requires config.createDocumentFn");
    return await this.config.createDocumentFn(params, this.config);
  }

  async _uploadContentRest(documentId, content) {
    const { baseUrl, auth } = this.session;
    const res = await fetch(`${baseUrl}/documents/${documentId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", ...(auth.header ? { [auth.header]: auth.value } : {}) },
      body: content,
    });
    if (!res.ok) throw new Error(`ECM REST upload failed: ${res.status}`);
    return { documentId, uploaded: true };
  }

  async getDocument(documentId) {
    if (!this.session) await this.connect();
    if (this.type === "rest") {
      const { baseUrl, auth } = this.session;
      const res = await fetch(`${baseUrl}/documents/${documentId}`, {
        headers: { ...(auth.header ? { [auth.header]: auth.value } : {}) },
      });
      if (!res.ok) throw new Error(`ECM REST get failed: ${res.status}`);
      return await res.json();
    }
    if (this.type === "file-share") {
      const fs = require("fs");
      if (!fs.existsSync(documentId)) throw new Error("File not found");
      return { id: documentId, content: fs.readFileSync(documentId) };
    }
    throw new Error(`ECM getDocument not supported for type: ${this.type}`);
  }
}

module.exports = { EcmAdapter };
