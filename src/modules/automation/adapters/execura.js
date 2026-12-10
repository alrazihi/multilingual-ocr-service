/**
 * @fileoverview Execura integration adapter.
 * Execura is an enterprise document capture platform. This adapter sends
 * indexed documents + extracted metadata via Execura's document capture API.
 * @module automation/adapters/execura
 */
class ExecuraAdapter {
  constructor(opts = {}) {
    this.apiKey = opts.apiKey || null;
    this.baseUrl = opts.baseUrl || "https://api.execura.example.com/v1";
    this.organizationId = opts.organizationId || null;
    this.workflowId = opts.workflowId || null;
    this.sessionId = null;
  }

  async authenticate() {
    // Execura OAuth2 client credentials
    const res = await fetch(`${this.baseUrl}/auth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": this.apiKey || "" },
      body: JSON.stringify({ organizationId: this.organizationId }),
    });
    if (!res.ok) throw new Error(`Execura auth failed: ${res.status}`);
    const data = await res.json();
    this.sessionId = data.sessionId || data.accessToken;
    return { authenticated: true, sessionId: this.sessionId };
  }

  async submitDocument(params = {}) {
    // POST to Execura capture endpoint with document + indexed fields
    if (!this.sessionId) await this.authenticate();
    const { documentId, title, metadata, pages, classification, tags } = params;
    const body = {
      documentId,
      title,
      workflowId: this.workflowId,
      metadata: metadata || {},
      classification: classification || null,
      tags: tags || [],
      pages: pages || [],
      indexedAt: new Date().toISOString(),
    };
    const res = await fetch(`${this.baseUrl}/capture/documents`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${this.sessionId}`, "x-api-key": this.apiKey || "" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Execura submitDocument failed: ${res.status}`);
    const data = await res.json();
    return { captureId: data.captureId || data.id, success: true };
  }

  async getCaptureStatus(captureId) {
    const res = await fetch(`${this.baseUrl}/capture/documents/${captureId}/status`, {
      headers: { "Authorization": `Bearer ${this.sessionId}`, "x-api-key": this.apiKey || "" },
    });
    if (!res.ok) throw new Error(`Execura getCaptureStatus failed: ${res.status}`);
    return await res.json();
  }
}

module.exports = { ExecuraAdapter };
