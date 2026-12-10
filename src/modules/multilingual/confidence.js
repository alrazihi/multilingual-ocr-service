/**
 * @fileoverview Confidence evaluation for OCR results.
 * Computes composite confidence scores based on multiple signals:
 * character density, language detection confidence, script consistency,
 * OCR engine output, and quality heuristics.
 * @module modules/multilingual/confidence
 */
const { detectScript, segmentByScript } = require("./scriptDetector");
const { ENGLISH_STOPWORDS, FRENCH_STOPWORDS, ARABIC_STOPWORDS } = require("./languageDetector");

function computeCharQualityScore(bufferOrText) {
  if (!bufferOrText) return 0;
  const text = typeof bufferOrText === "string" ? bufferOrText : bufferOrText.toString();
  const total = text.replace(/\s/g, "").length;
  if (total === 0) return 0;
  const printable = text.replace(/[^\x20-\x7E\u00A0-\u024F\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g, "").length;
  return Math.min(1.0, printable / total);
}

function computeLanguageConsistencyScore(langResult) {
  if (!langResult) return 0;
  return langResult.confidence || 0;
}

function computeScriptConsistencyScore(text) {
  if (!text) return 0;
  const scriptDist = detectScript(text);
  const substantive = Object.entries(scriptDist.counts)
    .filter(([k]) => k !== "whitespace" && k !== "punctuation" && scriptDist.ratios[k] > 0.01)
    .map(([k]) => k);
  if (substantive.length <= 1) return 1.0;
  // Mixed scripts get moderate score based on distribution
  const primaryRatio = scriptDist.ratios[substantive[0]] || 0;
  return Math.min(1.0, primaryRatio * 1.5);
}

function computeDensityScore(text, minChars = 50) {
  if (!text) return 0;
  const clean = text.replace(/\s+/g, " ").trim();
  const chars = clean.length;
  if (chars < minChars) return 0.2 + (chars / minChars) * 0.3;
  return Math.min(1.0, chars / minChars);
}

function computeWordValidityScore(text, lang = "eng") {
  if (!text) return 0;
  const tokens = text.split(/\s+/).filter((t) => t.length > 0);
  if (tokens.length === 0) return 0;
  const stopwordSets = {
    eng: ENGLISH_STOPWORDS,
    fra: FRENCH_STOPWORDS,
    ara: ARABIC_STOPWORDS,
  };
  const set = stopwordSets[lang] || ENGLISH_STOPWORDS;
  let valid = 0;
  for (const token of tokens) {
    const lower = token.toLowerCase().replace(/[^\w]/g, "");
    if (lower.length > 0 && /^[\w\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+$/.test(lower)) valid++;
  }
  return valid / tokens.length;
}

function computeConfidence(ocrResult, langResult, profile = {}) {
  if (!ocrResult && !langResult) return { overall: 0, breakdown: {} };

  const charQuality = computeCharQualityScore(ocrResult?.rawText || langResult?.text || "");
  const langConsistency = computeLanguageConsistencyScore(langResult);
  const scriptConsistency = computeScriptConsistencyScore(langResult?.text || "");
  const density = computeDensityScore(langResult?.text || ocrResult?.rawText || "");
  const wordValidity = computeWordValidityScore(langResult?.text || ocrResult?.rawText || "", langResult?.language || "eng");

  // Weighted composite
  const overall = Math.round(
    (charQuality * 0.25 +
      langConsistency * 0.30 +
      scriptConsistency * 0.15 +
      density * 0.15 +
      wordValidity * 0.15) * 100
  );

  const breakdown = {
    charQuality: Math.round(Math.min(1.0, charQuality) * 100),
    langConsistency: Math.round(Math.min(1.0, langConsistency) * 100),
    scriptConsistency: Math.round(Math.min(1.0, scriptConsistency) * 100),
    density: Math.round(Math.min(1.0, density) * 100),
    wordValidity: Math.round(Math.min(1.0, wordValidity) * 100),
  };

  return { overall, breakdown };
}

function determineConfidenceLevel(score) {
  if (score >= 80) return "high";
  if (score >= 50) return "medium";
  return "low";
}

function computeQualityIndicators(text) {
  if (!text) return { lines: 0, words: 0, avgWordLength: 0, diacriticCount: 0, hasArabic: false, hasLatin: false, hasMixedScript: false };
  const lines = text.split("\n").filter((l) => l.trim().length > 0).length;
  const words = text.split(/\s+/).filter((t) => t.length > 0).length;
  const avgWordLength = words > 0 ? text.replace(/\s/g, "").split(/[\s]+/).reduce((a, b) => a + b.length, 0) / words : 0;
  const diacriticCount = (text.match(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g) || []).length;
  const hasArabic = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FB]/.test(text);
  const hasLatin = /[A-Za-z]/.test(text);
  const { primary, isMixed } = detectScript(text);
  return {
    lines,
    words,
    avgWordLength: Math.round(avgWordLength * 10) / 10,
    diacriticCount,
    hasArabic,
    hasLatin,
    hasMixedScript: isMixed,
  };
}

module.exports = {
  computeConfidence,
  determineConfidenceLevel,
  computeQualityIndicators,
  computeCharQualityScore,
  computeLanguageConsistencyScore,
  computeScriptConsistencyScore,
  computeDensityScore,
  computeWordValidityScore,
};
