/**
 * @fileoverview Low-quality scan recovery for OCR.
 * Assesses OCR likelihood quality and recommends image enhancement or
 * alternative OCR strategies for difficult scans.
 * @module modules/multilingual/scanRecovery
 */

function assessOcrLikelihood(text) {
  if (!text) return { score: 0, level: "critical", recommendations: ["empty_text"] };
  const lines = text.split("\n").filter((l) => l.trim().length > 0);
  const words = text.split(/\s+/).filter((t) => t.length > 0);
  const totalChars = text.replace(/\s/g, "").length;

  // Density
  const densityScore = Math.min(1.0, words.length / 5); // 5+ words = full score
  // Word length distribution
  const avgWordLength = words.length > 0 ? totalChars / words.length : 0;
  const wordLengthScore = avgWordLength > 3 && avgWordLength < 12 ? 1.0 : avgWordLength >= 2 && avgWordLength <= 15 ? 0.6 : 0.3;
  // Special character noise ratio
  const specialChars = (text.match(/[^\x20-\x7E\u00A0-\u024F\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\s]/g) || []).length;
  const specialRatio = totalChars > 0 ? specialChars / totalChars : 0;
  const specialScore = 1.0 - Math.min(1.0, specialRatio * 10);
  // Arabic dots/diacritics density (noise indicator)
  const diacriticChars = (text.match(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g) || []).length;
  const diacriticRatio = totalChars > 0 ? diacriticChars / totalChars : 0;
  const diacriticScore = 1.0 - Math.min(1.0, diacriticRatio * 5);
  // Repetition (same char repeated)
  const repeated = (text.match(/(.)\1{3,}/g) || []).length;
  const repeatScore = repeated === 0 ? 1.0 : Math.max(0, 1.0 - repeated * 0.1);

  const score = Math.round((densityScore * 0.2 + wordLengthScore * 0.2 + specialScore * 0.2 + diacriticScore * 0.15 + repeatScore * 0.25) * 100);

  let level = "critical";
  if (score >= 80) level = "good";
  else if (score >= 50) level = "acceptable";
  else if (score >= 30) level = "poor";

  const recommendations = [];
  if (specialRatio > 0.2) recommendations.push("strip_special_chars");
  if (diacriticRatio > 0.3) recommendations.push("assess_diacritics_noise");
  if (lines.length < 2) recommendations.push("check_line_segmentation");
  if (avgWordLength < 2) recommendations.push("possible_over_segmentation");
  if (repeated > 0) recommendations.push("remove_repeated_characters");

  return { score, level, recommendations, metrics: { densityScore, wordLengthScore, specialScore, diacriticScore, repeatScore, specialRatio, diacriticRatio } };
}

const RECOMMENDATION_TEXT = {
  strip_special_chars: "OCR output contains excessive special characters. Re-process with tighter Unicode allowlist or increased preprocessing.",
  assess_diacritics_noise: "High diacritic density detected. May indicate noise. Consider stripDiacritics during preprocessing or manual review.",
  check_line_segmentation: "Very few lines detected. Check page layout — may be a table or multi-column document requiring segmentation.",
  possible_over_segmentation: "Words are very short — may indicate over-segmentation. Try enhancing sharpness or lower preprocessing weight.",
  remove_repeated_characters: "Repeated characters detected. Apply repetition cleanup but verify against ground truth before overwriting.",
  empty_text: "No text detected. Document may be blank, inverted, or require higher DPI.",
};

function recommendForLevel(level) {
  const recs = [];
  if (level === "critical") recs.push("ocr_recovery_required");
  else if (level === "poor") recs.push("review_recommended", "enhance_preprocessing");
  else if (level === "acceptable") recs.push("manual_spot_check");
  return recs;
}

function getEnhancementStrategies(level, lang) {
  const strategies = [];
  if (level === "critical" || level === "poor") {
    strategies.push("increase_dpi", "sharpen", "contrast_boost");
    if (lang?.includes("ara")) strategies.push("rtl_binarization");
    if (lang?.includes("fra")) strategies.push("latin_smoothing");
  }
  if (level === "critical") {
    strategies.push("deskew_rotate", "inversion_check");
  }
  return strategies;
}

class ScanRecoveryAnalyzer {
  constructor(opts = {}) {
    this.threshold = opts.threshold || 50;
  }

  analyze(text, lang) {
    const likelihood = assessOcrLikelihood(text);
    const needsRecovery = likelihood.score < this.threshold;
    return {
      ...likelihood,
      needsRecovery,
      recommendations: [...likelihood.recommendations, ...recommendForLevel(likelihood.level)].map((r) => ({
        code: r,
        text: RECOMMENDATION_TEXT[r] || r,
      })),
      strategies: getEnhancementStrategies(likelihood.level, lang),
    };
  }
}

module.exports = { assessOcrLikelihood, recommendForLevel, getEnhancementStrategies, ScanRecoveryAnalyzer, RECOMMENDATION_TEXT };
