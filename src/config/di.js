/**
 * @fileoverview Dependency Injection container for the OCR processing engine.
 * @module config/di
 */

class DIContainer {
  constructor() {
    this._registrations = new Map();
    this._instances = new Map();
    this._factories = new Map();
  }

  register(name, factory, { singleton = true } = {}) {
    if (typeof factory !== "function") {
      throw new Error(`DI register: ${name} must be a factory function`);
    }
    this._registrations.set(name, { factory, singleton });
    this._instances.delete(name);
  }

  registerInstance(name, instance) {
    this._instances.set(name, instance);
  }

  resolve(name) {
    if (this._instances.has(name)) return this._instances.get(name);

    const reg = this._registrations.get(name);
    if (!reg) {
      throw new Error(`DI resolve: ${name} not registered`);
    }

    const instance = reg.factory(this);
    if (reg.singleton) this._instances.set(name, instance);
    return instance;
  }

  has(name) {
    return this._registrations.has(name) || this._instances.has(name);
  }

  clear() {
    this._instances.clear();
  }

  snapshot() {
    const result = {};
    for (const [key, reg] of this._registrations) {
      result[key] = reg.singleton ? this.resolve(key) : null;
    }
    return result;
  }
}

function makeDiContainer(objects = {}) {
  const c = new DIContainer();
  for (const [key, val] of Object.entries(objects)) {
    c.registerInstance(key, val);
  }
  return c;
}

const container = new DIContainer();

module.exports = { DIContainer, container, makeDiContainer };