/**
 * @fileoverview Common OCR engine interface — all adapters implement this contract.
 * @module modules/engines/ocr-engine-interface
 */
const { OcrResult } = require("../../contracts/contracts");

class OcrEngineInterface {
  constructor(opts = {}) {
    this.engineName = opts.engineName || "base";
    this.supportedLanguages = opts.supportedLanguages || ["eng"];
    this.timeoutMs = opts.timeoutMs || 120000;
  }

  /**
   * Initialize the engine (load models, create workers, etc.)
   * @returns {Promise<void>}
   */
  async initialize() {
    throw new Error("initialize() not implemented");
  }

  /**
   * Recognize text from an image buffer.
   * @param {Buffer} buffer
   * @param {string} lang
   * @param {Object} opts
   * @returns {Promise<OcrResult>}
   */
  async recognize(buffer, lang = "eng", opts = {}) {
    throw new Error("recognize() not implemented");
  }

  /**
   * Check if engine supports a given language.
   * @param {string} lang
   * @returns {boolean}
   */
  supportsLanguage(lang) {
    return this.supportedLanguages.includes(lang);
  }

  /**
   * Get engine health / availability.
   * @returns {Promise<{ healthy: boolean, message: string }>}
   */
  async healthCheck() {
    throw new Error("healthCheck() not implemented");
  }

  /**
   * Cleanup / terminate engine resources.
   * @returns {Promise<void>}
   */
  async terminate() {
    throw new Error("terminate() not implemented");
  }
}

module.exports = { OcrEngineInterface };
