/**
 * @fileoverview Multilingual OCR pipeline orchestrator.
 * Chains language detection, script detection, normalization,
 * confidence scoring, and scan recovery into a single runnable pipeline.
 * @module modules/multilingual/multilingualPipeline
 */
const { MultilingualLanguageDetector, RegionResult } = require("./languageDetector");
const { computeConfidence, determineConfidenceLevel, computeQualityIndicators } = require("./confidence");
const { ScanRecoveryAnalyzer, assessOcrLikelihood } = require("./scanRecovery");
const { NormalizationPolicy, ArabicNormalizationPolicy, FrenchNormalizationPolicy } = require("./normalization");
const { DictionaryAssistedCorrector } = require("./dictionary");
const { detectScript, segmentByScript } = require("./scriptDetector");
const { processArabicPipeline } = require("../../arabicPipeline");
const { processFrenchPipeline } = require("../../frenchPipeline");

class MultilingualPipelineResult {
  constructor(data = {}) {
    this.rawText = data.rawText || "";
    this.normalizedText = data.normalizedText || "";
    this.correctedText = data.correctedText || "";
    this.language = data.language || "eng";
    this.confidence = data.confidence || { overall: 0, breakdown: {} };
    this.confidenceLevel = data.confidenceLevel || "low";
    this.direction = data.direction || "ltr";
    this.containsArabic = data.containsArabic || false;
    this.containsFrench = data.containsFrench || false;
    this.containsEnglish = data.containsEnglish || false;
    this.script = data.script || "latin";
    this.isMixed = data.isMixed || false;
    this.regions = data.regions || [];
    this.normalization = data.normalization || { raw: "", normalized: "", changed: false };
    this.scanRecovery = data.scanRecovery || null;
    this.qualityIndicators = data.qualityIndicators || {};
    this.pipelineStages = data.pipelineStages || [];
    this.metadata = data.metadata || {};
  }
}

class MultilingualPipeline {
  constructor(opts = {}) {
    this.languageDetector = opts.languageDetector || new MultilingualLanguageDetector({ mode: opts.detectionMode || "fast" });
    this.normalizationPolicy = opts.normalizationPolicy || new NormalizationPolicy(opts.normalization || {});
    this.dictionaryCorrector = opts.dictionaryCorrector || new DictionaryAssistedCorrector({ correctToCommonWords: false });
    this.scanRecovery = opts.scanRecovery || new ScanRecoveryAnalyzer({ threshold: opts.scanRecoveryThreshold || 50 });
    this.detectionMode = opts.detectionMode || "fast";
    this.enablePerRegion = opts.enablePerRegion !== false;
    this.enableScanRecovery = opts.enableScanRecovery !== false;
    this.enableDictionaryCorrection = opts.enableDictionaryCorrection || false;
    this.normalization = opts.normalization || {};
  }

  /**
   * Run the full multilingual OCR pipeline on raw OCR text.
   * @param {string} rawText - Raw OCR output text
   * @param {Object} options - Additional options
   * @returns {Promise<MultilingualPipelineResult>}
   */
  async run(rawText, options = {}) {
    const start = Date.now();
    const stages = [];
    const warnings = [];

    let text = rawText || "";
    const language = options.language || null;
    const profile = options.profile || {};

    // Stage 1: Script detection
    stages.push({ name: "script-detection", startedAt: Date.now() - start });
    const scriptDist = detectScript(text);

    // Stage 2: Language detection
    stages.push({ name: "language-detection", startedAt: Date.now() - start });
    const langResult = this.languageDetector.detect(text);
    let effectiveLanguage = language || langResult.language;

    // Stage 3: Per-region detection (if enabled)
    let regions = [];
    if (this.enablePerRegion && text.length > 50) {
      stages.push({ name: "per-region-detection", startedAt: Date.now() - start });
      const regionResult = this.languageDetector.detectRegions(text);
      regions = regionResult.regions;
      effectiveLanguage = options.language || regionResult.dominantLanguage || langResult.language;
    }

    // Stage 4: Normalization (preserves raw + produces normalized)
    stages.push({ name: "normalization", startedAt: Date.now() - start });
    const normalization = this.normalizationPolicy.apply(text, effectiveLanguage);

    // Stage 5: Language-specific pipelines
    stages.push({ name: "language-pipelines", startedAt: Date.now() - start });
    let arabicResult = null;
    let frenchResult = null;

    // Always run both pipelines to get full analysis
    arabicResult = processArabicPipeline(normalization.normalized, {
      normalizeHamza: this.normalization.arabic?.normalizeHamza || false,
      normalizeTaMarbuta: this.normalization.arabic?.normalizeTaMarbuta || false,
      normalizeAlifMaqsura: this.normalization.arabic?.normalizeAlifMaqsura || false,
      normalizeTatweel: this.normalization.arabic?.normalizeTatweel || false,
      removeDiacritics: this.normalization.arabic?.removeDiacritics || false,
      convertNumerals: this.normalization.arabic?.convertNumerals || false,
      applyOcrCorrections: this.normalization.arabic?.applyOcrCorrections || false,
    });

    frenchResult = processFrenchPipeline(normalization.normalized, {
      accentMode: this.normalization.french?.accentMode || "default",
    });

    // Merge results
    const normalizedText = arabicResult.normalizedText || frenchResult.normalizedText || normalization.normalized;
    const correctedText = this.dictionaryCorrector.correct(normalizedText);

    // Stage 6: Confidence scoring
    stages.push({ name: "confidence-scoring", startedAt: Date.now() - start });
    const confidence = computeConfidence({ rawText: text }, { text: correctedText, language: effectiveLanguage, ...langResult });
    const confidenceLevel = determineConfidenceLevel(confidence.overall);

    // Stage 7: Scan recovery (if enabled)
    let scanRecovery = null;
    if (this.enableScanRecovery) {
      stages.push({ name: "scan-recovery", startedAt: Date.now() - start });
      scanRecovery = assessOcrLikelihood(text);
    }

    // Stage 8: Quality indicators
    const qualityIndicators = computeQualityIndicators(text);

    stages.push({ name: "finalize", startedAt: Date.now() - start });

    return new MultilingualPipelineResult({
      rawText: text,
      normalizedText,
      correctedText,
      language: effectiveLanguage,
      confidence,
      confidenceLevel,
      direction: langResult.direction,
      containsArabic: langResult.containsArabic || arabicResult.containsArabic || false,
      containsFrench: langResult.containsFrench || frenchResult.containsFrench || false,
      containsEnglish: langResult.containsEnglish || detectEnglishRatio(text) > 0.3,
      script: langResult.script,
      isMixed: langResult.isMixed,
      regions,
      normalization,
      scanRecovery,
      qualityIndicators,
      pipelineStages: stages,
      metadata: {
        processingTime: Date.now() - start,
        originalLanguage: langResult.language,
        warnings,
      },
    });
  }

  /**
   * Run per-region pipeline for mixed-script documents.
   * @param {string} rawText
   * @param {Object} options
   */
  async runPerRegion(rawText, options = {}) {
    if (!rawText) return { regions: [], combined: null };
    const segments = segmentByScript(rawText);
    const results = [];
    for (const seg of segments) {
      const res = await this.run(seg.text, { ...options, language: seg.script === "arabic" ? "ara" : "eng" });
      results.push({ segment: seg, result: res });
    }
    return { regions: results, combined: await this.run(rawText, options) };
  }
}

function detectEnglishRatio(text) {
  if (!text) return 0;
  const tokens = text.split(/\s+/).filter((t) => t.length > 0);
  if (tokens.length === 0) return 0;
  let engCount = 0;
  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (/^[a-zA-Z]+$/.test(lower)) engCount++;
  }
  return engCount / tokens.length;
}

module.exports = {
  MultilingualPipeline,
  MultilingualPipelineResult,
  detectEnglishRatio,
};
