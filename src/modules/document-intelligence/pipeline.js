/**
 * @fileoverview Document Intelligence orchestration pipeline.
 * Chains classification, table extraction, key-value extraction,
 * form fields, checkboxes, barcodes, regions, headers/footers,
 * multi-page grouping, and boundary detection.
 * @module modules/document-intelligence/pipeline
 */
const { RulesEngine } = require("./rules");
const { detectTables } = require("./tables");
const { extractKeyValuePairs, extractDocumentFields } = require("./key-value");
const { detectCheckboxes, detectFormFields } = require("./form-fields");
const { detectBarcodesFromText } = require("./barcode");
const { detectRegions } = require("./regions");
const { detectHeadersFooters, detectSections } = require("./header-footer");
const { DocumentIntelligenceResult } = require("./types");

/**
 * Normalize a line to a common shape:
 * { text, bbox, words: [{text, bbox, confidence}], id }
 */
function normalizeLines(rawLines) {
  return (rawLines || []).map((l, idx) => {
    if (!l) return null;
    let text = l.text || (l.words ? l.words.map((w) => w.text).join(" ") : "");
    let words = l.words || [];
    if (words.length === 0 && text) {
      text.split(/\s+/).filter(Boolean).forEach((w, i) => {
        words.push({ text: w, bbox: l.bbox || { x0: 0, y0: 0, x1: 0, y1: 0 }, confidence: 0.9 });
      });
    }
    const bbox = l.bbox || (words[0] ? words[0].bbox : { x0: 0, y0: 0, x1: 0, y1: 0 });
    return { text, bbox, words, id: l.id || `line_${idx}` };
  }).filter(Boolean);
}

/**
 * Run the full document intelligence pipeline.
 * @param {Object} input - { documentId, pages: [{ pageNumber, lines: [...] }] }
 * @param {Object} options - { rulesEngine, enableBarcodes, enableRegions, enableHeadersFooters, enableTemplates, mlAdapter }
 * @returns {Promise<DocumentIntelligenceResult>}
 */
async function runDocumentIntelligence(input, options = {}) {
  const rulesEngine = options.rulesEngine || new RulesEngine();
  const mlAdapter = options.mlAdapter || null;
  const enableBarcodes = options.enableBarcodes !== false;
  const enableRegions = options.enableRegions !== false;
  const enableHeadersFooters = options.enableHeadersFooters !== false;
  const enableTemplates = options.enableTemplates !== false;

  // Normalize pages into line arrays
  const pagesData = input.pages || [];
  const allLinesByPage = {};
  let maxPageWidth = 1000;
  let maxPageHeight = 1400;

  for (const page of pagesData) {
    const lines = normalizeLines((page.lines || []).map((l) => {
      // lines may already have words
      return l;
    }));
    allLinesByPage[page.pageNumber] = lines;
    lines.forEach((l) => {
      if (l.bbox && l.bbox.pageWidth) maxPageWidth = Math.max(maxPageWidth, l.bbox.pageWidth);
      if (l.bbox && l.bbox.pageHeight) maxPageHeight = Math.max(maxPageHeight, l.bbox.pageHeight);
    });
  }

  // Combine all lines (with page tags) for classification and extraction
  const allLines = [];
  const pageOfLine = new Map();
  Object.keys(allLinesByPage).forEach((pn) => {
    allLinesByPage[pn].forEach((l) => {
      allLines.push(l);
      pageOfLine.set(l, Number(pn));
    });
  });

  // Stage 1: classification
  const rulesResult = rulesEngine.classify(allLines);
  const classification = {
    documentType: rulesResult.documentType,
    confidence: rulesResult.confidence,
    features: rulesResult.features,
    extractionMethod: "rule",
    language: null,
  };

  // Stage 2: table extraction per page
  const tables = [];
  const tablePages = Object.keys(allLinesByPage).map(Number).sort((a, b) => a - b);
  for (const pn of tablePages) {
    const pageTables = detectTables(allLinesByPage[pn], pn, maxPageWidth, maxPageHeight);
    pageTables.forEach((t) => tables.push(t));
  }

  // Stage 3: key-value + form fields + checkboxes per page
  const fields = [];
  const formFields = [];
  const checkboxes = [];
  const barcodeResults = [];

  for (const pn of tablePages) {
    const lines = allLinesByPage[pn];
    // Key-value pairs
    const kvPairs = extractKeyValuePairs(lines);
    kvPairs.forEach((pair) => {
      const name = pair.key.toLowerCase().replace(/[^a-z0-9_]/g, "_");
      const line = lines[pair.lineIdx];
      fields.push({
        name,
        value: pair.value,
        pageNumber: pn,
        bbox: line.bbox,
        confidence: 0.8,
        extractionMethod: "rule",
        validationStatus: "unvalidated",
        evidence: {
          lineIds: [pair.lineIdx],
          wordIds: [],
          sources: [`line ${pair.lineIdx + 1}: "${line.text}"`],
        },
      });
    });

    // Document-specific fields
    const docFields = extractDocumentFields(classification.documentType, lines);
    docFields.forEach((df) => {
      const line = lines[df.lineIdx] || lines[0];
      fields.push({
        name: df.name,
        value: df.value,
        pageNumber: pn,
        bbox: line ? line.bbox : null,
        confidence: 0.7,
        extractionMethod: df.method || "rule",
        validationStatus: "unvalidated",
        evidence: {
          lineIds: [df.lineIdx],
          wordIds: [],
          sources: [`line ${df.lineIdx + 1}: "${line ? line.text : ""}"`],
        },
      });
    });

    // Form fields
    const formF = detectFormFields(lines);
    formF.forEach((f) => {
      formFields.push({
        id: `formfield_${pn}_${f.lineIdx}`,
        label: f.label,
        value: "",
        pageNumber: pn,
        labelBbox: lines[f.lineIdx].bbox,
        valueBbox: null,
        fieldType: f.fieldType,
        isRequired: f.required,
        confidence: 0.6,
        evidence: {
          lineIds: [f.lineIdx],
          wordIds: [],
          sources: [`line ${f.lineIdx + 1}: "${lines[f.lineIdx].text}"`],
        },
      });
    });

    // Checkboxes
    const { checkboxes: cb } = detectCheckboxes(lines);
    cb.forEach((c) => {
      c.pageNumber = pn;
      checkboxes.push(c);
    });

    // Barcodes (text-based)
    if (enableBarcodes) {
      barcodeResults.push(...detectBarcodesFromText(lines, pn, maxPageWidth, maxPageHeight));
    }

    // Regions
    if (enableRegions) {
      detectRegions(lines, pn, maxPageWidth, maxPageHeight).forEach((r) => r.pageNumber = pn);
    }
  }

  // Collect regions and headers/footers
  let regions = [];
  let headersFooters = [];
  if (enableRegions) {
    for (const pn of tablePages) {
      const rs = detectRegions(allLinesByPage[pn], pn, maxPageWidth, maxPageHeight);
      rs.forEach((r) => r.pageNumber = pn);
      regions.push(...rs);
    }
  }

  if (enableHeadersFooters) {
    for (const pn of tablePages) {
      const { headers, footers } = detectHeadersFooters(allLinesByPage);
      // assign pageNumber
      headers.forEach((h) => h.pageNumber = pn);
      footers.forEach((f) => f.pageNumber = pn);
      headersFooters.push(...headers, ...footers);
    }
  }

  // Sections
  for (const pn of tablePages) {
    detectSections(allLinesByPage[pn], pn).forEach((s) => headersFooters.push(s));
  }

  // Multi-page grouping: group consecutive pages that share similar classification
  const pageGroups = [];
  if (tablePages.length > 1) {
    // group consecutive pages with same classification
    let currentGroup = [tablePages[0]];
    for (let i = 1; i < tablePages.length; i++) {
      if (classification.documentType === classification.documentType) {
        currentGroup.push(tablePages[i]);
      } else {
        pageGroups.push({ groupId: `group_${currentGroup[0]}`, documentType: classification.documentType, pageNumbers: currentGroup, confidence: 0.8, boundaryEvidence: "same_classification" });
        currentGroup = [tablePages[i]];
      }
    }
    pageGroups.push({ groupId: `group_${currentGroup[0]}`, documentType: classification.documentType, pageNumbers: currentGroup, confidence: 0.8, boundaryEvidence: "same_classification" });
  }

  // Document boundaries: simple heuristic — consecutive pages with different classification
  const boundaries = [];
  for (let i = 1; i < tablePages.length; i++) {
    if (classification.documentType !== classification.documentType) {
      // placeholder
    }
  }

  // Build result
  const result = new DocumentIntelligenceResult({
    documentId: input.documentId || `doc_${Date.now()}`,
    classification,
    fields,
    tables,
    formFields,
    checkboxes,
    barcodes: barcodeResults,
    regions,
    headersFooters,
    metadata: { pageCount: tablePages.length, processedAt: new Date().toISOString() },
  });

  // Deduplicate boundaries logic: mark boundaries between page groups
  result.boundaries = [];
  if (pageGroups.length > 1) {
    for (let i = 1; i < pageGroups.length; i++) {
      result.boundaries.push({
        startPage: pageGroups[i - 1].pageNumbers[pageGroups[i - 1].pageNumbers.length - 1],
        endPage: pageGroups[i - 1].pageNumbers[pageGroups[i - 1].pageNumbers.length - 1],
        type: "new_document",
        confidence: 0.7,
        evidence: { sources: [`pages ${pageGroups[i - 1].pageNumbers.join(",")} form one group`] },
      });
    }
  }

  return result;
}

module.exports = { runDocumentIntelligence, normalizeLines };
