function normalizeArabicText(text, options = {}) {
  if (!text) return "";
  const {
    normalizeHamza = false,
    normalizeTaMarbuta = false,
    normalizeAlifMaqsura = false,
    normalizeTatweel = false,
    removeDiacritics = false,
  } = options;
  let normalized = text;
  if (normalizeHamza) {
    normalized = normalized.replace(/[أإآٱ]/g, "ا");
  }
  if (normalizeTaMarbuta) {
    normalized = normalized.replace(/ة/g, "ه");
  }
  if (normalizeAlifMaqsura) {
    normalized = normalized.replace(/ى/g, "ي");
  }
  if (normalizeTatweel) {
    normalized = normalized.replace(/ـ/g, "");
  }
  if (removeDiacritics) {
    normalized = normalized.replace(/[\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E8\u06EA-\u06ED]/g, "");
  }
  return normalized.trim();
}

function convertToEasternArabicNumerals(text) {
  if (!text) return "";
  const easternNumerals = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
  return text.replace(/[0-9]/g, (d) => easternNumerals[parseInt(d, 10)]);
}

function fixArabicSpacing(text) {
  if (!text) return "";
  let fixed = text;
  fixed = fixed.replace(/\s+/g, " ");
  fixed = fixed.replace(/\s+([،؛.!?])/g, "$1");
  fixed = fixed.replace(/([،؛.!?])(?=[^\s\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF])/g, "$1 ");
  fixed = fixed.replace(/([\(\)\[\]\{\}«»""''`])\s*/g, (match, p1) => {
    const opening = /^[\(\[\{«"''`]$/.test(p1);
    const closing = /^[\)\]\}.»"''`]$/.test(p1);
    if (opening) return `${p1} `;
    if (closing) return ` ${p1}`;
    return ` ${p1} `;
  });
  return fixed.trim();
}

function normalizeArabicPunctuation(text) {
  if (!text) return "";
  let normalized = text;
  normalized = normalized.replace(/\.{2,}/g, ".");
  normalized = normalized.replace(/([.!?])\1+/g, "$1");
  normalized = normalized.replace(/[`'"]+/g, '"');
  normalized = normalized.replace(/…/g, "...");
  normalized = normalized.replace(/–/g, "-");
  normalized = normalized.replace(/—/g, "-");
  return normalized;
}

function reconstructLamAlef(text) {
  if (!text) return "";
  return text
    .replace(/ل\s+ا/g, "لا")
    .replace(/ل\s+أ/g, "لأ")
    .replace(/ل\s+إ/g, "لإ")
    .replace(/ل\s+آ/g, "لآ");
}

const ARABIC_OCR_CORRECTIONS = [
  [/رː/g, "را"],
  [/ٰ/g, ""],
  [/أ/g, "ا"],
  [/إ/g, "ا"],
  [/آ/g, "ا"],
];

function applyCommonArabicOcrCorrections(text) {
  if (!text) return "";
  let corrected = text;
  for (const [pattern, replacement] of ARABIC_OCR_CORRECTIONS) {
    corrected = corrected.replace(pattern, replacement);
  }
  return corrected;
}

function validateArabicDots(text) {
  if (!text) return "";
  return text
    .replace(/[ـ]{2,}/g, "ـ")
    .replace(/([^\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF])\.{2,}/g, "$1")
    .replace(/\.{2,}([^\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF])/g, "$1")
    .trim();
}

function tokenizeArabicText(text) {
  if (!text) return [];
  return text
    .replace(/[^\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\s]/g, "")
    .split(/\s+/)
    .filter((word) => word.length > 0);
}

function filterNonsenseArabicWords(text) {
  if (!text) return "";
  const tokens = tokenizeArabicText(text);
  const filtered = tokens.filter((token) => {
    if (token.length === 1) return true;
    if (token.length > 20) return false;
    const dotCount = (token.match(/[ًٌٍَُِّْ]/g) || []).length;
    if (dotCount > token.length * 0.8) return false;
    const arabicRatio = (token.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g) || []).length / token.length;
    if (arabicRatio < 0.5) return false;
    return true;
  });
  return filtered.join(" ");
}

function enforceRtlDirection(text) {
  if (!text) return "";
  const hasArabic = containsArabic(text);
  if (!hasArabic) return text;
  const rtlMark = "\u200F";
  const cleaned = text.replace(/\u200F/g, "").trim();
  if (/^[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(cleaned)) {
    return `${rtlMark}${cleaned}`;
  }
  return cleaned;
}

const ARABIC_STOPWORDS = new Set([
  "من",
  "إلى",
  "عن",
  "على",
  "في",
  "هذا",
  "هذه",
  "ذلك",
  "التي",
  "الذي",
  "كان",
  "قد",
  "لا",
  "ما",
  "مع",
  "أو",
  "كل",
  "بين",
  "كما",
  "أي",
  "منها",
  "إذ",
  "إذا",
  "لكن",
  "بل",
  "حتى",
  "مما",
  "فإن",
  "وقد",
]);

function removeArabicStopwords(text) {
  if (!text) return "";
  const tokens = tokenizeArabicText(text);
  const filtered = tokens.filter((token) => !ARABIC_STOPWORDS.has(token));
  return filtered.join(" ");
}

function getArabicTextStatistics(text) {
  if (!text) return { words: 0, characters: 0, arabicCharacters: 0, uniqueWords: 0, stopwordsRemoved: 0 };
  const tokens = tokenizeArabicText(text);
  const words = tokens.length;
  const characters = text.replace(/\s/g, "").length;
  const arabicMatches = text.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g);
  const arabicCharacters = arabicMatches ? arabicMatches.length : 0;
  const uniqueWords = new Set(tokens).size;
  const stopwordsRemoved = tokens.filter((token) => ARABIC_STOPWORDS.has(token)).length;
  return { words, characters, arabicCharacters, uniqueWords, stopwordsRemoved };
}

function containsArabic(text) {
  if (!text) return false;
  const arabicMatches = text.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g);
  if (!arabicMatches) return false;
  const totalChars = text.replace(/\s/g, "").length;
  return arabicMatches.length / totalChars > 0.3;
}

function detectTextDirection(text) {
  if (!text) return "ltr";
  const arabicMatches = text.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g);
  if (!arabicMatches) return "ltr";
  const totalChars = text.replace(/\s/g, "").length;
  const arabicRatio = arabicMatches.length / totalChars;
  if (arabicRatio > 0.5) return "rtl";
  if (arabicRatio > 0.1) return "mixed";
  return "ltr";
}

function cleanOcrText(text, options = {}) {
  if (!text) return "";
  const { preserveFrench = true, preserveUnicode = true } = options;
  let cleaned = text.replace(/\s+/g, " ");
  if (preserveFrench || preserveUnicode) {
    // Preserve ASCII printable + Latin-1 Supplement + Latin Extended-A + Arabic blocks
    // \x20-\x7E = ASCII printable
    // \u00A0-\u024F = Latin-1 Supplement + Latin Extended-A (covers French accents, œ, æ, etc.)
    // \u0600-\u06FF = Arabic
    // \u0750-\u077F = Arabic Supplement
    // \u08A0-\u08FF = Arabic Extended-A
    cleaned = cleaned.replace(/[^\x20-\x7E\u00A0-\u024F\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g, "");
  } else {
    cleaned = cleaned.replace(/[^\x20-\x7E\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g, "");
  }
  return cleaned.trim();
}

const ARABIC_PREFIXES = new Set(["ال", "لل", "و", "ف", "ب", "ك", "ل", "ي", "ت", "ن", "س", "أ", "إ", "آ", "م", "ه", "ها", "هم", "هن", "كم", "كن", "نا"]);
const ARABIC_SUFFIXES = new Set(["ون", "ات", "ين", "ان", "تا", "تين", "ات", "اء", "و", "ا", "ة", "ه", "ها", "هم", "هن", "كم", "كن", "نا", "ي"]);
const ARABIC_VERB_PATTERNS = {
  I: /^[وف][ا].*[ى]$/,
  II: /^.*ّ.*$/,
  III: /^.*[ا].*[ى]$/,
  IV: /^[أا].*[ى]$/,
  V: /^.*ت.*$/,
  VI: /^.*[ت].*[ى]$/,
  VII: /^[أن].*[ى]$/,
  VIII: /^.*[ت].*$/,
  IX: /^.*[ع].*[ى]$/,
  X: /^[است].*[ى]$/,
  I_REFLEXIVE: /^[ت][ا].*[ى]$/,
  COMMON: /^[ي].*[ى]$/,
};

function getArabicMorphologicalHints(text) {
  if (!text) return { prefixes: [], suffixes: [], likelyRoots: [] };
  const tokens = tokenizeArabicText(text);
  const prefixes = [];
  const suffixes = [];
  const likelyRoots = [];
  const verbPatterns = [];
  const nounPatterns = [];
  const namedEntities = [];
  const arabicLetters = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g;

  for (const token of tokens) {
    if (token.length < 3) continue;
    const hasArabic = (token.match(arabicLetters) || []).length;
    if (hasArabic < 2) continue;

    for (const prefix of ARABIC_PREFIXES) {
      if (token.startsWith(prefix) && token.length > prefix.length + 1) {
        prefixes.push({ token, prefix, remaining: token.slice(prefix.length) });
        break;
      }
    }
    for (const suffix of ARABIC_SUFFIXES) {
      if (token.endsWith(suffix) && token.length > suffix.length + 1) {
        suffixes.push({ token, suffix, remaining: token.slice(0, -suffix.length) });
        break;
      }
    }
    if (token.length >= 3 && token.length <= 6 && !prefixes.some((p) => p.token === token) && !suffixes.some((s) => s.token === token)) {
      likelyRoots.push(token);
    }

    for (const [form, pattern] of Object.entries(ARABIC_VERB_PATTERNS)) {
      if (pattern.test(token)) {
        verbPatterns.push({ token, form });
        break;
      }
    }

    if (token.length >= 4 && token.startsWith("ال") && !namedEntities.some((n) => n.token === token)) {
      namedEntities.push({ token, type: "definite noun" });
    }
    if (hasArabic >= 3 && /[A-Z]/.test(token)) {
      namedEntities.push({ token, type: "proper noun" });
    }
  }

  return {
    prefixes: prefixes.slice(0, 20),
    suffixes: suffixes.slice(0, 20),
    likelyRoots: [...new Set(likelyRoots)].slice(0, 20),
    verbPatterns: verbPatterns.slice(0, 20),
    nounPatterns: nounPatterns.slice(0, 20),
    namedEntities: namedEntities.slice(0, 20),
  };
}

function getArabicTextComplexity(text) {
  if (!text) return { score: 0, level: "unknown" };
  const tokens = tokenizeArabicText(text);
  if (tokens.length === 0) return { score: 0, level: "unknown" };

  const avgWordLength = tokens.reduce((sum, t) => sum + t.length, 0) / tokens.length;
  const longWords = tokens.filter((t) => t.length > 7).length;
  const diacriticCount = (text.match(/[ًٌٍَُِّْ]/g) || []).length;
  const lamPrefixCount = (text.match(/ل\s/g) || []).length;

  const score = Math.min(100, Math.round((avgWordLength * 5) + (longWords * 3) + (diacriticCount * 0.5) + (lamPrefixCount * 2)));

  let level = "simple";
  if (score > 60) level = "complex";
  else if (score > 35) level = "moderate";

  return { score, level, avgWordLength, longWords, diacriticCount, lamPrefixCount };
}

function summarizeArabicText(text, maxSentences = 3) {
  if (!text) return "";
  const sentences = text.replace(/[\.!?؟]+/g, ".").split(".").filter((s) => s.trim().length > 0);
  if (sentences.length <= maxSentences) return text.trim();
  const scored = sentences.map((sentence, index) => {
    const words = sentence.trim().split(/\s+/);
    const wordCount = words.length;
    const hasNumbers = (sentence.match(/[0-9]/g) || []).length;
    const score = wordCount - hasNumbers * 0.5 + (index === 0 ? 2 : 0);
    return { sentence: sentence.trim(), score, index };
  });
  scored.sort((a, b) => b.score - a.score);
  const topSentences = scored.slice(0, maxSentences).sort((a, b) => a.index - b.index);
  return topSentences.map((s) => s.sentence).join(". ") + ".";
}

function processArabicPipeline(text, options = {}) {
  const {
    normalizeHamza = false,
    normalizeTaMarbuta = false,
    normalizeAlifMaqsura = false,
    normalizeTatweel = false,
    removeDiacritics = false,
    convertNumerals = false,
    applyOcrCorrections = false,
  } = options;

  const cleanedText = cleanOcrText(text);
  const arabicDetected = containsArabic(cleanedText);
  const direction = detectTextDirection(cleanedText);
  const normalizedText = arabicDetected
    ? normalizeArabicText(cleanedText, { normalizeHamza, normalizeTaMarbuta, normalizeAlifMaqsura, normalizeTatweel, removeDiacritics })
    : cleanedText;
  const correctedText = applyOcrCorrections ? applyCommonArabicOcrCorrections(normalizedText) : normalizedText;
  const dotsValidatedText = validateArabicDots(correctedText);
  const nonsenseFilteredText = filterNonsenseArabicWords(dotsValidatedText);
  const easternNumeralsText = convertNumerals ? convertToEasternArabicNumerals(nonsenseFilteredText) : nonsenseFilteredText;
  const spacingFixedText = fixArabicSpacing(easternNumeralsText);
  const lamAlefReconstructed = reconstructLamAlef(spacingFixedText);
  const punctuationFixedText = normalizeArabicPunctuation(lamAlefReconstructed);
  const rtlEnforcedText = enforceRtlDirection(punctuationFixedText);
  const withoutStopwords = removeArabicStopwords(normalizedText);
  const statistics = getArabicTextStatistics(normalizedText);
  const morphologicalHints = arabicDetected ? getArabicMorphologicalHints(normalizedText) : null;
  const summary = arabicDetected ? summarizeArabicText(rtlEnforcedText) : null;
  const complexity = arabicDetected ? getArabicTextComplexity(normalizedText) : null;

  return {
    text: cleanedText,
    normalizedText,
    correctedText,
    dotsValidatedText,
    nonsenseFilteredText,
    easternNumeralsText,
    spacingFixedText,
    lamAlefReconstructed,
    punctuationFixedText,
    rtlEnforcedText,
    withoutStopwords,
    containsArabic: arabicDetected,
    direction,
    statistics,
    morphologicalHints,
    summary,
    complexity,
  };
}

module.exports = {
  processArabicPipeline,
  normalizeArabicText,
  convertToEasternArabicNumerals,
  fixArabicSpacing,
  normalizeArabicPunctuation,
  reconstructLamAlef,
  applyCommonArabicOcrCorrections,
  validateArabicDots,
  filterNonsenseArabicWords,
  enforceRtlDirection,
  removeArabicStopwords,
  tokenizeArabicText,
  getArabicTextStatistics,
  getArabicMorphologicalHints,
  getArabicTextComplexity,
  summarizeArabicText,
  containsArabic,
  detectTextDirection,
  cleanOcrText,
};
