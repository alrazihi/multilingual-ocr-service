/**
 * @fileoverview Language detection module.
 * @module modules/language
 */
const containsArabic = (text) => {
  if (!text) return false;
  const m = text.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g);
  if (!m) return false;
  const total = text.replace(/\s/g, "").length;
  return m.length / total > 0.3;
};

const containsFrench = (text) => {
  if (!text) return false;
  const m = text.match(/[À-ÖØ-öø-ÿ\u0100-\u017F]/g);
  if (!m) return false;
  const total = text.replace(/\s/g, "").length;
  return m.length / total > 0.05;
};

class LanguageDetector {
  constructor(opts = {}) {
    this.mode = opts.mode || "fast";
  }

  detect(text) {
    const hasArabic = containsArabic(text);
    const hasFrench = containsFrench(text);

    if (hasArabic && !hasFrench) return { language: "ara", confidence: 0.9, direction: "rtl", containsArabic: true, containsFrench: false };
    if (hasFrench && !hasArabic) return { language: "fra", confidence: 0.9, direction: "ltr", containsArabic: false, containsFrench: true };
    if (hasArabic && hasFrench) return { language: "ara+fra", confidence: 0.7, direction: "ltr", containsArabic: true, containsFrench: true };
    return { language: "eng", confidence: 0.5, direction: "ltr", containsArabic: false, containsFrench: false };
  }
}

module.exports = { LanguageDetector, containsArabic, containsFrench };
