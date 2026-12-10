/**
 * @fileoverview Result serialization to various formats.
 * @module modules/serialization
 */
class ResultSerializer {
  constructor(opts = {}) {
    this.pretty = opts.pretty !== false;
  }

  toJson(pipelineResult, opts = {}) {
    const { includeRaw, includeMeta } = opts;
    const out = {
      documentId: pipelineResult.meta?.documentId || null,
      status: pipelineResult.meta?.status || "completed",
      source: pipelineResult.document ? { ...pipelineResult.document } : null,
      ocr: pipelineResult.ocr ? {
        text: pipelineResult.ocr.rawText,
        confidence: pipelineResult.ocr.confidence,
        words: pipelineResult.ocr.words?.length || 0,
        language: pipelineResult.ocr.language,
        engine: pipelineResult.ocr.engine,
      } : null,
      language: pipelineResult.language ? {
        detected: pipelineResult.language.language,
        confidence: pipelineResult.language.confidence,
        direction: pipelineResult.language.direction,
      } : null,
      postProcess: pipelineResult.postProcess ? {
        text: pipelineResult.postProcess.text,
        normalizedText: pipelineResult.postProcess.normalizedText,
        correctedText: pipelineResult.postProcess.correctedText,
        direction: pipelineResult.postProcess.direction,
        containsArabic: pipelineResult.postProcess.containsArabic,
        containsFrench: pipelineResult.postProcess.containsFrench,
        statistics: pipelineResult.postProcess.statistics,
        wordFrequency: pipelineResult.postProcess.wordFrequency,
      } : null,
      structure: pipelineResult.structure ? {
        blocks: pipelineResult.structure.blocks?.length || 0,
        paragraphs: pipelineResult.structure.paragraphs?.length || 0,
      } : null,
      classification: pipelineResult.classification ? {
        documentType: pipelineResult.classification.documentType,
        confidence: pipelineResult.classification.confidence,
      } : null,
      confidence: pipelineResult.confidence ? {
        score: pipelineResult.confidence.score,
        level: pipelineResult.confidence.level,
        warning: pipelineResult.confidence.warning,
      } : null,
      meta: includeMeta ? pipelineResult.meta : undefined,
    };

    if (!includeRaw) {
      // Already filtered
    }

    return this.pretty ? JSON.stringify(out, null, 2) : JSON.stringify(out);
  }

  toPlainText(pipelineResult) {
    if (!pipelineResult) return "";
    const parts = [];
    if (pipelineResult.ocr?.rawText) parts.push(pipelineResult.ocr.rawText);
    else if (pipelineResult.postProcess?.text) parts.push(pipelineResult.postProcess.text);
    return parts.join("\n");
  }
}

module.exports = { ResultSerializer };
