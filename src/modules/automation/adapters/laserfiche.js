/**
 * @fileoverview Laserfiche integration adapter.
 * Ships documents to Laserfiche via its Repository API:
 * POST /repositories/{repoId}/documents, upload content stream, apply template & tags.
 * @module automation/adapters/laserfiche
 */
class LaserficheAdapter {
  constructor(opts = {}) {
    this.repoId = opts.repoId || "default";
    this.baseUrl = opts.baseUrl || "https://localhost:8443/laserfiche";
    this.accessToken = opts.accessToken || null;
    this.sessionId = null;
  }

  async connect() {
    // Authenticate to Laserfiche OAuth2 session
    if (!this.accessToken) throw new Error("Laserfiche access token required");
    const res = await fetch(`${this.baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${this.accessToken}` },
      body: JSON.stringify({ grant_type: "client_credentials" }),
    });
    if (!res.ok) throw new Error(`Laserfiche auth failed: ${res.status}`);
    const data = await res.json();
    this.sessionId = (data && data.sessionId) || null;
    return { connected: true, sessionId: this.sessionId };
  }

  async createDocument(params = {}) {
    // POST to create a document entry in the repository
    const { parentId, title, template, metadata, contentStream } = params;
    const body = {
      parentId,
      name: title || "Untitled",
      templateName: template || null,
      metadata: metadata || {},
    };
    const res = await fetch(`${this.baseUrl}/repositories/${this.repoId}/documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${this.accessToken}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Laserfiche createDocument failed: ${res.status}`);
    const doc = await res.json();
    // Upload content stream if provided
    if (contentStream) {
      await this.uploadContent(doc.id || doc.documentId, contentStream);
    }
    return { documentId: doc.id || doc.documentId, success: true };
  }

  async uploadContent(documentId, content) {
    const res = await fetch(`${this.baseUrl}/repositories/${this.repoId}/documents/${documentId}/content`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream", "Authorization": `Bearer ${this.accessToken}` },
      body: content,
    });
    if (!res.ok) throw new Error(`Laserfiche uploadContent failed: ${res.status}`);
    return { documentId, uploaded: true };
  }

  async getDocument(documentId) {
    const res = await fetch(`${this.baseUrl}/repositories/${this.repoId}/documents/${documentId}`, {
      headers: { "Authorization": `Bearer ${this.accessToken}` },
    });
    if (!res.ok) throw new Error(`Laserfiche getDocument failed: ${res.status}`);
    return await res.json();
  }

  async applyTemplate(documentId, templateName, metadata) {
    const res = await fetch(`${this.baseUrl}/repositories/${this.repoId}/documents/${documentId}/template`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${this.accessToken}` },
      body: JSON.stringify({ templateName, metadata: metadata || {} }),
    });
    if (!res.ok) throw new Error(`Laserfiche applyTemplate failed: ${res.status}`);
    return { documentId, template: templateName, success: true };
  }
}

module.exports = { LaserficheAdapter };
