/**
 * @fileoverview Enterprise Automation Platform — unified exports.
 * Provides configuration-driven processing pipelines, triggers, conditional
 * processing, classification routing, OCR engine selection, extraction rules,
 * human verification, approval stages, exception handling, automatic repository
 * filing, REST APIs, webhooks (retry + delivery history), API keys / OAuth2 /
 * OIDC, OpenAPI documentation, message queue integration, batch import/export,
 * and integration adapters (Laserfiche, Execura, ECM).
 * @module modules/automation
 */

const pipelineDefModule = require("./pipeline-def");
const engineModule = require("./engine");
const webhooksModule = require("./webhooks");
const authModule = require("./auth");
const openapiModule = require("./openapi");
const adaptersModule = require("./adapters");
const batchModule = require("./batch");
const asyncModule = require("./async-processing");
const triggersModule = require("./triggers");

module.exports = {
  // Pipeline definitions
  PipelineDefinition: pipelineDefModule.PipelineDefinition,
  STEP_TYPES: pipelineDefModule.STEP_TYPES,
  STEP_STATUS: pipelineDefModule.STEP_STATUS,
  PIPELINE_STATUS: pipelineDefModule.PIPELINE_STATUS,
  EXECUTION_STATUS: pipelineDefModule.EXECUTION_STATUS,
  TRIGGER_TYPES: pipelineDefModule.TRIGGER_TYPES,
  CONDITION_OPERATORS: pipelineDefModule.CONDITION_OPERATORS,
  validatePipelineDefinition: pipelineDefModule.validatePipelineDefinition,
  normalizeStep: pipelineDefModule.normalizeStep,
  normalizeTrigger: pipelineDefModule.normalizeTrigger,

  // Execution engine
  PipelineEngine: engineModule.PipelineEngine,
  PipelineExecution: engineModule.PipelineExecution,

  // Adapters
  LaserficheAdapter: adaptersModule.LaserficheAdapter,
  ExecuraAdapter: adaptersModule.ExecuraAdapter,
  ECMAdapter: adaptersModule.ECMAdapter,

  // Batch import/export
  importFromDirectory: batchModule.importFromDirectory,
  exportToJson: batchModule.exportToJson,

  // Async processing
  AsyncProcessingService: asyncModule.AsyncProcessingService,

  // Webhooks
  WebhookEndpoint: webhooksModule.WebhookEndpoint,
  WebhookDeliveryRecord: webhooksModule.WebhookDeliveryRecord,
  webhookEmitter: webhooksModule.webhookEmitter,
  endpoints: webhooksModule.endpoints,
  registerWebhookEndpoint: webhooksModule.registerWebhookEndpoint,
  getWebhookEndpoint: webhooksModule.getWebhookEndpoint,
  getDeliveryRecord: webhooksModule.getDeliveryRecord,
  listDeliveries: webhooksModule.listDeliveries,
  computeSignature: webhooksModule.computeSignature,
  deliver: webhooksModule.deliver,
  emitWebhookEvent: webhooksModule.emitWebhookEvent,
  listEndpoints: webhooksModule.listEndpoints,

  // Auth
  createAuthMiddleware: authModule.createAuthMiddleware,

  // OpenAPI
  buildOpenApiSpec: openapiModule.buildOpenApiSpec,

  // Triggers
  Trigger: triggersModule.Trigger,
  ApiTrigger: triggersModule.ApiTrigger,
  WatchFolderTrigger: triggersModule.WatchFolderTrigger,
  WebhookInTrigger: triggersModule.WebhookInTrigger,
  ScheduleTrigger: triggersModule.ScheduleTrigger,
  MessageQueueTrigger: triggersModule.MessageQueueTrigger,
  BatchImportTrigger: triggersModule.BatchImportTrigger,
  createTrigger: triggersModule.createTrigger,
  TriggerManager: triggersModule.TriggerManager,

  // API routes
  routes: require("./api/routes"),
};
