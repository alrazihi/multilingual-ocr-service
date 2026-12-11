/**
 * @fileoverview Automation triggers — declarative entry points that start
 * pipeline executions based on external events (API call, watched folder,
 * incoming webhook, schedule, message queue).
 * @module modules/automation/triggers
 */

class Trigger {
  constructor(data = {}) {
    this.id = data.id || `trigger_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.type = data.type || "manual";
    this.pipelineId = data.pipelineId || null;
    this.enabled = data.enabled !== false;
    this.config = data.config || {};
    this.createdAt = data.createdAt || new Date().toISOString();
    this.lastFiredAt = data.lastFiredAt || null;
    this.firedCount = data.firedCount || 0;
  }

  fire(payload = {}) {
    if (!this.enabled) return { skipped: true, reason: "trigger disabled" };
    if (!this.pipelineId) throw new Error(`Trigger ${this.id} has no pipelineId`);
    this.lastFiredAt = new Date().toISOString();
    this.firedCount++;
    return {
      triggered: true,
      triggerId: this.id,
      type: this.type,
      pipelineId: this.pipelineId,
      payload,
      firedAt: this.lastFiredAt,
    };
  }

  toJSON() {
    return {
      id: this.id, type: this.type, pipelineId: this.pipelineId,
      enabled: this.enabled, config: this.config, createdAt: this.createdAt,
      lastFiredAt: this.lastFiredAt, firedCount: this.firedCount,
    };
  }
}

class ApiTrigger extends Trigger {
  constructor(data = {}) {
    super({ ...data, type: "api" });
  }
}

class WatchFolderTrigger extends Trigger {
  constructor(data = {}) {
    super({ ...data, type: "watch_folder" });
    this.watchPath = this.config.watchPath || null;
    this.pattern = this.config.pattern || "**/*";
  }
}

class WebhookInTrigger extends Trigger {
  constructor(data = {}) {
    super({ ...data, type: "webhook_in" });
    this.path = this.config.path || `/webhooks/in/${this.id}`;
    this.secret = this.config.secret || null;
  }
}

class ScheduleTrigger extends Trigger {
  constructor(data = {}) {
    super({ ...data, type: "schedule" });
    this.cron = this.config.cron || null;
    this.timezone = this.config.timezone || "UTC";
  }
}

class MessageQueueTrigger extends Trigger {
  constructor(data = {}) {
    super({ ...data, type: "message_queue" });
    this.queueName = this.config.queueName || null;
  }
}

class BatchImportTrigger extends Trigger {
  constructor(data = {}) {
    super({ ...data, type: "batch_import" });
    this.sourceDir = this.config.sourceDir || null;
  }
}

function createTrigger(data) {
  const map = {
    api: ApiTrigger,
    watch_folder: WatchFolderTrigger,
    webhook_in: WebhookInTrigger,
    schedule: ScheduleTrigger,
    message_queue: MessageQueueTrigger,
    batch_import: BatchImportTrigger,
  };
  const Clazz = map[data.type] || Trigger;
  return new Clazz(data);
}

module.exports = {
  Trigger, ApiTrigger, WatchFolderTrigger, WebhookInTrigger,
  ScheduleTrigger, MessageQueueTrigger, BatchImportTrigger, createTrigger,
};
