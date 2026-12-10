/**
 * @fileoverview Internal result contracts for the OCR processing engine.
 * @module contracts
 */

class DocumentArtifact {
  constructor(data = {}) {
    this.inputType = data.inputType || "image"; // image|pdf|text
    this.filePath = data.filePath || null;
    this.buffer = data.buffer || null;
    this.mimeType = data.mimeType || null;
    this.extension = data.extension || null;
    this.size = data.size || 0;
    this.width = data.width || null;
    this.height = data.height || null;
    this.pages = data.pages !== undefined ? (Array.isArray(data.pages) ? data.pages : [data.pages]) : null;
    this.metadata = data.metadata || {};
    // Derive format from extension (e.g., ".pdf" → "pdf")
    this.format = data.extension ? data.extension.replace('.', '').toLowerCase() : null;
    // Derive pageCount from pages length or explicit data.pageCount
    this.pageCount = data.pageCount !== undefined ? data.pageCount : (this.pages ? this.pages.length : 0);
  }

  toBuffer() {
    if (this.buffer) return this.buffer;
    if (this.filePath) {
      const fs = require("fs");
      return fs.readFileSync(this.filePath);
    }
    return null;
  }
}

class PreprocessingResult {
  constructor(data = {}) {
    this.processedBuffer = data.processedBuffer || null;
    this.steps = data.steps || [];
    this.originalWidth = data.originalWidth || null;
    this.originalHeight = data.originalHeight || null;
    this.processedWidth = data.processedWidth || null;
    this.processedHeight = data.processedHeight || null;
    this.format = data.format || null;
    this.durationMs = data.durationMs || 0;
  }
}

class OcrWord {
  constructor(data = {}) {
    this.text = data.text || "";
    this.confidence = data.confidence || 0;
    this.bbox = data.bbox || { x0: 0, y0: 0, x1: 0, y1: 0 };
    this.blockNum = data.blockNum || 0;
    this.parNum = data.parNum || 0;
    this.lineNum = data.lineNum || 0;
    this.wordNum = data.wordNum || 0;
  }
}

class OcrLine {
  constructor(data = {}) {
    this.text = data.text || "";
    this.confidence = data.confidence || 0;
    this.words = data.words || [];
    this.bbox = data.bbox || { x0: 0, y0: 0, x1: 0, y1: 0 };
  }
}

class OcrResult {
  constructor(data = {}) {
    this.rawText = data.rawText || "";
    this.confidence = data.confidence || 0;
    this.words = data.words || [];
    this.lines = data.lines || [];
    this.language = data.language || "eng";
    this.engine = data.engine || "unknown";
    this.durationMs = data.durationMs || 0;
    this.page = data.page || 1;
    this.metadata = data.metadata || {};
  }
}

class ValidationResult {
  constructor(data = {}) {
    this.valid = data.valid !== undefined ? data.valid : false;
    this.errors = data.errors || [];
    this.warnings = data.warnings || [];
    this.metadata = data.metadata || {};
  }
}

class LanguageDetectionResult {
  constructor(data = {}) {
    this.language = data.language || "eng";
    this.confidence = data.confidence || 0;
    this.direction = data.direction || "ltr";
    this.containsArabic = data.containsArabic || false;
    this.containsFrench = data.containsFrench || false;
    this.script = data.script || "unknown";
  }
}

/**
 * Post-processing result — wraps the text after linguistic pipelines.
 */
class PostProcessResult {
  constructor(data = {}) {
    this.text = data.text || "";
    this.cleanedText = data.cleanedText || "";
    this.normalizedText = data.normalizedText || "";
    this.correctedText = data.correctedText || "";
    this.direction = data.direction || "ltr";
    this.containsArabic = data.containsArabic || false;
    this.containsFrench = data.containsFrench || false;
    this.statistics = data.statistics || {};
    this.morphologicalHints = data.morphologicalHints || null;
    this.summary = data.summary || null;
    this.complexity = data.complexity || null;
    this.wordFrequency = data.wordFrequency || [];
    this.lemmas = data.lemmas || [];
    this.plurals = data.plurals || [];
    this.genders = data.genders || [];
  }
}

class ConfidenceResult {
  constructor(data = {}) {
    this.score = data.score || 0;
    this.level = data.level || "unknown";
    this.warning = data.warning || false;
    this.message = data.message || null;
    this.threshold = data.threshold || 60;
  }
}

/**
 * Structure extraction — document hierarchy (paragraphs, blocks, tables).
 */
class StructureResult {
  constructor(data = {}) {
    this.blocks = data.blocks || [];
    this.paragraphs = data.paragraphs || [];
    this.tables = data.tables || [];
    this.headings = data.headings || [];
    this.lines = data.lines || [];
    this.readingOrder = data.readingOrder || [];
  }
}

class ClassificationResult {
  constructor(data = {}) {
    this.documentType = data.documentType || "unknown";
    this.language = data.language || "eng";
    this.confidence = data.confidence || 0;
    this.features = data.features || {};
  }
}

class StorageResult {
  constructor(data = {}) {
    this.key = data.key || null;
    this.location = data.location || null;
    this.success = data.success !== undefined ? data.success : false;
    this.error = data.error || null;
    this.metadata = data.metadata || {};
  }
}

/**
 * Full pipeline result — the top-level contract returned by the pipeline.
 */
class PipelineResult {
  constructor(data = {}) {
    this.document = data.document || null;
    this.preprocessing = data.preprocessing || null;
    this.ocr = data.ocr || null;
    this.language = data.language || null;
    this.postProcess = data.postProcess || null;
    this.structure = data.structure || null;
    this.classification = data.classification || null;
    this.confidence = data.confidence || null;
    this.meta = data.meta || {};
  }
}

module.exports = {
  DocumentArtifact,
  PreprocessingResult,
  OcrWord,
  OcrLine,
  OcrResult,
  ValidationResult,
  LanguageDetectionResult,
  PostProcessResult,
  ConfidenceResult,
  StructureResult,
  ClassificationResult,
  StorageResult,
  PipelineResult,
};
