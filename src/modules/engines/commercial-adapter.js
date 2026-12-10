/**
 * @fileoverview Commercial OCR adapter — wraps any OcrEngineInterface implementation.
 * @module modules/engines/commercial-adapter
 */
const { OcrEngineInterface } = require("./ocr-engine-interface");

class CommercialOcrAdapter extends OcrEngineInterface {
  constructor(opts = {}) {
    super({ ...opts, engineName: "commercial" });
    this.wrappedEngine = opts.wrappedEngine || null;
    if (this.wrappedEngine) {
      this.supportedLanguages = this.wrappedEngine.supportedLanguages || [];
    }
  }

  get underlying() {
    if (!this.wrappedEngine) {
      throw new Error("Commercial adapter requires a wrapped engine");
    }
    return this.wrappedEngine;
  }

  async initialize() {
    if (this.wrappedEngine) await this.wrappedEngine.initialize();
  }

  async recognize(buffer, lang = "eng", opts = {}) {
    if (!this.wrappedEngine) throw new Error("Commercial adapter requires a wrapped engine");
    return this.wrappedEngine.recognize(buffer, lang, opts);
  }

  supportsLanguage(lang) {
    if (!this.wrappedEngine) return false;
    return this.wrappedEngine.supportsLanguage(lang);
  }

  async healthCheck() {
    if (!this.wrappedEngine) return { healthy: false, message: "No underlying engine" };
    return this.wrappedEngine.healthCheck();
  }

  async terminate() {
    if (this.wappedEngine) await this.wrappedEngine.terminate();
  }
}

module.exports = { CommercialOcrAdapter };
