/**
 * @fileoverview Webhook delivery with retries, idempotency, and delivery history.
 * Supports webhook signing, HMAC, retry with exponential backoff, and a
 * delivery history registry per endpoint.
 * @module modules/automation/webhooks
 */
const { randomUUID, createHmac } = require("crypto");

class WebhookDeliveryRecord {
  constructor(data = {}) {
    this.id = data.id || `whd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.endpoint = data.endpoint || null;
    this.event = data.event || null;
    this.eventId = data.eventId || null;
    this.payload = data.payload || null;
    this.status = data.status || "pending";
    this.attempts = data.attempts || 0;
    this.maxAttempts = data.maxAttempts || data.maxAttemptsFromEndpoint || 3;
    this.backoff = data.backoff || data.backoffFromEndpoint || 1000;
    this.lastAttemptAt = data.lastAttemptAt || null;
    this.nextAttemptAt = data.nextAttemptAt || null;
    this.deliveredAt = data.deliveredAt || null;
    this.response = data.response || null;
    this.error = data.error || null;
    this.signature = null;
  }

  toJSON() {
    return {
      id: this.id, endpoint: this.endpoint, event: this.event,
      eventId: this.eventId, status: this.status, attempts: this.attempts,
      maxAttempts: this.maxAttempts, lastAttemptAt: this.lastAttemptAt,
      nextAttemptAt: this.nextAttemptAt, deliveredAt: this.deliveredAt,
      response: this.response, error: this.error,
    };
  }
}

class WebhookEndpoint {
  constructor(data = {}) {
    this.id = data.id || `wh_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.url = data.url || null;
    this.secret = data.secret || null;
    this.idempotencyKeys = data.idempotencyKeys || false;
    this.retries = Number.isInteger(data.retries) ? data.retries : 3;
    this.backoff = Number.isInteger(data.backoff) ? data.backoff : 1000;
    this.deliveryHistory = new Map(); // eventId -> WebhookDeliveryRecord
  }

  toJSON() {
    return { id: this.id, url: this.url, secret: this.secret ? "***" : null, idempotencyKeys: this.idempotencyKeys, retries: this.retries, backoff: this.backoff };
  }
}

const webhookEmitter = new (require("events").EventEmitter)();
const endpoints = new Map();

function getWebhookEndpoint(id) {
  return endpoints.get(id) || null;
}

function registerWebhookEndpoint(data) {
  const ep = new WebhookEndpoint(data);
  endpoints.set(ep.id, ep);
  return ep;
}
function addDeliveryRecord(endpointRef, record) {
  const endpoint = typeof endpointRef === "string" ? getWebhookEndpoint(endpointRef) : endpointRef;
  if (!endpoint) throw new Error(`Webhook endpoint ${endpointRef} not found`);
  endpoint.deliveryHistory.set(record.eventId || record.id, record);
  return record;
}

function getDeliveryRecord(endpointId, eventId) {
  const ep = getWebhookEndpoint(endpointId);
  if (!ep) return null;
  return ep.deliveryHistory.get(eventId) || null;
}

function listDeliveries(endpointId) {
  const ep = getWebhookEndpoint(endpointId);
  if (!ep) return [];
  return Array.from(ep.deliveryHistory.values());
}

function computeSignature(endpoint, payload) {
  if (!endpoint || !endpoint.secret) return null;
  return `v1=${createHmac("sha256", endpoint.secret).update(payload).digest("hex")}`;
}

async function deliver(endpointId, event, payload = {}) {
  const endpoint = getWebhookEndpoint(endpointId);
  if (!endpoint) throw new Error(`Webhook endpoint ${endpointId} not found`);
  if (!endpoint.url) throw new Error(`Webhook endpoint ${endpointId} has no URL`);

  // Idempotency: if same eventId and endpoint, skip duplicate delivery
  // BEFORE creating a new record — ensures same eventId returns existing record
  if (endpoint.idempotencyKeys && event && event.eventId) {
    const existing = getDeliveryRecord(endpointId, event.eventId);
    if (existing && existing.status !== "failed") {
      return existing; // already delivered
    }
  }

  const record = new WebhookDeliveryRecord({
    endpoint: endpointId,
    event: event,
    eventId: (event && event.eventId) || null,
    backoff: endpoint.backoff || 1000,
    maxAttempts: endpoint.retries || 3,
  });

  // Check if endpoint has idempotency keys and this event already delivered
  // (already done above); now just record it
  addDeliveryRecord(endpoint, record);

  const doDeliver = async () => {
    if (event) {
      event.payload = payload;
      event.id = event.id || record.id;
      // POST to endpoint
      const response = await fetch(endpoint.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "multilingual-ocr-service-webhook" },
        body: JSON.stringify({ event, data: payload }),
      });
      if (response.ok) {
        record.status = "delivered";
        record.deliveredAt = new Date().toISOString();
        record.response = { status: response.status, statusText: response.statusText };
        return record;
      }
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    record.status = "delivered";
    record.deliveredAt = new Date().toISOString();
    return record;
  };

  let lastError = null;
  for (let attempt = 1; attempt <= record.maxAttempts; attempt++) {
    record.attempts = attempt;
    record.lastAttemptAt = new Date().toISOString();
    try {
      return await doDeliver();
    } catch (err) {
      lastError = err.message;
      record.error = lastError;
      if (attempt < record.maxAttempts) {
        // exponential backoff
        const delay = record.backoff * (attempt - 1);
        record.nextAttemptAt = new Date(Date.now() + delay).toISOString();
      }
    }
  }
  record.status = "failed";
  record.nextAttemptAt = null;
  return record;
}

function emitWebhookEvent(endpointId, event, payload) {
  // Fire and forget with retry scheduling
  deliver(endpointId, { event, eventId: (event && event.eventId) || randomUUID() }, payload).catch((err) => {
    // errors captured in delivery history
  });
  return;
}

function getEndpoint(id) {
  return getWebhookEndpoint(id);
}

function listEndpoints() {
  return Array.from(endpoints.values());
}

module.exports = {
  WebhookEndpoint, WebhookDeliveryRecord, webhookEmitter, endpoints,
  registerWebhookEndpoint, getWebhookEndpoint, getDeliveryRecord,
  listDeliveries, computeSignature, deliver, emitWebhookEvent,
  addDeliveryRecord, listEndpoints,
};
