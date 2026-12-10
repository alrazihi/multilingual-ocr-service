/**
 * @fileoverview Enhanced language detection for multilingual OCR.
 * Supports per-document and per-region language detection with script awareness,
 * language combination selection, and confidence scoring.
 * @module modules/multilingual/languageDetector
 */
const { containsArabic } = require("../language/detector");
const { containsFrench } = require("../language/detector");
const { detectScript, segmentByScript, classifyChars } = require("./scriptDetector");

const ENGLISH_STOPWORDS = new Set([
  "the","be","to","of","and","a","in","that","have","i","it","for","not","on","with","he","as","you","do","at","this","but","his","by","from","they","we","say","her","she","or","an","will","my","one","all","would","there","their","what","so","up","out","if","about","who","get","which","go","me","when","make","can","like","time","no","just","him","know","take","people","into","year","your","good","some","could","them","see","other","than","then","now","look","only","come","its","over","think","also","back","after","use","two","how","our","work","first","well","way","even","new","want","because","any","these","give","day","most","us"
]);

const FRENCH_STOPWORDS = new Set([
  "le","la","les","un","une","des","du","de","et","est","en","que","qui","dans","pour","pas","sur","par","avec","plus","son","sa","ses","mais","ou","donc","or","ni","car","se","me","te","vous","nous","ils","elles","ce","ces","cette","cet","mon","ton","notre","votre","leurs","tout","tous","toutes","autre","autres","même","mêmes","aussi","ainsi","alors","après","avant","depuis","durant","hors","jusque","lorsque","parce","parmi","pendant","plein","selon","sans","sauf","sous","suivant","tandis","vers","via","voici","voilà","beaucoup","peu","trop","assez","tellement","si","quand","comment","pourquoi","quoi","où","combien","quel","quelle","quels","quelles","aucun","aucune","certains","certaines","chaque","plusieurs","quelque","quelques","au","aux"
]);

const ARABIC_STOPWORDS = new Set([
  "من","إلى","عن","على","في","هذا","هذه","ذلك","التي","الذي","كان","قد","لا","ما","مع","أو","كل","بين","كما","أي","إذ","إذا","لكن","بل","حتى","مما","فإن","وقد","كان","ال","في","על","עם","זה","שיש","שם","כי","לא","מה","עם","או","כל","בין","כמו","אם","אבל","גם","רק","עד","כי","כי","ואז","אבל","יותר","קצת","הרבה"
]);

function detectEnglishRatio(text) {
  if (!text) return 0;
  const tokens = text.split(/\s+/).filter((t) => t.length > 0);
  if (tokens.length === 0) return 0;
  let engCount = 0;
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (ENGLISH_STOPWORDS.has(lower)) engCount++;
    else if (/^[a-zA-Z]+$/.test(token)) engCount++;
  }
  return engCount / tokens.length;
}

function detectFrenchRatio(text) {
  if (!text) return 0;
  const tokens = text.split(/\s+/).filter((t) => t.length > 0);
  if (tokens.length === 0) return 0;
  let frCount = 0;
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (FRENCH_STOPWORDS.has(lower)) frCount++;
    else if (/^[À-ÖØ-öø-ÿ\u0100-\u017F\s]*$/g.test(token)) frCount++;
  }
  return frCount / tokens.length;
}

function detectArabicRatio(text) {
  if (!text) return 0;
  const tokens = text.split(/\s+/).filter((t) => t.length > 0);
  if (tokens.length === 0) return 0;
  let arCount = 0;
  for (const token of tokens) {
    if (/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FB]/.test(token)) arCount++;
  }
  return arCount / tokens.length;
}

/**
 * Language detection result for a region.
 */
class RegionResult {
  constructor(data = {}) {
    this.text = data.text || "";
    this.language = data.language || "eng";
    this.confidence = data.confidence || 0;
    this.direction = data.direction || "ltr";
    this.containsArabic = data.containsArabic || false;
    this.containsFrench = data.containsFrench || false;
    this.containsEnglish = data.containsEnglish || false;
    this.script = data.script || "latin";
    this.start = data.start || 0;
    this.end = data.end || 0;
  }
}

/**
 * Enhanced language detector with per-region support.
 */
class MultilingualLanguageDetector {
  constructor(opts = {}) {
    this.mode = opts.mode || "fast"; // "fast" | "accurate" | "thorough"
    this.minRegionChars = opts.minRegionChars || 10;
  }

  /**
   * Detect language for whole text.
   * @param {string} text
   * @returns {{language: string, confidence: number, direction: string, containsArabic: boolean, containsFrench: boolean, containsEnglish: boolean}}
   */
  detect(text) {
    if (!text) return { language: "eng", confidence: 0, direction: "ltr", containsArabic: false, containsFrench: false, containsEnglish: true };

    const scriptDist = detectScript(text);
    const containsAr = containsArabic(text);
    const containsFr = containsFrench(text);
    const engRatio = detectEnglishRatio(text);

    const arabicRatio = scriptDist.counts["arabic"] / Math.max(1, scriptDist.total);
    const latinRatio = scriptDist.counts["latin"] / Math.max(1, scriptDist.total);

    let language = "eng";
    let confidence = 0;
    let direction = "ltr";

    const hasMixedScript = scriptDist.isMixed;

    if (containsAr && containsFr) {
      language = "ara+fra";
      confidence = 0.75;
      direction = "ltr";
    } else if (containsAr && engRatio > 0.3) {
      language = "ara+eng";
      confidence = 0.7;
      direction = "mixed";
    } else if (containsFr && engRatio > 0.3) {
      language = "fra+eng";
      confidence = 0.7;
      direction = "ltr";
    } else if (containsAr && !containsFr) {
      language = "ara";
      confidence = Math.min(0.95, arabicRatio * 1.5);
      direction = "rtl";
    } else if (containsFr && !containsAr) {
      language = "fra";
      confidence = Math.min(0.95, latinRatio * 2.0);
      direction = "ltr";
    } else if (engRatio > 0.4 || !containsAr && !containsFr) {
      language = "eng";
      confidence = Math.min(0.95, engRatio);
      direction = "ltr";
    } else {
      language = "ara+fra+eng";
      confidence = 0.6;
      direction = "mixed";
    }

    return {
      language,
      confidence,
      direction,
      containsArabic: containsAr,
      containsFrench: containsFr,
      containsEnglish: engRatio > 0.3,
      script: scriptDist.primary,
      scriptRatios: scriptDist.ratios,
      isMixed: scriptDist.isMixed,
    };
  }

  /**
   * Detect language per region (segmented by script).
   * @param {string} text
   * @returns {{regions: RegionResult[], combined: Object, dominantLanguage: string}}
   */
  detectRegions(text) {
    if (!text) return { regions: [], combined: this.detect(""), dominantLanguage: "eng" };
    const segments = segmentByScript(text);
    const regions = [];
    let pos = 0;
    for (const seg of segments) {
      const segLang = this.detect(seg.text);
      regions.push(new RegionResult({
        text: seg.text,
        language: segLang.language,
        confidence: segLang.confidence,
        direction: segLang.direction,
        containsArabic: segLang.containsArabic,
        containsFrench: segLang.containsFrench,
        containsEnglish: segLang.containsEnglish,
        script: seg.script,
        start: seg.start,
        end: seg.end,
      }));
    }
    const combined = this.detect(text);
    let dominantLanguage = combined.language;
    if (regions.length > 0) {
      const counts = {};
      for (const r of regions) counts[r.language] = (counts[r.language] || 0) + 1;
      dominantLanguage = Object.entries(counts).sort((a,b) => b[1]-a[1])[0][0];
    }
    return { regions, combined, dominantLanguage };
  }

  /**
   * Detect language per line (for per-page analysis).
   * @param {string} text
   * @returns {Array<RegionResult>}
   */
  detectPerLine(text) {
    if (!text) return [];
    const lines = text.split("\n").filter((l) => l.trim().length >= this.minRegionChars);
    return lines.map((line) => {
      const lang = this.detect(line);
      return new RegionResult({
        text: line,
        language: lang.language,
        confidence: lang.confidence,
        direction: lang.direction,
        containsArabic: lang.containsArabic,
        containsFrench: lang.containsFrench,
        containsEnglish: lang.containsEnglish,
        script: lang.script,
        start: 0,
        end: line.length,
      });
    });
  }
}

module.exports = { MultilingualLanguageDetector, RegionResult, detectEnglishRatio, detectFrenchRatio, detectArabicRatio };
