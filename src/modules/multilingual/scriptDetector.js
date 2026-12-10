/**
 * @fileoverview Script detection for multilingual OCR.
 * Detects Unicode scripts (Arabic, Latin, etc.) and provides per-character
 * and per-region script classification for mixed-script documents.
 * @module modules/multilingual/scriptDetector
 */

const SCRIPT_RANGES = [
  { name: "arabic", pattern: /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FB\uFB50-\uFDFF\uFE70-\uFEFF]/ },
  { name: "latin", pattern: /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/ },
  { name: "digit-western", pattern: /[0-9]/ },
  { name: "digit-arabic-indic", pattern: /[\u0660-\u0669]/ },
  { name: "digit-eastern-arabic", pattern: /[\u06F0-\u06F9]/ },
  { name: "punctuation", pattern: /[!-/:-@\[-`{-~，。؛؟،·•…«»""''`()[\]{}<>_\-=+\\/|]/ },
  { name: "whitespace", pattern: /\s/ },
];

/**
 * Classify a single character by Unicode script/block.
 * @param {string} ch
 * @returns {string} script name
 */
function classifyChar(ch) {
  if (!ch) return "empty";
  for (const range of SCRIPT_RANGES) {
    if (range.pattern.test(ch)) return range.name;
  }
  return "other";
}

/**
 * Detect script distribution in a text string.
 * @param {string} text
 * @returns {{total: number, counts: Object, ratios: Object, primary: string, isMixed: boolean}}
 */
function detectScript(text) {
  if (!text) return { total: 0, counts: {}, ratios: {}, primary: "empty", isMixed: false };
  const counts = {};
  let total = 0;
  for (const ch of text) {
    const script = classifyChar(ch);
    counts[script] = (counts[script] || 0) + 1;
    total++;
  }
  const ratios = {};
  for (const [k, v] of Object.entries(counts)) ratios[k] = v / total;
  let primary = "empty";
  let max = 0;
  for (const [k, v] of Object.entries(counts)) {
    if (v > max) { max = v; primary = k; }
  }
  const substantiveScripts = Object.entries(counts)
    .filter(([k, v]) => k !== "whitespace" && k !== "punctuation" && v / total > 0.01)
    .map(([k]) => k);
  return { total, counts, ratios, primary, isMixed: substantiveScripts.length > 1 };
}

/**
 * Classify each character with its script.
 * @param {string} text
 * @returns {Array<{ch: string, script: string, index: number}>}
 */
function classifyChars(text) {
  if (!text) return [];
  const result = [];
  let idx = 0;
  for (const ch of text) {
    result.push({ ch, script: classifyChar(ch), index: idx++ });
  }
  return result;
}

/**
 * Split text into contiguous segments by primary script (latin vs arabic).
 * Used for per-region / mixed-script handling.
 * @param {string} text
 * @returns {Array<{text: string, script: string, start: number, end: number}>}
 */
function segmentByScript(text) {
  if (!text) return [];
  const segments = [];
  let currentScript = null;
  let currentStart = 0;
  let idx = 0;
  let currentText = "";

  for (const ch of text) {
    let script = classifyChar(ch);
    // Map digit/punct/whitespace to neighboring substantive script
    if (["punctuation", "whitespace", "digit-western", "digit-arabic-indic", "digit-eastern-arabic"].includes(script)) {
      script = currentScript || "other";
    }
    if (script !== currentScript) {
      if (currentText) segments.push({ text: currentText.trim(), script: currentScript, start: currentStart, end: idx });
      currentScript = script;
      currentStart = idx;
      currentText = ch;
    } else {
      currentText += ch;
    }
    idx++;
  }
  if (currentText) segments.push({ text: currentText.trim(), script: currentScript, start: currentStart, end: idx });
  return segments.filter((s) => s.text.length > 0);
}

/**
 * Detect script per line (for per-region/page analysis).
 * @param {string} text
 * @returns {Array<{line: string, script: string, ratios: Object, direction: string}>}
 */
function detectPerLine(text) {
  if (!text) return [];
  return text.split("\n").filter((l) => l.trim().length > 0).map((line) => {
    const d = detectScript(line);
    let direction = "ltr";
    const arabicRatio = (d.counts["arabic"] || 0) / Math.max(1, d.total);
    const latinRatio = (d.counts["latin"] || 0) / Math.max(1, d.total);
    if (arabicRatio > 0.5) direction = "rtl";
    else if (arabicRatio > 0.1 && latinRatio > 0.1) direction = "mixed";
    return { line, script: d.primary, ratios: d.ratios, direction };
  });
}

/**
 * Classify Arabic character subtypes (for RTL/ligature awareness).
 * @param {string} ch
 * @returns {string} "arabic-letter" | "arabic-diacritic" | "arabic-punct" | "arabic-digit" | "other"
 */
function classifyArabicChar(ch) {
  if (!ch) return "other";
  const code = ch.codePointAt(0);
  if (code >= 0x064B && code <= 0x065F) return "arabic-diacritic";
  if (code === 0x0670) return "arabic-diacritic";
  if (code >= 0x06D6 && code <= 0x06ED) return "arabic-diacritic";
  if (code >= 0x0660 && code <= 0x0669) return "arabic-indic-digit";
  if (code >= 0x06F0 && code <= 0x06F9) return "arabic-indic-digit";
  if (code === 0x060C || code === 0x061B || code === 0x061F) return "arabic-punct";
  if (code >= 0x0600 && code <= 0x06FF) return "arabic-letter";
  if (code >= 0x0750 && code <= 0x077F) return "arabic-letter";
  if (code >= 0x08A0 && code <= 0x08FF) return "arabic-letter";
  return "other";
}

module.exports = {
  classifyChar,
  detectScript,
  classifyChars,
  segmentByScript,
  detectPerLine,
  classifyArabicChar,
  SCRIPT_RANGES,
};
