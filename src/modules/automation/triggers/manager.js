const triggerModule = require("./trigger");

class TriggerManager {
  constructor() {
    this.triggers = new Map(); // id -> Trigger
  }

  register(data) {
    const trigger = triggerModule.createTrigger(data);
    this.triggers.set(trigger.id, trigger);
    return trigger;
  }

  get(id) {
    return this.triggers.get(id) || null;
  }

  listByPipeline(pipelineId) {
    return Array.from(this.triggers.values()).filter((t) => t.pipelineId === pipelineId);
  }

  listByType(type) {
    return Array.from(this.triggers.values()).filter((t) => t.type === type);
  }

  listAll() {
    return Array.from(this.triggers.values());
  }

  enable(id) {
    const t = this.triggers.get(id);
    if (t) t.enabled = true;
    return t;
  }

  disable(id) {
    const t = this.triggers.get(id);
    if (t) t.enabled = false;
    return t;
  }

  fire(id, payload) {
    const t = this.triggers.get(id);
    if (!t) throw new Error(`Trigger ${id} not found`);
    return t.fire(payload);
  }

  fireByType(type, pipelineIdOrNull, payload) {
    const matches = Array.from(this.triggers.values()).filter(
      (t) => t.type === type && (!pipelineIdOrNull || t.pipelineId === pipelineIdOrNull)
    );
    return matches.map((t) => t.fire(payload));
  }
}

module.exports = { TriggerManager };
