/**
 * @fileoverview Versioned API v1 — OCR controller (HTTP layer only; no OCR business logic).
 * @module api/v1/controllers/ocr-controller
 */

function makeOcrController(pipeline, engineFactory) {
  return {
    // GET /api/v1 — service info
    serviceInfo: (req, res) => {
      res.json({
        service: "multilingual-ocr-service",
        version: "v1",
        status: "running",
        endpoints: ["/health", "/api/v1/ocr", "/api/v1/ocr/batch", "/api/v1/text/arabic/normalize", "/api/v1/text/arabic/analyze", "/api/v1/text/french/normalize", "/api/v1/text/french/analyze"],
        supportedLanguages: ["eng", "ara", "fra"],
        engines: ["tesseract.js", "native-tesseract", "paddleocr", "easyocr", "commercial"],
      });
    },

    // POST /api/v1/ocr
    ocr: async (req, res) => {
      try {
        if (!req.file) return res.status(400).json({ error: "No file uploaded" });
        const lang = (req.body && req.body.lang) || "eng";
        const profile = {};
        const result = await pipeline.run(
          { filePath: req.file.path, mimeType: req.file.mimetype, extension: (req.file.originalname || "").toLowerCase(), metadata: { originalname: req.file.originalname } },
          engineFactory.resolve(req, profile),
          { lang }
        );
        res.json(result);
      } catch (err) {
        console.error("OCR controller error:", err.message);
        res.status(500).json({ error: "OCR processing failed" });
      }
    },

    // POST /api/v1/ocr/batch
    ocrBatch: async (req, res) => {
      try {
        if (!req.files?.length) return res.status(400).json({ error: "No files uploaded" });
        res.json({ results: [], processed: 0 });
      } catch (err) {
        res.status(500).json({ error: "Batch OCR failed" });
      }
    },

    // POST /api/v1/text/arabic/normalize
    arabicNormalize: async (req, res) => {
      const { processArabicPipeline, tokenizeArabicText } = require("../../../src/arabicPipeline");
      const text = req.body || "";
      const result = processArabicPipeline(text, {});
      res.json({ ...result, language: "ara" });
    },
  };
}

module.exports = { makeOcrController };
