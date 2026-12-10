/**
 * @fileoverview Pipeline orchestration — chains all modules into a single runnable pipeline.
 * @module modules/pipeline
 */
const { PipelineResult } = require("../../contracts/contracts");
const { ImagePreprocessor } = require("../preprocessing/preprocessor");
const { OcrPostProcessor } = require("../postprocessing/postprocessor");
const { LanguageDetector } = require("../language/detector");
const { DocumentClassifier } = require("../classification/classifier");
const { ConfidenceEvaluator } = require("../confidence/evaluator");
const { ResultSerializer } = require("../serialization/serializer");
const { FilesystemStorage, NullStorage } = require("../storage/storage");
class OcrPipeline {
  constructor(container = {}) {
    this.container = container || {};
    this.preprocessor = container.preprocessor || new ImagePreprocessor();
    this.postProcessor = container.postProcessor || new OcrPostProcessor();
    this.languageDetector = container.languageDetector || new LanguageDetector();
    this.classifier = container.classifier || new DocumentClassifier();
    this.confidenceEvaluator = container.confidenceEvaluator || new ConfidenceEvaluator();
    this.serializer = container.serializer || new ResultSerializer();
    this.storage = container.storage || new NullStorage();
  }

  async run(document, engine, profile = {}) {
    const start = Date.now();
    const stages = [];
    const warnings = [];
    const errors = [];

    let result = new PipelineResult({ document, meta: { startTime: start } });

    try {
      // 1. Validation
      stages.push({ name: "validation", startedAt: Date.now() - start });
      const validator = this.container.fileValidator || null;
      if (validator) {
        const vr = await validator.validate(document, profile);
        if (!vr.valid) errors.push(...vr.errors);
        warnings.push(...vr.warnings);
      }

      // 2. Rendering (PDF -> image)
      stages.push({ name: "rendering", startedAt: Date.now() - start });
      const renderer = this.container.documentRenderer || null;
      let imageBuffer;
      if (renderer) {
        imageBuffer = await renderer.render(document, profile);
      } else if (document.buffer) {
        imageBuffer = document.buffer;
      } else if (document.filePath) {
        const fs = require("fs");
        imageBuffer = fs.readFileSync(document.filePath);
      } else {
        throw new Error("No renderable image content");
      }

      // 3. Preprocessing
      stages.push({ name: "preprocessing", startedAt: Date.now() - start });
      const prep = await this.preprocessor.preprocess(document, profile);

      // 4. OCR via engine adapter
      stages.push({ name: "ocr", startedAt: Date.now() - start });
      const lang = profile.lang || "eng";
      let ocrResult;
      if (!engine || typeof engine.recognize !== "function") {
        throw new Error("OCR engine adapter not provided");
      }
      ocrResult = await engine.recognize(prep.processedBuffer, lang, profile);

      // 5. Language detection
      stages.push({ name: "language-detection", startedAt: Date.now() - start });
      const langResult = this.languageDetector.detect(ocrResult.rawText);

      // 6. Post-processing
      stages.push({ name: "post-processing", startedAt: Date.now() - start });
      const postResult = this.postProcessor.process(ocrResult, profile);

      // 7. Structure extraction
      stages.push({ name: "structure-extraction", startedAt: Date.now() - start });
      const structure = { blocks: [], paragraphs: [], headings: [], lines: postResult.wordFrequency.map(w => ({ text: w.word, count: w.count })) };

      // 8. Classification
      stages.push({ name: "classification", startedAt: Date.now() - start });
      const classification = this.classifier.classify(postResult.text, postResult);

      // 9. Confidence evaluation
      stages.push({ name: "confidence-evaluation", startedAt: Date.now() - start });
      const confidence = this.confidenceEvaluator.evaluate(ocrResult.confidence || 0);

      // 10. Serialization
      stages.push({ name: "serialization", startedAt: Date.now() - start });

      result.preprocessing = prep;
      result.ocr = ocrResult;
      result.language = langResult;
      result.postProcess = postResult;
      result.structure = structure;
      result.classification = classification;
      result.confidence = confidence;
      result.meta = {
        documentId: document.metadata?.documentId || Date.now().toString(),
        status: errors.length ? "failed" : "completed",
        errors,
        warnings,
        processingTime: Date.now() - start,
        stages,
      };
    } catch (err) {
      errors.push(err.message);
      result.meta = {
        documentId: document.metadata?.documentId || Date.now().toString(),
        status: "failed",
        errors,
        warnings,
        processingTime: Date.now() - start,
        stages,
      };
    }

    return result;
  }
}

module.exports = { OcrPipeline, NullStorage };
