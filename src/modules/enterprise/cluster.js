/**
 * @fileoverview In-process cluster coordinator for horizontal scaling.
 * Manages multiple EnterpriseService instances, routes jobs round-robin
 * (or least-loaded), propagates idempotency keys cluster-wide, aggregates
 * health, and supports graceful drain across instances.
 * @module enterprise/cluster
 */

class ClusterCoordinator {
  constructor(options = {}) {
    this._instances = new Map();
    this._strategy = options.strategy || "round-robin";
    this._rrIndex = 0;
    this._shutdown = false;
    this._idempotency = new Map();
  }

  register(id, service) {
    if (this._instances.has(id)) throw new Error(`Instance already registered: ${id}`);
    this._instances.set(id, service);
    return id;
  }

  unregister(id) {
    this._instances.delete(id);
  }

  get size() {
    return this._instances.size;
  }

  get instanceIds() {
    return Array.from(this._instances.keys());
  }

  _healthyInstances() {
    const out = [];
    for (const [id, svc] of this._instances) {
      if (!svc._shutdown) out.push([id, svc]);
    }
    return out;
  }

  _pickRoundRobin() {
    const list = this._healthyInstances();
    if (list.length === 0) throw new Error("No healthy instances in cluster");
    const [id, svc] = list[this._rrIndex % list.length];
    this._rrIndex++;
    return { id, service: svc };
  }

  _pickLeastLoaded() {
    const list = this._healthyInstances();
    if (list.length === 0) throw new Error("No healthy instances in cluster");
    let best = null;
    let bestLoad = Infinity;
    for (const [id, svc] of list) {
      const load = svc.backpressure.running() * 2 + svc.backpressure.pending() + svc.queue.size;
      if (load < bestLoad) {
        bestLoad = load;
        best = { id, service: svc };
      }
    }
    return best;
  }

  _pick() {
    if (this._strategy === "least-loaded") return this._pickLeastLoaded();
    return this._pickRoundRobin();
  }

  submit(jobOptions) {
    const key = jobOptions && jobOptions.idempotencyKey;
    if (key && this._idempotency.has(key)) {
      return { job: this._idempotency.get(key).job, instanceId: this._idempotency.get(key).instanceId, deduplicated: true };
    }
    const { id, service } = this._pick();
    const job = service.enqueueJob(jobOptions);
    if (key) this._idempotency.set(key, { job, instanceId: id });
    return { job, instanceId: id, deduplicated: false };
  }

  async health() {
    const checks = [];
    for (const [id, svc] of this._instances) {
      const h = await svc.health();
      checks.push({ id, healthy: h.healthy, queue: h.queue.size, running: h.running, pending: h.pending, dlqSize: h.dlqSize });
    }
    return {
      healthy: checks.length > 0 && checks.every((c) => c.healthy),
      instances: checks,
      totalInstances: checks.length,
      healthyInstances: checks.filter((c) => c.healthy).length,
    };
  }

  async drain() {
    await Promise.all(Array.from(this._instances.values()).map((s) => s.drain()));
  }

  async shutdown() {
    this._shutdown = true;
    await this.drain();
    await Promise.all(Array.from(this._instances.values()).map((s) => s.shutdown()));
    this._instances.clear();
    this._idempotency.clear();
  }
}

module.exports = { ClusterCoordinator };
