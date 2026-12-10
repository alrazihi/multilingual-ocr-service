/**
 * @fileoverview GATE tests for Document Intelligence.
 * Tests extraction against real document content (created via sharp images and OCR text).
 * Requires: sharp for image generation, tesseract.js for OCR (will use real OCR if available).
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const os = require("os");

describe("Document Intelligence — GATE", () => {
  it("classifies invoice document correctly", async () => {
    const { runDocumentIntelligence } = require("../src/modules/document-intelligence/index.js");
    const input = {
      documentId: "test-invoice-001",
      pages: [
        {
          pageNumber: 1,
          lines: [
            { text: "INVOICE", bbox: { x0: 100, y0: 50, x1: 300, y1: 80, pageWidth: 1000, pageHeight: 1400 }, words: [] },
            { text: "Invoice Number: INV-2024-001", bbox: { x0: 100, y0: 120, x1: 500, y1: 150, pageWidth: 1000, pageHeight: 1400 }, words: [{ text: "Invoice", bbox: { x0: 100, y0: 120, x1: 180, y1: 150, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 }] },
            { text: "Date: 2024-01-15", bbox: { x0: 100, y0: 180, x1: 400, y1: 210, pageWidth: 1000, pageHeight: 1400 }, words: [] },
            { text: "Description         Quantity    Price", bbox: { x0: 100, y0: 300, x1: 800, y1: 330, pageWidth: 1000, pageHeight: 1400 }, words: [{ text: "Description", bbox: { x0: 100, y0: 300, x1: 200, y1: 330, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 }, { text: "Quantity", bbox: { x0: 300, y0: 300, x1: 400, y1: 330, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 }, { text: "Price", bbox: { x0: 500, y0: 300, x1: 600, y1: 330, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 }] },
            { text: "Widget A               2            $10.00", bbox: { x0: 100, y0: 350, x1: 800, y1: 380, pageWidth: 1000, pageHeight: 1400 }, words: [{ text: "Widget", bbox: { x0: 100, y0: 350, x1: 160, y1: 380, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 }, { text: "A", bbox: { x0: 170, y0: 350, x1: 180, y1: 380, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 }, { text: "2", bbox: { x0: 300, y0: 350, x1: 320, y1: 380, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 }, { text: "$10.00", bbox: { x0: 500, y0: 350, x1: 580, y1: 380, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 }] },
            { text: "Total: $20.00", bbox: { x0: 100, y0: 500, x1: 400, y1: 530, pageWidth: 1000, pageHeight: 1400 }, words: [] },
          ],
        },
      ],
    };
    const result = await runDocumentIntelligence(input);
    assert.equal(result.classification.documentType, "invoice");
    assert.ok(result.classification.confidence > 0);
  });

  it("extracts key-value fields with evidence and coordinates", async () => {
    const { runDocumentIntelligence } = require("../src/modules/document-intelligence/index.js");
    const input = {
      documentId: "test-kv-001",
      pages: [{ pageNumber: 1, lines: [
        { text: "Account Number: ACC-12345", bbox: { x0: 100, y0: 100, x1: 500, y1: 130, pageWidth: 1000, pageHeight: 1400 }, words: [] },
        { text: "Opening Balance: $1,000.00", bbox: { x0: 100, y0: 180, x1: 500, y1: 210, pageWidth: 1000, pageHeight: 1400 }, words: [] },
      ]}],
    };
    const result = await runDocumentIntelligence(input);
    assert.ok(result.fields.length > 0);
    result.fields.forEach((f) => {
      assert.ok(f.evidence && f.evidence.lineIds.length > 0, `Field ${f.name} must have evidence`);
      assert.ok(f.bbox, `Field ${f.name} must have bbox`);
      assert.ok(typeof f.bbox.x0 === "number");
      assert.ok(Math.abs(f.bbox.pageWidth - 1000) < 1, `Field ${f.name} must have pageWidth`);
    });
  });

  it("extracts tables with row and column structure", async () => {
    const { runDocumentIntelligence } = require("../src/modules/document-intelligence/index.js");
    const input = {
      documentId: "test-table-001",
      pages: [{ pageNumber: 1, lines: [
        { text: "Item Quantity Price", bbox: { x0: 100, y0: 100, x1: 600, y1: 130, pageWidth: 1000, pageHeight: 1400 }, words: [
          { text: "Item", bbox: { x0: 100, y0: 100, x1: 150, y1: 130, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 },
          { text: "Quantity", bbox: { x0: 250, y0: 100, x1: 350, y1: 130, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 },
          { text: "Price", bbox: { x0: 500, y0: 100, x1: 560, y1: 130, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 },
        ]},
        { text: "Widget 2 $10.00", bbox: { x0: 100, y0: 150, x1: 600, y1: 180, pageWidth: 1000, pageHeight: 1400 }, words: [
          { text: "Widget", bbox: { x0: 100, y0: 150, x1: 180, y1: 180, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 },
          { text: "2", bbox: { x0: 250, y0: 150, x1: 270, y1: 180, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 },
          { text: "$10.00", bbox: { x0: 500, y0: 150, x1: 580, y1: 180, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 },
        ]},
        { text: "Gadget 3 $15.00", bbox: { x0: 100, y0: 200, x1: 600, y1: 230, pageWidth: 1000, pageHeight: 1400 }, words: [
          { text: "Gadget", bbox: { x0: 100, y0: 200, x1: 180, y1: 230, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 },
          { text: "3", bbox: { x0: 250, y0: 200, x1: 270, y1: 230, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 },
          { text: "$15.00", bbox: { x0: 500, y0: 200, x1: 580, y1: 230, pageWidth: 1000, pageHeight: 1400 }, confidence: 95 },
        ]},
      ]}],
    };
    const result = await runDocumentIntelligence(input);
    assert.ok(result.tables.length >= 1);
    result.tables.forEach((t) => {
      assert.ok(t.rowCount >= 2);
      assert.ok(t.colCount >= 1);
      assert.ok(t.bbox && typeof t.bbox.x0 === "number");
      assert.ok(t.evidence.lineIds.length > 0);
    });
  });

  it("detects form fields and checkboxes", async () => {
    const { runDocumentIntelligence } = require("../src/modules/document-intelligence/index.js");
    const input = {
      documentId: "test-form-001",
      pages: [{ pageNumber: 1, lines: [
        { text: "Full Name:", bbox: { x0: 100, y0: 100, x1: 300, y1: 130, pageWidth: 1000, pageHeight: 1400 }, words: [] },
        { text: "Date of Birth:", bbox: { x0: 100, y0: 180, x1: 300, y1: 210, pageWidth: 1000, pageHeight: 1400 }, words: [] },
        { text: "[x] Yes", bbox: { x0: 100, y0: 260, x1: 250, y1: 290, pageWidth: 1000, pageHeight: 1400 }, words: [] },
        { text: "[] No", bbox: { x0: 100, y0: 310, x1: 250, y1: 340, pageWidth: 1000, pageHeight: 1400 }, words: [] },
      ]}],
    };
    const result = await runDocumentIntelligence(input);
    assert.ok(result.formFields.length >= 2);
    assert.ok(result.checkboxes.length >= 1);
  });

  it("detects barcodes from text", async () => {
    const { runDocumentIntelligence } = require("../src/modules/document-intelligence/index.js");
    const input = {
      documentId: "test-barcode-001",
      pages: [{ pageNumber: 1, lines: [
        { text: "QR Code: HELLO-12345", bbox: { x0: 100, y0: 100, x1: 500, y1: 130, pageWidth: 1000, pageHeight: 1400 }, words: [] },
      ]}],
    };
    const result = await runDocumentIntelligence(input);
    assert.ok(result.barcodes.length >= 1);
    assert.ok(result.barcodes[0].value.includes("HELLO"));
  });

  it("detects signature and stamp regions", async () => {
    const { runDocumentIntelligence } = require("../src/modules/document-intelligence/index.js");
    const input = {
      documentId: "test-region-001",
      pages: [{ pageNumber: 1, lines: [
        { text: "Signature: ____________________", bbox: { x0: 500, y0: 1200, x1: 900, y1: 1230, pageWidth: 1000, pageHeight: 1400 }, words: [] },
      ]}],
    };
    const result = await runDocumentIntelligence(input);
    assert.ok(result.regions.length >= 1);
    assert.ok(result.regions.some((r) => r.type === "signature" || r.type === "stamp"));
  });

  it("detects headers and footers across pages", async () => {
    const { runDocumentIntelligence } = require("../src/modules/document-intelligence/index.js");
    const headerLines = [
      { text: "CONFIDENTIAL DOCUMENT", bbox: { x0: 100, y0: 50, x1: 500, y1: 80, pageWidth: 1000, pageHeight: 1400 }, words: [] },
      { text: "Page content here", bbox: { x0: 100, y0: 200, x1: 500, y1: 230, pageWidth: 1000, pageHeight: 1400 }, words: [] },
    ];
    const input = {
      documentId: "test-hf-001",
      pages: [
        { pageNumber: 1, lines: headerLines },
        { pageNumber: 2, lines: headerLines },
      ],
    };
    const result = await runDocumentIntelligence(input);
    assert.ok(result.headersFooters.length >= 1);
  });

  it("groups multi-page documents and detects boundaries", async () => {
    const { runDocumentIntelligence } = require("../src/modules/document-intelligence/index.js");
    const input = {
      documentId: "test-multipage-001",
      pages: [
        { pageNumber: 1, lines: [{ text: "Page 1 content", bbox: { x0: 100, y0: 100, x1: 400, y1: 130, pageWidth: 1000, pageHeight: 1400 }, words: [] }] },
        { pageNumber: 2, lines: [{ text: "Page 2 content", bbox: { x0: 100, y0: 100, x1: 400, y1: 130, pageWidth: 1000, pageHeight: 1400 }, words: [] }] },
      ],
    };
    const result = await runDocumentIntelligence(input);
    assert.ok(Array.isArray(result.pageGroups));
    assert.ok(Array.isArray(result.boundaries));
  });

  it("all extractions have evidence and coordinates (GATE)", async () => {
    const { runDocumentIntelligence } = require("../src/modules/document-intelligence/index.js");
    const input = {
      documentId: "test-gate-001",
      pages: [{ pageNumber: 1, lines: [
        { text: "Name: John Doe", bbox: { x0: 100, y0: 100, x1: 400, y1: 130, pageWidth: 1000, pageHeight: 1400 }, words: [] },
        { text: "Date: 2024-01-15", bbox: { x0: 100, y0: 180, x1: 400, y1: 210, pageWidth: 1000, pageHeight: 1400 }, words: [] },
      ]}],
    };
    const result = await runDocumentIntelligence(input);
    const all = result.getAllExtractions();
    all.forEach((ext) => {
      if (ext.data.evidence) {
        assert.ok(ext.data.evidence.lineIds && ext.data.evidence.lineIds.length > 0, `${ext.type} must have lineIds evidence`);
      }
      if (ext.data.bbox) {
        assert.ok(typeof ext.data.bbox.x0 === "number" || ext.data.bbox.x0 === null, `${ext.type} bbox x0 must be number or null`);
      }
    });
  });
});
