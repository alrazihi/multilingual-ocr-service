/**
 * @fileoverview Tesseract.js (WASM) OCR engine adapter.
 * @module modules/engines/tesseract-js-adapter
 */
const { createScheduler } = require("tesseract.js");
const { OcrEngineInterface } = require("./ocr-engine-interface");

class TesseractJsAdapter extends OcrEngineInterface {
  constructor(opts = {}) {
    super({ ...opts, engineName: "tesseract.js" });
    this.supportedLanguages = [
      "eng", "ara", "fra", "eng+ara", "eng+fra", "ara+fra", "eng+ara+fra",
    ];
    this.scheduler = null;
    this.timeoutMs = opts.timeoutMs || 120000;
  }

  async initialize() {
    if (!this.scheduler) {
      this.scheduler = createScheduler();
    }
  }

  async recognize(buffer, lang = "eng", opts = {}) {
    if (!this.scheduler) await this.initialize();
    const sched = this.scheduler;
    const { data } = await sched.addJob(lang, (worker) => worker.recognize(buffer), {
      timeout: opts.timeoutMs || this.timeoutMs,
    });
    return new OcrResult({
      rawText: data.text || "",
      confidence: data.confidence || 0,
      words: Array.isArray(data.words) ? data.words.map(w => ({
        text: w.text,
        confidence: w.confidence,
        bbox: { x0: w.bbox?.x0 ?? 0, y0: w.bbox?.y0 ?? 0, x1: w.bbox?.x1 ?? 0, y1: w.bbox?.y1 ?? 0 },
      })) : [],
      lines: data.lines || [],
      language: lang,
      engine: "tesseract.js",
      durationMs: 0,
      metadata: { tesseractConfidence: data.confidence, wordCount: data.words?.length },
    });
  }

  async healthCheck() {
    try {
      await this.initialize();
      return { healthy: true, message: "tesseract.js scheduler available" };
    } catch (err) {
      return { healthy: false, message: err.message };
    }
  }

  async terminate() {
    if (this.scheduler) {
      try { this.scheduler.terminate(); } catch {}
      this.scheduler = null;
    }
  }
}

module.exports = { TesseractJsAdapter };
