/**
 * @fileoverview Automation platform REST API routes.
 * Express routes for pipeline management, job submission, webhook handling,
 * authentication, status queries, batch import/export, and integration adapters.
 * @module modules/automation/api/routes
 */
const express = require("express");
const { createAuthMiddleware } = require("../auth");
const { PipelineEngine } = require("../engine");
const { registerWebhookEndpoint, listEndpoints, emitWebhookEvent, listDeliveries } = require("../webhooks");
const { buildOpenApiSpec } = require("../openapi");
const {
  STEP_TYPES, STEP_STATUS, PIPELINE_STATUS, EXECUTION_STATUS,
  TRIGGER_TYPES, CONDITION_OPERATORS,
} = require("../pipeline-def");

const router = express.Router();

// ---- Registry of pipelines & executions ----
const pipelinesRegistry = new Map();
const executionsRegistry = new Map();
let engineInstance = null;
let webhookEmitFn = null;

function setEngine(engine) { engineInstance = engine; }

/**
 * Register a pipeline definition.
 */
router.post("/pipelines", (req, res) => {
  try {
    const def = engineInstance ? engineInstance.registerPipeline(req.body) : registerPipeline(req.body);
    pipelinesRegistry.set(def.id, def);
    res.json({ success: true, pipeline: def });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

function registerPipeline(data) {
  const { PipelineDefinition } = require("../../../src/modules/automation/pipeline-def");
  const def = new PipelineDefinition(data);
  return def;
}

/**
 * List pipelines.
 */
router.get("/pipelines", (req, res) => {
  const { tenantId, status } = req.query;
  const list = Array.from(pipelinesRegistry.values())
    .filter((p) => !tenantId || p.tenantId === tenantId)
    .filter((p) => !status || p.status === status);
  res.json({ pipelines: list });
});

router.get("/pipelines/:id", (req, res) => {
  const def = pipelinesRegistry.get(req.params.id);
  if (!def) return res.status(404).json({ error: "Pipeline not found" });
  res.json({ pipeline: def });
});

router.delete("/pipelines/:id", (req, res) => {
  const def = pipelinesRegistry.get(req.params.id);
  if (!def) return res.status(404).json({ error: "Pipeline not found" });
  def.status = PIPELINE_STATUS.ARCHIVED;
  res.json({ success: true, pipeline: def });
});

/**
 * Execute a pipeline against input.
 */
router.post("/execute", createAuthMiddleware({}), async (req, res) => {
  try {
    const { pipelineId, input, opts } = req.body || {};
    if (!pipelineId || !input) return res.status(400).json({ error: "pipelineId and input required" });
    if (!engineInstance) return res.status(500).json({ error: "Pipeline engine not initialized" });
    const pipeline = pipelinesRegistry.get(pipelineId);
    if (!pipeline) return res.status(404).json({ error: "Pipeline not registered" });

    const execution = await engineInstance.execute(pipelineId, input, { ...opts, tenantId: req.tenantId });
    executionsRegistry.set(execution.id, execution);

    res.status(202).json({
      executionId: execution.id,
      status: execution.status,
      currentStepId: execution.currentStepId,
    });
  } catch (err) {
    console.error("Execution error:", err.message);
    res.status(500).json({ error: "Execution failed", details: err.message });
  }
});

router.get("/executions/:id", (req, res) => {
  const execution = executionsRegistry.get(req.params.id);
  if (!execution) return res.status(404).json({ error: "Execution not found" });
  res.json({ execution });
});

router.get("/executions", (req, res) => {
  const { pipelineId, status, tenantId } = req.query;
  const list = Array.from(executionsRegistry.values())
    .filter((e) => !pipelineId || e.pipelineId === pipelineId)
    .filter((e) => !status || e.status === status)
    .filter((e) => !tenantId || e.tenantId === tenantId);
  res.json({ executions: list });
});

/**
 * Webhook routes.
 */
router.post("/webhooks/register", (req, res) => {
  try {
    const ep = registerWebhookEndpoint(req.body);
    res.json({ endpoint: ep });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.get("/webhooks/endpoints", (req, res) => {
  res.json({ endpoints: listEndpoints() });
});

router.get("/webhooks/endpoints/:id/deliveries", (req, res) => {
  res.json({ deliveries: listDeliveries(req.params.id) });
});

router.post("/webhooks/emit", createAuthMiddleware({}), async (req, res) => {
  try {
    const { endpointId, event, payload } = req.body || {};
    emitWebhookEvent(endpointId, event, payload);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * OpenAPI spec endpoint.
 */
router.get("/openapi.json", (req, res) => {
  const allRoutes = [
    { method: "POST", path: "/pipelines", summary: "Register pipeline", description: "Register or upsert a pipeline definition" },
    { method: "GET", path: "/pipelines", summary: "List pipelines", description: "List pipelines (optional: tenantId, status)" },
    { method: "GET", path: "/pipelines/:id", summary: "Get pipeline", description: "Get a single pipeline definition" },
    { method: "DELETE", path: "/pipelines/:id", summary: "Archive pipeline", description: "Disable/archive a pipeline" },
    { method: "POST", path: "/execute", summary: "Execute pipeline", description: "Execute a pipeline against input; requires auth" },
    { method: "GET", path: "/executions/:id", summary: "Get execution", description: "Get execution status and step results" },
    { method: "GET", path: "/executions", summary: "List executions", description: "List executions (optional: pipelineId, status, tenantId)" },
    { method: "POST", path: "/webhooks/register", summary: "Register webhook", description: "Register a webhook endpoint" },
    { method: "GET", path: "/webhooks/endpoints", summary: "List endpoints", description: "List all registered webhook endpoints" },
    { method: "GET", path: "/webhooks/endpoints/:id/deliveries", summary: "List deliveries", description: "List delivery history for an endpoint" },
    { method: "POST", path: "/webhooks/emit", summary: "Emit webhook", description: "Emit a webhook event to an endpoint" },
    { method: "GET", path: "/openapi.json", summary: "OpenAPI spec", description: "Download the OpenAPI 3.0 specification" },
  ];
  res.json(buildOpenApiSpec(allRoutes));
});

module.exports = { router, setEngine };
