/**
 * @fileoverview EasyOCR adapter stub — extend with client-specific SDK/API.
 * @module modules/engines/easyocr-adapter
 */
class EasyOcrAdapter {
  constructor(opts = {}) {
    this.engineName = "easyocr";
    this.supportedLanguages = ["eng", "ara", "fra"];
    this.baseUrl = opts.baseUrl || "https://api.easyocr.example.com/ocr";
  }
  // Placeholder: integrate via Python-side wrapper or HTTP API
}

module.exports = { EasyOcrAdapter };
