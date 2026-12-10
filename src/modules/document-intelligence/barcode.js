/**
 * @fileoverview Barcode and QR code recognition.
 * Provides optional pluggable ML adapter support for barcode detection.
 * Rule-based detection looks for explicit barcode/QR text indicators.
 * @module modules/document-intelligence/barcode
 */

const BARCODE_TEXT_PATTERNS = [
  { format: "QR_CODE", pattern: /(?:qr[-\s]*code|qr code|code qr)[:\s]*(.+)/i },
  { format: "CODE_128", pattern: /(?:code[-_]128|barcode|code-128)[:\s]*(.+)/i },
  { format: "EAN_13", pattern: /(?:ean[-_]13|ean[-_][0-9]+\b)[:\s]*([0-9]{13})/i },
  { format: "PDF_417", pattern: /(?:pdf[-_]417|pdf417)[:\s]*(.+)/i },
];

let mlAdapter = null;

/**
 * Register an ML barcode adapter.
 * Adapter must implement detectBarcodes(imageBuffer): Promise<BarcodeResult[]>
 * @param {Object} adapter
 */
function registerBarcodeAdapter(adapter) {
  mlAdapter = adapter;
}

/**
 * Rule-based barcode detection from text (e.g., "QR Code: abc123").
 * @param {Array<{text: string}>} lines
 * @param {number} pageNumber
 * @param {number} pageWidth
 * @param {number} pageHeight
 * @returns {BarcodeResult[]}
 */
function detectBarcodesFromText(lines, pageNumber = 1, pageWidth = 1000, pageHeight = 1400) {
  const barcodes = [];
  lines.forEach((line, idx) => {
    if (!line || !line.text) return;
    for (const bp of BARCODE_TEXT_PATTERNS) {
      const m = line.text.match(bp.pattern);
      if (m) {
        barcodes.push({
          id: `barcode_${pageNumber}_${idx}`,
          pageNumber,
          bbox: line.bbox || { x0: 0, y0: 0, x1: pageWidth, y1: line.bbox ? line.bbox.y1 : 50, pageWidth, pageHeight },
          format: bp.format,
          value: m[1].trim(),
          confidence: 0.8,
          extractionMethod: "rule",
          evidence: {
            lineIds: [idx],
            wordIds: [],
            sources: [`line ${idx + 1}: "${line.text}"`],
          },
        });
      }
    }
  });
  return barcodes;
}

/**
 * Detect barcodes from image using ML adapter if registered.
 * Falls back to text-based detection if no adapter.
 * @param {Buffer|Object} imageBuffer
 * @param {Array<{text: string}>} lines
 * @param {Object} metadata
 * @returns {Promise<BarcodeResult[]>}
 */
async function detectBarcodes(imageBuffer, lines, metadata = {}) {
  const pageNumber = metadata.pageNumber || 1;
  const pageWidth = metadata.pageWidth || 1000;
  const pageHeight = metadata.pageHeight || 1400;

  if (mlAdapter && typeof mlAdapter.detectBarcodes === "function") {
    try {
      const results = await mlAdapter.detectBarcodes(imageBuffer, metadata);
      return results.map((b, i) => ({
        ...b,
        id: b.id || `barcode_ml_${pageNumber}_${i}`,
        pageNumber: b.pageNumber || pageNumber,
        bbox: b.bbox || { x0: 0, y0: 0, x1: pageWidth, y1: pageHeight, pageWidth, pageHeight },
        extractionMethod: b.extractionMethod || "ml",
      }));
    } catch (e) {
      return detectBarcodesFromText(lines, pageNumber, pageWidth, pageHeight);
    }
  }

  return detectBarcodesFromText(lines, pageNumber, pageWidth, pageHeight);
}

module.exports = { registerBarcodeAdapter, detectBarcodes, detectBarcodesFromText };
