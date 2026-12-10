/**
 * @fileoverview Native Tesseract CLI OCR engine adapter.
 * @module modules/engines/native-tesseract-adapter
 */
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { OcrResult } = require("../../contracts/contracts");
const { OcrEngineInterface } = require("./ocr-engine-interface");

class NativeTesseractAdapter extends OcrEngineInterface {
  constructor(opts = {}) {
    super({ ...opts, engineName: "native-tesseract" });
    this.supportedLanguages = ["eng", "ara", "fra"];
    this.tesseractPath = opts.tesseractPath || "tesseract";
    this.workDir = opts.workDir || process.cwd();
    this.timeoutMs = opts.timeoutMs || 120000;
    this._initialized = false;
  }

  async initialize() {
    this._initialized = true;
  }

  async recognize(buffer, lang = "eng", opts = {}) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new Error("Native tesseract adapter requires a buffer input");
    }

    const inputPath = path.join(os.tmpdir(), `ocr-native-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
    const outputBase = path.join(os.tmpdir(), `ocr-native-out-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    fs.writeFileSync(inputPath, buffer);

    try {
      await new Promise((resolve, reject) => {
        execFile(this.tesseractPath, [inputPath, outputBase, "-l", lang, "--psm", "3"], { cwd: this.workDir, timeout: opts.timeoutMs || this.timeoutMs }, (err) => {
          if (err) reject(err); else resolve();
        });
      });
      const outputPath = `${outputBase}.txt`;
      if (!fs.existsSync(outputPath)) {
        throw new Error("Native tesseract did not produce output");
      }
      const text = fs.readFileSync(outputPath, "utf-8");
      return new OcrResult({
        rawText: text,
        confidence: 0,
        words: [],
        lines: [],
        language: lang,
        engine: "native-tesseract",
        durationMs: 0,
        metadata: {},
      });
    } catch (err) {
      throw new Error(`Native tesseract failed: ${err.message}`);
    } finally {
      for (const f of [inputPath, `${outputBase}.txt`]) {
        try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch {}
      }
    }
  }

  async healthCheck() {
    if (!this._initialized) {
      throw new Error("Native tesseract adapter not initialized");
    }
    return { healthy: true, message: "native tesseract adapter initialized" };
  }

  async terminate() {
    this._initialized = false;
  }
}

module.exports = { NativeTesseractAdapter };
