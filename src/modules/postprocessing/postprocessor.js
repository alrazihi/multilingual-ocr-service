/**
 * @fileoverview OCR post-processing — linguistic pipelines for Arabic and French.
 * @module modules/postprocessing
 */
const { processArabicPipeline } = require("../../arabicPipeline");
const { processFrenchPipeline } = require("../../frenchPipeline");

class OcrPostProcessor {
  constructor(opts = {}) {
    this.defaults = {
      arabic: {
        normalizeHamza: false,
        normalizeTaMarbuta: false,
        normalizeAlifMaqsura: false,
        normalizeTatweel: false,
        removeDiacritics: false,
        applyOcrCorrections: false,
        convertNumerals: false,
      },
      french: { accentMode: "default" },
    };
  }

  process(ocrResult, profile = {}) {
    const text = ocrResult.rawText || "";
    const { arabic = {}, french = {} } = { ...this.defaults, ...profile };

    const arabicOpts = { ...this.defaults.arabic, ...arabic };
    const frenchOpts = { ...this.defaults.french, ...french };

    const arResult = processArabicPipeline(text, arabicOpts);
    const frResult = processFrenchPipeline(text, frenchOpts);

    return {
      text: arResult.text,
      normalizedText: arResult.normalizedText || frResult.normalizedText || text,
      correctedText: arResult.correctedText || frResult.normalizedText || text,
      direction: arResult.direction || frResult.direction || "ltr",
      containsArabic: arResult.containsArabic || false,
      containsFrench: frResult.containsFrench || false,
      statistics: arResult.statistics || frResult.statistics || {},
      morphologicalHints: arResult.morphologicalHints || null,
      summary: arResult.summary || null,
      complexity: arResult.complexity || null,
      wordFrequency: frResult.wordFrequency || arResult.wordFrequency || [],
      lemmas: frResult.lemmas || [],
      plurals: frResult.plurals || [],
      genders: frResult.genders || [],
    };
  }
}

module.exports = { OcrPostProcessor };
