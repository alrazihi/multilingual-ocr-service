/**
 * @fileoverview Normalization policies for multilingual OCR.
 * Configurable normalization strategies that preserve raw OCR output
 * while allowing opt-in transformations.
 * @module modules/multilingual/normalization
 */

const { normalizeArabicText, fixArabicSpacing, normalizeArabicPunctuation, reconstructLamAlef } = require("../../arabicPipeline");
const { normalizeFrenchAccents } = require("../../frenchPipeline");

/**
 * Arabic normalization policy — all flags default false.
 * Preserves original text unless explicitly enabled.
 */
class ArabicNormalizationPolicy {
  constructor(opts = {}) {
    this.normalizeHamza = opts.normalizeHamza || false;
    this.normalizeTaMarbuta = opts.normalizeTaMarbuta || false;
    this.normalizeAlifMaqsura = opts.normalizeAlifMaqsura || false;
    this.normalizeTatweel = opts.normalizeTatweel || false;
    this.removeDiacritics = opts.removeDiacritics || false;
    this.fixSpacing = opts.fixSpacing !== false; // spacing fix does not alter orthography
    this.normalizePunctuation = opts.normalizePunctuation !== false;
    this.reconstructLamAlef = opts.reconstructLamAlef !== false;
  }

  /**
   * Apply Arabic normalization respecting policy.
   * Returns { raw, normalized, changed }
   */
  apply(rawText) {
    if (!rawText) return { raw: rawText || "", normalized: "", changed: false };
    const raw = rawText;
    let normalized = raw;

    if (this.fixSpacing) {
      normalized = fixArabicSpacing(normalized);
    }
    if (this.reconstructLamAlef) {
      normalized = reconstructLamAlef(normalized);
    }
    if (this.normalizePunctuation) {
      normalized = normalizeArabicPunctuation(normalized);
    }
    normalized = normalizeArabicText(normalized, {
      normalizeHamza: this.normalizeHamza,
      normalizeTaMarbuta: this.normalizeTaMarbuta,
      normalizeAlifMaqsura: this.normalizeAlifMaqsura,
      normalizeTatweel: this.normalizeTatweel,
      removeDiacritics: this.removeDiacritics,
    });

    return { raw, normalized, changed: normalized !== raw };
  }
}

/**
 * French normalization policy — accents preserved by default.
 */
class FrenchNormalizationPolicy {
  constructor(opts = {}) {
    this.accentMode = opts.accentMode || "default"; // "default" | "ascii" | "lower"
  }

  apply(rawText) {
    if (!rawText) return { raw: rawText || "", normalized: "", changed: false };
    const raw = rawText;
    const normalized = normalizeFrenchAccents(raw, this.accentMode);
    return { raw, normalized, changed: normalized !== raw };
  }
}

/**
 * English normalization policy — minimal.
 */
class EnglishNormalizationPolicy {
  constructor(opts = {}) {
    this.trimWhitespace = opts.trimWhitespace !== false;
    this.normalizeWhitespace = opts.normalizeWhitespace !== false;
  }

  apply(rawText) {
    if (!rawText) return { raw: rawText || "", normalized: "", changed: false };
    const raw = rawText;
    let normalized = raw;
    if (this.normalizeWhitespace) normalized = normalized.replace(/\s+/g, " ");
    if (this.trimWhitespace) normalized = normalized.trim();
    return { raw, normalized, changed: normalized !== raw };
  }
}

/**
 * Unified normalization router.
 */
class NormalizationPolicy {
  constructor(opts = {}) {
    this.arabic = new ArabicNormalizationPolicy(opts.arabic || {});
    this.french = new FrenchNormalizationPolicy(opts.french || {});
    this.english = new EnglishNormalizationPolicy(opts.english || {});
    this.defaultLanguage = opts.defaultLanguage || "eng";
  }

  apply(rawText, lang) {
    if (!rawText) return { raw: rawText || "", normalized: "", changed: false, language: lang || this.defaultLanguage };
    const language = lang || this.defaultLanguage || "eng";
    let result;
    if (language.includes("ara")) {
      result = this.arabic.apply(rawText);
    } else if (language.includes("fra")) {
      result = this.french.apply(rawText);
    } else {
      result = this.english.apply(rawText);
    }
    return { ...result, language };
  }

  applyByRegion(regionResult) {
    // regionResult from language detector
    return this.apply(regionResult.text, regionResult.language);
  }
}

module.exports = {
  ArabicNormalizationPolicy,
  FrenchNormalizationPolicy,
  EnglishNormalizationPolicy,
  NormalizationPolicy,
};
