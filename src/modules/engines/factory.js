/**
 * @fileoverview OCR engine factory — creates engine adapters by name.
 * @module modules/engines/factory
 */
const { TesseractJsAdapter } = require("./tesseract-js-adapter");
const { NativeTesseractAdapter } = require("./native-tesseract-adapter");
const { PaddleOcrAdapter } = require("./paddleocr-adapter");
const { EasyOcrAdapter } = require("./easyocr-adapter");
const { CommercialOcrAdapter } = require("./commercial-adapter");
const { OcrEngineInterface } = require("./ocr-engine-interface");

function createEngine(name, opts = {}) {
  switch (name) {
    case "tesseract.js":
    case "tesseractjs":
      return new TesseractJsAdapter(opts);
    case "native-tesseract":
    case "native":
      return new NativeTesseractAdapter(opts);
    case "paddleocr":
      return new PaddleOcrAdapter(opts);
    case "easyocr":
      return new EasyOcrAdapter(opts);
    case "commercial":
      return new CommercialOcrAdapter(opts);
    default:
      throw new Error(`Unknown OCR engine: ${name}`);
  }
}

function isOcrEngineInterface(obj) {
  return obj instanceof OcrEngineInterface || (obj && typeof obj.recognize === "function" && typeof obj.initialize === "function");
}

function getEngine(name) {
  try {
    return createEngine(name);
  } catch {
    return null;
  }
}

module.exports = { createEngine, isOcrEngineInterface, getEngine };
