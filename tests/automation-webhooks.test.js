process.env.API_KEYS = "default-key";
process.env.RBAC_ASSIGNMENTS = "default-key=admin";

const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const m = require("../src/modules/automation/index.js");
const webhooks = require("../src/modules/automation/webhooks");

describe("Automation Platform — Webhooks (retry + idempotency)", () => {
  let fetchCalls;
  let fetchImpl;

  beforeEach(() => {
    fetchCalls = [];
    fetchImpl = null;
    // Stub global fetch
    const originalFetch = global.fetch;
    global.fetch = async (url, opts) => {
      fetchCalls.push({ url, opts });
      if (fetchImpl) return fetchImpl(url, opts);
      // Default: fail
      throw new Error("network down");
    };
  });

  it("delivers a webhook with retries and records delivery history", async () => {
    // Register endpoint
    const ep = webhooks.registerWebhookEndpoint({
      id: "wh-endpoint-1",
      url: "https://example.com/hook",
      secret: "secret",
      retries: 3,
      backoff: 10,
    });

    // Stub fetch to succeed on 2nd call
    let call = 0;
    fetchImpl = async () => {
      call++;
      if (call < 2) throw new Error("503");
      return { ok: true, status: 200, statusText: "OK" };
    };

    const record = await webhooks.deliver("wh-endpoint-1", { event: "pipeline.succeeded", eventId: "evt-1" }, { foo: "bar" });

    assert.equal(record.status, "delivered");
    assert.equal(record.attempts, 2);
    assert.ok(record.deliveredAt);
    assert.equal(fetchCalls.length, 2);

    // Delivery history should contain the record
    const deliveries = webhooks.listDeliveries("wh-endpoint-1");
    assert.ok(deliveries.length >= 1);
    assert.equal(deliveries[0].status, "delivered");
  });

  it("idempotency: duplicate event with same eventId is not re-delivered", async () => {
    const ep = webhooks.registerWebhookEndpoint({
      id: "wh-endpoint-2",
      url: "https://example.com/hook2",
      retries: 1,
      backoff: 5,
      idempotencyKeys: true,
    });
    // First delivery
    let call = 0;
    fetchImpl = async () => { call++; return { ok: true, status: 200, statusText: "OK" }; };
    const r1 = await webhooks.deliver("wh-endpoint-2", { event: "pipeline.started", eventId: "evt-dup" }, {});
    assert.equal(r1.status, "delivered");
    const callsAfterFirst = fetchCalls.length;

    // Second delivery with same eventId should be idempotent (no new fetch)
    const r2 = await webhooks.deliver("wh-endpoint-2", { event: "pipeline.started", eventId: "evt-dup" }, {});
    assert.equal(r2.id, r1.id, "Same eventId should return existing delivery");
    assert.equal(fetchCalls.length, callsAfterFirst, "Should not re-deliver same eventId");

    // listDeliveries should have 1 entry
    const deliveries = webhooks.listDeliveries("wh-endpoint-2");
    assert.equal(deliveries.length, 1);
  });

  it("records failed deliveries in history when all retries fail", async () => {
    const ep = webhooks.registerWebhookEndpoint({
      id: "wh-endpoint-3",
      url: "https://example.com/hook3",
      retries: 2,
      backoff: 5,
    });
    fetchImpl = async () => { throw new Error("503"); };
    const record = await webhooks.deliver("wh-endpoint-3", { event: "pipeline.failed", eventId: "evt-fail-1" }, {});
    assert.equal(record.status, "failed");
    assert.equal(record.attempts, 2);
    const deliveries = webhooks.listDeliveries("wh-endpoint-3");
    assert.equal(deliveries.length, 1);
    assert.equal(deliveries[0].status, "failed");
  });
});
