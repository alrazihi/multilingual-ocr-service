/**
 * @fileoverview Multilingual OCR subsystem — unified exports.
 * Provides script detection, language detection (per-region),
 * confidence scoring, dictionary-assisted correction, scan recovery,
 * normalization policies, and multilingual pipeline orchestration.
 * Supports Arabic (RTL, ligatures, diacritics, hamza, numerals),
 * French (accents, œ/æ, terminology), and English enterprise documents.
 * @module modules/multilingual
 */
const scriptDetector = require("./scriptDetector");
const languageDetector = require("./languageDetector");
const confidence = require("./confidence");
const dictionary = require("./dictionary");
const scanRecovery = require("./scanRecovery");
const normalization = require("./normalization");
const multilingualPipeline = require("./multilingualPipeline");

module.exports = {
  // Script detection
  classifyChar: scriptDetector.classifyChar,
  detectScript: scriptDetector.detectScript,
  classifyChars: scriptDetector.classifyChars,
  segmentByScript: scriptDetector.segmentByScript,
  detectPerLine: scriptDetector.detectPerLine,
  classifyArabicChar: scriptDetector.classifyArabicChar,
  SCRIPT_RANGES: scriptDetector.SCRIPT_RANGES,

  // Language detection
  MultilingualLanguageDetector: languageDetector.MultilingualLanguageDetector,
  RegionResult: languageDetector.RegionResult,
  detectEnglishRatio: languageDetector.detectEnglishRatio,
  detectFrenchRatio: languageDetector.detectFrenchRatio,
  detectArabicRatio: languageDetector.detectArabicRatio,

  // Confidence scoring
  computeConfidence: confidence.computeConfidence,
  determineConfidenceLevel: confidence.determineConfidenceLevel,
  computeQualityIndicators: confidence.computeQualityIndicators,

  // Dictionary-assisted correction
  DictionaryAssistedCorrector: dictionary.DictionaryAssistedCorrector,
  COMMON_FRENCH_WORDS: dictionary.COMMON_FRENCH_WORDS,
  COMMON_ENGLISH_WORDS: dictionary.COMMON_ENGLISH_WORDS,
  COMMON_ARABIC_WORDS: dictionary.COMMON_ARABIC_WORDS,

  // Scan recovery
  assessOcrLikelihood: scanRecovery.assessOcrLikelihood,
  ScanRecoveryAnalyzer: scanRecovery.ScanRecoveryAnalyzer,
  getEnhancementStrategies: scanRecovery.getEnhancementStrategies,

  // Normalization policies
  ArabicNormalizationPolicy: normalization.ArabicNormalizationPolicy,
  FrenchNormalizationPolicy: normalization.FrenchNormalizationPolicy,
  EnglishNormalizationPolicy: normalization.EnglishNormalizationPolicy,
  NormalizationPolicy: normalization.NormalizationPolicy,

  // Multilingual pipeline
  MultilingualPipeline: multilingualPipeline.MultilingualPipeline,
  MultilingualPipelineResult: multilingualPipeline.MultilingualPipelineResult,
};
