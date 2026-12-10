/**
 * @fileoverview Document Intelligence contracts and types.
 * All extraction results must include evidence (source references) and coordinates.
 * @module modules/document-intelligence/types
 */

/**
 * @typedef {Object} BoundingBox
 * @property {number} x0 - Left coordinate (0 = left edge)
 * @property {number} y0 - Top coordinate (0 = top edge)
 * @property {number} x1 - Right coordinate
 * @property {number} y1 - Bottom coordinate
 * @property {number} pageWidth - Page width for normalization
 * @property {number} pageHeight - Page height for normalization
 */

/**
 * Normalized bounding box [0,1] relative to page dimensions.
 * @param {BoundingBox} bbox
 * @returns {{x0:number,y0:number,x1:number,y1:number}}
 */
function normalizeBBox(bbox) {
  if (!bbox || !bbox.pageWidth || !bbox.pageHeight) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  return {
    x0: Math.max(0, Math.min(1, bbox.x0 / bbox.pageWidth)),
    y0: Math.max(0, Math.min(1, bbox.y0 / bbox.pageHeight)),
    x1: Math.max(0, Math.min(1, bbox.x1 / bbox.pageWidth)),
    y1: Math.max(0, Math.min(1, bbox.y1 / bbox.pageHeight)),
  };
}

/**
 * @typedef {Object} ExtractionEvidence
 * @property {string[]} lineIds - OCR line IDs that support this extraction
 * @property {string[]} wordIds - OCR word IDs that support this extraction
 * @property {string[]} sources - Human-readable source descriptions (e.g., "line 5: 'Invoice #: INV-123'")
 */

/**
 * @typedef {Object} ExtractedField
 * @property {string} name - Field name (e.g., "invoice_number")
 * @property {string} value - Extracted value
 * @property {number} pageNumber - 1-based page number
 * @property {BoundingBox} bbox - Absolute bounding box
 * @property {number} confidence - Confidence score [0,1]
 * @property {string} extractionMethod - "rule" | "ml" | "template" | "heuristic"
 * @property {string} validationStatus - "valid" | "warning" | "error" | "unvalidated"
 * @property {ExtractionEvidence} evidence - Supporting evidence
 * @property {Object} metadata - Additional context (e.g., data type, format)
 */

/**
 * @typedef {Object} TableCell
 * @property {number} row - Row index (0-based)
 * @property {number} col - Column index (0-based)
 * @property {string} text - Cell text content
 * @property {BoundingBox} bbox - Cell bounding box
 * @property {number} confidence - Cell confidence
 * @property {boolean} isHeader - Whether this is a header cell
 * @property {number} rowSpan - Row span (default 1)
 * @property {number} colSpan - Column span (default 1)
 */

/**
 * @typedef {Object} ExtractedTable
 * @property {string} id - Unique table ID
 * @property {number} pageNumber - Page number
 * @property {BoundingBox} bbox - Table bounding box
 * @property {TableCell[][]} rows - 2D array of cells
 * @property {number} rowCount - Number of rows
 * @property {number} colCount - Number of columns
 * @property {number} confidence - Overall table confidence
 * @property {string} extractionMethod - "rule" | "ml" | "heuristic"
 * @property {ExtractionEvidence} evidence - Supporting evidence (line IDs that form the table)
 */

/**
 * @typedef {Object} FormField
 * @property {string} id - Unique field ID
 * @property {string} label - Field label (e.g., "Name:", "Date of Birth:")
 * @property {string} value - Extracted value
 * @property {number} pageNumber - Page number
 * @property {BoundingBox} labelBbox - Label bounding box
 * @property {BoundingBox} valueBbox - Value bounding box (may be empty for blank fields)
 * @property {string} fieldType - "text" | "date" | "number" | "checkbox" | "signature" | "select"
 * @property {boolean} isRequired - Whether field is marked required
 * @property {number} confidence - Confidence [0,1]
 * @property {ExtractionEvidence} evidence
 */

/**
 * @typedef {Object} CheckboxResult
 * @property {string} id - Unique ID
 * @property {number} pageNumber
 * @property {BoundingBox} bbox
 * @property {boolean} checked - Whether checkbox is checked
 * @property {string} label - Associated label text
 * @property {number} confidence
 * @property {ExtractionEvidence} evidence
 * @property {string} extractionMethod - "rule" | "ml"
 */

/**
 * @typedef {Object} BarcodeResult
 * @property {string} id
 * @property {number} pageNumber
 * @property {BoundingBox} bbox
 * @property {string} format - "QR_CODE" | "CODE_128" | "EAN_13" | "CODE_39" | "DATA_MATRIX" | "AZTEC" | "PDF_417"
 * @property {string} value - Decoded value
 * @property {number} confidence
 * @property {string} extractionMethod - "ml" (requires ML)
 */

/**
 * @typedef {Object} RegionResult
 * @property {string} id
 * @property {string} type - "signature" | "stamp" | "watermark" | "logo" | "seal"
 * @property {number} pageNumber
 * @property {BoundingBox} bbox
 * @property {number} confidence
 * @property {string} extractionMethod - "rule" | "ml" | "heuristic"
 * @property {ExtractionEvidence} evidence
 */

/**
 * @typedef {Object} HeaderFooterResult
 * @property {string} id
 * @property {string} type - "header" | "footer" | "section" | "page_number"
 * @property {number} pageNumber
 * @property {BoundingBox} bbox
 * @property {string} text
 * @property {boolean} repeatsAcrossPages
 * @property {number} confidence
 * @property {ExtractionEvidence} evidence
 */

/**
 * @typedef {Object} DocumentClassificationResult
 * @property {string} documentType - "invoice" | "contract" | "identity" | "bank_statement" | "correspondence" | "administrative" | "receipt" | "form" | "report" | "unknown"
 * @property {number} confidence - [0,1]
 * @property {Object} features - Detected features (keywords, layout patterns, etc.)
 * @property {string} extractionMethod - "rule" | "ml" | "hybrid"
 */

/**
 * @typedef {Object} MultiPageGroup
 * @property {string} groupId
 * @property {string} documentType
 * @property {number[]} pageNumbers
 * @property {number} confidence
 * @property {string} boundaryEvidence - How pages were grouped (e.g., "continuous_page_numbers", "same_template")
 */

/**
 * @typedef {Object} DocumentBoundary
 * @property {number} startPage - 1-based
 * @property {number} endPage - 1-based
 * @property {string} type - "new_document" | "continuation" | "appendix"
 * @property {number} confidence
 * @property {ExtractionEvidence} evidence
 */

/**
 * @typedef {Object} DocumentIntelligenceResult
 * @property {string} documentId
 * @property {DocumentClassificationResult} classification
 * @property {ExtractedField[]} fields - All extracted key-value fields
 * @property {ExtractedTable[]} tables - All extracted tables
 * @property {FormField[]} formFields - All form fields
 * @property {CheckboxResult[]} checkboxes - All checkboxes
 * @property {BarcodeResult[]} barcodes - All barcodes/QR codes
 * @property {RegionResult[]} regions - Signature, stamp, logo regions
 * @property {HeaderFooterResult[]} headersFooters - Headers, footers, sections
 * @property {MultiPageGroup[]} pageGroups - Multi-page document groups
 * @property {DocumentBoundary[]} boundaries - Document boundaries
 * @property {Object} metadata - Processing metadata
 */

class DocumentIntelligenceResult {
  constructor(data = {}) {
    this.documentId = data.documentId || `doc_${Date.now()}`;
    this.classification = data.classification || { documentType: "unknown", confidence: 0, features: {}, extractionMethod: "rule" };
    this.fields = data.fields || [];
    this.tables = data.tables || [];
    this.formFields = data.formFields || [];
    this.checkboxes = data.checkboxes || [];
    this.barcodes = data.barcodes || [];
    this.regions = data.regions || [];
    this.headersFooters = data.headersFooters || [];
    this.pageGroups = data.pageGroups || [];
    this.boundaries = data.boundaries || [];
    this.metadata = data.metadata || {
      processedAt: new Date().toISOString(),
      pageCount: data.metadata?.pageCount || 0,
      extractionVersion: "1.0",
    };
  }

  /**
   * Get all fields as a flat array for easy iteration.
   * @returns {Array<{type:string, data:Object}>}
   */
  getAllExtractions() {
    const all = [];
    this.fields.forEach((f) => all.push({ type: "field", data: f }));
    this.tables.forEach((t) => all.push({ type: "table", data: t }));
    this.formFields.forEach((f) => all.push({ type: "formField", data: f }));
    this.checkboxes.forEach((c) => all.push({ type: "checkbox", data: c }));
    this.barcodes.forEach((b) => all.push({ type: "barcode", data: b }));
    this.regions.forEach((r) => all.push({ type: "region", data: r }));
    this.headersFooters.forEach((h) => all.push({ type: "headerFooter", data: h }));
    return all;
  }

  /**
   * Filter extractions by validation status.
   * @param {string} status
   * @returns {ExtractedField[]}
   */
  getFieldsByStatus(status) {
    return this.fields.filter((f) => f.validationStatus === status);
  }

  toJSON() {
    return {
      documentId: this.documentId,
      classification: this.classification,
      fields: this.fields,
      tables: this.tables,
      formFields: this.formFields,
      checkboxes: this.checkboxes,
      barcodes: this.barcodes,
      regions: this.regions,
      headersFooters: this.headersFooters,
      pageGroups: this.pageGroups,
      boundaries: this.boundaries,
      metadata: this.metadata,
    };
  }
}

/**
 * @typedef {Object} TemplateSchema
 * @property {string} name - Template name
 * @property {string} documentType - Document type this template applies to
 * @property {Object} fields - Field definitions: { fieldName: { type, required, pattern, validation } }
 * @property {Object} tables - Table definitions: { tableName: { columns, required, pattern } }
 * @property {Object} rules - Custom extraction rules
 */

/**
 * @typedef {Object} MLAdapter
 * @property {string} name - Adapter name
 * @property {string[]} supportedModels - Model names
 * @property {Function} classify - (ocrResult) => Promise<DocumentClassificationResult>
 * @property {Function} extractTables - (ocrResult) => Promise<ExtractedTable[]>
 * @property {Function} extractKeyValue - (ocrResult) => Promise<ExtractedField[]>
 * @property {Function} detectRegions - (ocrResult) => Promise<RegionResult[]>
 * @property {Function} detectBarcodes - (ocrResult, imageBuffer) => Promise<BarcodeResult[]>
 */

module.exports = {
  // Types (as documentation)
  BoundingBox: "BoundingBox",
  ExtractionEvidence: "ExtractionEvidence",
  ExtractedField: "ExtractedField",
  TableCell: "TableCell",
  ExtractedTable: "ExtractedTable",
  FormField: "FormField",
  CheckboxResult: "CheckboxResult",
  BarcodeResult: "BarcodeResult",
  RegionResult: "RegionResult",
  HeaderFooterResult: "HeaderFooterResult",
  DocumentClassificationResult: "DocumentClassificationResult",
  MultiPageGroup: "MultiPageGroup",
  DocumentBoundary: "DocumentBoundary",
  DocumentIntelligenceResult: "DocumentIntelligenceResult",
  TemplateSchema: "TemplateSchema",
  MLAdapter: "MLAdapter",

  // Classes
  DocumentIntelligenceResult,

  // Utilities
  normalizeBBox,
};
