/**
 * @fileoverview PaddleOCR adapter stub — extend with client-specific API.
 * @module modules/engines/paddleocr-adapter
 */
class PaddleOcrAdapter {
  constructor(opts = {}) {
    this.engineName = "paddleocr";
    this.supportedLanguages = ["eng", "ara", "fra"];
    this.baseUrl = opts.baseUrl || "https://api.paddlepaddle.org/ocr";
  }
  // Placeholder: integrate via HTTP POST to PaddleOCR HTTP API or SDK
}

module.exports = { PaddleOcrAdapter };
