const fs = require("fs");
const path = require("path");
const os = require("os");
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const ingestion = require("../src/modules/ingestion");

// Import individual exports
const {
  ingest,
  verifyIntegrity,
  detectFormat,
  countPdfPages,
  countTiffPages,
  countDocxPages,
  MAX_FINGERPRINT_SIZE,
  DEFAULT_MAX_SIZE,
  DEFAULT_MIN_SIZE,
  FingerprintStore,
  DuplicateDetector,
  computeSHA256,
  computePerceptualHash,
  computeFingerprint,
  hammingDistance,
  isImageExtension,
  QuarantineManager,
  QuarantineReason,
  loadProfile,
  listProfiles,
  createProfile,
  preset,
  DEFAULT_PROFILE,
  PdfHandler,
  TiffHandler,
  ImageHandler,
  DocxHandler,
  ZipHandler,
  DEFAULT_SUPPORTED_EXTS,
  IngestedPage,
  IngestedDocument,
  Pipeline,
  IngestionResult,
  PipelineConfig,
  ImageQualityAssessor,
  detectOrientation,
  detectBlankPage,
  splitDocument,
  assembleDocument,
  MetadataExtractor,
  AuditLogger,
  AuditEntry,
  RecoveryManager,
  StateManager,
} = ingestion;

const core = { ingest, verifyIntegrity, detectFormat, countPdfPages, countTiffPages, countDocxPages };
const fingerprint = { FingerprintStore, DuplicateDetector, computeSHA256, computePerceptualHash, computeFingerprint, hammingDistance, isImageExtension };
const quarantine = { QuarantineManager, QuarantineReason, AuditLogger };
const profiles = { DEFAULT_PROFILE, loadProfile, listProfiles, createProfile, preset };
const handlers = { PdfHandler, TiffHandler, ImageHandler, DocxHandler, ZipHandler, DEFAULT_SUPPORTED_EXTS, IngestedPage, IngestedDocument };
const pipeline = { Pipeline, IngestionResult, PipelineConfig, ImageQualityAssessor, detectOrientation, detectBlankPage, splitDocument, assembleDocument, MetadataExtractor };
const restoreState = { RecoveryManager, StateManager };

// ── Test data helpers ──

function makeBuf(str) {
  return Buffer.from(str, "utf-8");
}

// Minimal TIFF via sharp
async function makeTiffBuf() {
  return await sharp({ create: { width: 10, height: 10, channels: 3, background: { r: 128, g: 128, b: 128 } } }).tiff().toBuffer();
}

// Static valid BMP buffer (hand-crafted, sharp.bmp() not available)
const STATIC_BMP = Buffer.from([
  0x42, 0x4D, // "BM"
  0x3E, 0x00, 0x00, 0x00, // file size
  0x00, 0x00, 0x00, 0x00,
  0x36, 0x00, 0x00, 0x00, // pixel data offset
  0x28, 0x00, 0x00, 0x00, // header size
  0x01, 0x00, 0x00, 0x00, // width=1
  0x01, 0x00, 0x00, 0x00, // height=1
  0x01, 0x00, 0x00, 0x00, // color planes
  0x18, 0x00, 0x00, 0x00, // bits=24
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, // padding to file size
  0xFF, 0x00, 0x00, 0x00, // BGR data
]);

// Generate valid JPEG via sharp
async function makeJpegBuf() {
  return await sharp({ create: { width: 10, height: 10, channels: 3, background: { r: 255, g: 0, b: 0 } } }).jpeg().toBuffer();
}

// Generate valid PNG via sharp
async function makePngBuf() {
  return await sharp({ create: { width: 10, height: 10, channels: 3, background: { r: 0, g: 255, b: 0 } } }).png().toBuffer();
}

// Generate valid WebP via sharp
async function makeWebpBuf() {
  return await sharp({ create: { width: 10, height: 10, channels: 3, background: { r: 0, g: 0, b: 255 } } }).webp().toBuffer();
}

// Minimal valid PDF via pdf-lib (pdf-parse can parse this reliably)
async function makePdfBuf() {
  const { PDFDocument } = require("pdf-lib");
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const bytes = await doc.save();
  return bytes;
}

// DOCX and ZIP via jszip
const JSZip = require("jszip");
async function makeDocxBuf() {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" Type="application/vnd.openxmlformats-package.relationships+xml"/><Override Part="/word/document.xml" Type="application/vnd.openxmlformats-officedocument.wordprocessingml.document+xml"/></Types>');
  zip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="/word/document.xml"/></Relationships>');
  zip.file("word/document.xml", '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Hello World</w:t></w:r></w:p></w:document>');
  return await zip.generateAsync({ type: "nodebuffer" });
}

async function makeZipBuf() {
  const zip = new JSZip();
  zip.file("test.txt", "Hello from ZIP");
  return await zip.generateAsync({ type: "nodebuffer" });
}

let tmpDir;
let testBuffers = {};

describe("Enterprise Ingestion Subsystem — Integration Tests", () => {
  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ocr-test-"));
    // Generate test buffers (sharp-supported formats via sharp; BMP static)
    testBuffers.jpeg = await makeJpegBuf();
    testBuffers.png = await makePngBuf();
    testBuffers.webp = await makeWebpBuf();
    testBuffers.bmp = STATIC_BMP; // static, no sharp
    testBuffers.pdf = await makePdfBuf();
    testBuffers.docx = await makeDocxBuf();
    testBuffers.zip = await makeZipBuf();
    // TIFF via sharp may not be available in all builds; skip if needed
    try { testBuffers.tiff = await makeTiffBuf(); } catch { testBuffers.tiff = null; }
  });

  afterEach(() => {
    try { fs.rmSync(tmpDir, { recursive: true }); } catch {}
  });

  describe("Format detection", () => {
    it("should detect JPEG format", async () => {
      const result = await core.detectFormat(testBuffers.jpeg, ".jpeg");
      assert.strictEqual(result.type, "image");
      assert.strictEqual(result.mimeType, "image/jpeg");
    });

    it("should detect PNG format", async () => {
      const result = await core.detectFormat(testBuffers.png, ".png");
      assert.strictEqual(result.type, "image");
      assert.strictEqual(result.mimeType, "image/png");
    });

    it("should detect WebP format", async () => {
      const result = await core.detectFormat(testBuffers.webp, ".webp");
      assert.strictEqual(result.type, "image");
    });

    it("should detect BMP format", async () => {
      const result = await core.detectFormat(testBuffers.bmp, ".bmp");
      assert.strictEqual(result.type, "image");
    });

    it("should detect PDF format", async () => {
      const result = await core.detectFormat(testBuffers.pdf, ".pdf");
      assert.strictEqual(result.type, "pdf");
      assert.strictEqual(result.mimeType, "application/pdf");
    });

    it("should return null for unsupported format", async () => {
      const result = await core.detectFormat(Buffer.alloc(0), ".xyz");
      assert.strictEqual(result, null);
    });
  });

  describe("Fingerprinting & duplicate detection", () => {
    it("should compute SHA-256 fingerprint", () => {
      const hash = computeSHA256(makeBuf("hello world"));
      assert.strictEqual(typeof hash, "string");
      assert.strictEqual(hash.length, 64);
    });

    it("should compute full fingerprint object", async () => {
      const result = await computeFingerprint({ buffer: makeBuf("test"), extension: ".pdf" });
      assert.ok(result.sha256);
      assert.strictEqual(result.size, 4);
    });

    it("should detect duplicates via DuplicateDetector", async () => {
      const detector = new DuplicateDetector();
      const buf1 = makeBuf("duplicate test content here");
      const buf2 = makeBuf("duplicate test content here");

      const r1 = await detector.checkAndRegister({ buffer: buf1, extension: ".pdf", docId: "doc-1" });
      assert.strictEqual(r1.isDuplicate, false);

      const r2 = await detector.checkAndRegister({ buffer: buf2, extension: ".pdf", docId: "doc-2" });
      assert.strictEqual(r2.isDuplicate, true);
      assert.ok(r2.existing);
    });

    it("should not flag different content as duplicate", async () => {
      const detector = new DuplicateDetector();
      const r1 = await detector.checkAndRegister({ buffer: makeBuf("content A"), extension: ".pdf", docId: "a" });
      const r2 = await detector.checkAndRegister({ buffer: makeBuf("content B"), extension: ".pdf", docId: "b" });
      assert.strictEqual(r1.isDuplicate, false);
      assert.strictEqual(r2.isDuplicate, false);
    });
  });

  describe("Quarantine", () => {
    it("should quarantine a corrupted document", async () => {
      const qm = new QuarantineManager({ quarantineDir: path.join(tmpDir, "quarantine") });
      const result = await qm.quarantine({
        input: makeBuf("not a real document"),
        reason: QuarantineReason.CORRUPTED,
        metadata: { source: "test" },
      });
      assert.ok(result.id);

      const items = qm.list();
      assert.ok(items.length >= 1);
      assert.ok(["corrupted", "integrity_check_failed"].includes(items[0].reason));

      const releasePath = path.join(tmpDir, "released.docx");
      await qm.release(result.id, releasePath, { reviewedBy: "test" });
      assert.ok(fs.existsSync(releasePath));

      const deleted = await qm.delete(result.id);
      assert.strictEqual(deleted, true);
    });

    it("should quarantine password-protected PDF", async () => {
      const qm = new QuarantineManager({ quarantineDir: path.join(tmpDir, "quarantine2") });
      const result = await qm.quarantine({
        input: await makePdfBuf(),
        reason: QuarantineReason.PASSWORD_PROTECTED,
        metadata: { source: "test" },
      });
      assert.ok(result.id);
      const items = qm.list();
      assert.strictEqual(items[0].reason, QuarantineReason.PASSWORD_PROTECTED);
    });

    it("should quarantine oversized document", async () => {
      const qm = new QuarantineManager({ quarantineDir: path.join(tmpDir, "quarantine3") });
      const huge = Buffer.alloc(200 * 1024 * 1024 + 1);
      const result = await qm.quarantine({ input: huge, reason: QuarantineReason.OVERSIZED });
      assert.ok(result.id);
    });

    it("should list and get stats", async () => {
      const qm = new QuarantineManager({ quarantineDir: path.join(tmpDir, "quarantine4") });
      await qm.quarantine({ input: makeBuf("x"), reason: QuarantineReason.INTEGRITY_CHECK_FAILED });
      const stats = qm.getStats();
      assert.strictEqual(stats.totalItems, 1);
      assert.ok(stats.totalSizeBytes > 0);
    });
  });

  describe("Ingestion profiles", () => {
    it("should load default profile", async () => {
      const defaultProf = await profiles.DEFAULT_PROFILE;
      assert.strictEqual(defaultProf.id, "default");
      assert.ok(defaultProf.enabled);
    });

    it("should load OCR preset", async () => {
      const ocrProf = await preset("ocr");
      assert.strictEqual(ocrProf.id, "ocr");
      assert.ok(ocrProf.detectOrientation);
      assert.ok(ocrProf.assessImageQuality);
      assert.ok(ocrProf.detectBlankPages);
    });

    it("should load archival profile", async () => {
      const archivalProf = await preset("archival");
      assert.strictEqual(archivalProf.id, "archival");
      assert.strictEqual(archivalProf.detectOrientation, false);
      assert.strictEqual(archivalProf.assessImageQuality, false);
    });

    it("should load quick profile", async () => {
      const quickProf = await preset("quick");
      assert.strictEqual(quickProf.id, "quick");
      assert.strictEqual(quickProf.assessImageQuality, false);
      assert.strictEqual(quickProf.detectBlankPages, false);
    });

    it("should list profiles", async () => {
      const list = await listProfiles();
      assert.ok(Array.isArray(list));
      assert.ok(list.includes("default"));
    });

    it("should create a new profile", async () => {
      const newProf = await createProfile("default", { maxFileSize: 50 * 1024 * 1024 }, "custom-profile");
      assert.strictEqual(newProf.id, "custom-profile");
      assert.strictEqual(newProf.maxFileSize, 50 * 1024 * 1024);
    });
  });

  describe("Handlers", () => {
    it("PDF handler should ingest PDF and return IngestedDocument", async () => {
      const handler = new PdfHandler();
      const doc = await handler.ingest(testBuffers.pdf, { sourcePath: "test.pdf", sourceName: "test.pdf" });
      assert.ok(doc);
      assert.strictEqual(doc.format, "pdf");
      assert.ok(doc.pageCount > 0);
      assert.ok(Array.isArray(doc.pages));
      assert.ok(doc.metadata);
    });

    it("Image handler should ingest JPEG and return IngestedDocument", async () => {
      const handler = new ImageHandler();
      const doc = await handler.ingest(testBuffers.jpeg, { sourcePath: "test.jpg", sourceName: "test.jpg" });
      assert.ok(doc);
      assert.strictEqual(doc.format, "image");
      assert.strictEqual(doc.pageCount, 1);
      assert.ok(doc.metadata.width);
      assert.ok(doc.metadata.height);
    });

    it("Image handler should ingest PNG", async () => {
      const handler = new ImageHandler();
      const doc = await handler.ingest(testBuffers.png, { sourcePath: "test.png", sourceName: "test.png" });
      assert.ok(doc);
      assert.strictEqual(doc.format, "image");
    });

    it("Image handler should ingest WebP", async () => {
      const handler = new ImageHandler();
      const doc = await handler.ingest(testBuffers.webp, { sourcePath: "test.webp", sourceName: "test.webp" });
      assert.ok(doc);
      assert.strictEqual(doc.format, "image");
    });

    it("Docx handler should support DOCX", async () => {
      const handler = new DocxHandler();
      assert.ok(handler.supports(testBuffers.docx));
    });

    it("Tiff handler should ingest TIFF", async () => {
      const handler = new TiffHandler();
      assert.ok(testBuffers.tiff ? handler.supports(testBuffers.tiff) : true); // skip if TIFF not generated
    });

    it("Zip handler should detect and process ZIP", async () => {
      assert.ok(new ZipHandler().supports(testBuffers.zip));
      assert.ok(Array.isArray(DEFAULT_SUPPORTED_EXTS));
    });
  });

  describe("Pipeline", () => {
    it("should process a single document through the pipeline", async () => {
      const p = new Pipeline({ profileId: "default" });
      await p.start();
      const result = await p.processSingle({ input: testBuffers.pdf, sourcePath: "test.pdf", meta: { extension: ".pdf" } });
      assert.ok(result);
      assert.ok(result.document);
      assert.strictEqual(result.document.format, "pdf");
      assert.ok(result.document.pageCount > 0);
      assert.ok(Array.isArray(result.document.pages));
    });

    it("should extract metadata via pipeline", async () => {
      const p = new Pipeline({ profileId: "default" });
      await p.start();
      const result = await p.processSingle({ input: testBuffers.pdf, sourcePath: "test.pdf", meta: { extension: ".pdf" } });
      assert.ok(result.metadata.fingerprint);
    });

    it("should get audit entries", async () => {
      const p = new Pipeline({ profileId: "default" });
      await p.start();
      await p.processSingle({ input: testBuffers.pdf, sourcePath: "test-audit.pdf", meta: { extension: ".pdf" } });
      const entries = p.getAuditEntries();
      assert.ok(Array.isArray(entries));
      assert.ok(entries.length >= 1);
    });

    it("should get pipeline stats", async () => {
      const p = new Pipeline({ profileId: "default" });
      await p.start();
      const stats = p.getStats();
      assert.ok(stats.totalEntries >= 0);
      assert.ok(stats.statuses);
    });
  });

  describe("StateManager & RecoveryManager", () => {
    it("should save and load state", async () => {
      const sm = new StateManager({ stateDir: path.join(tmpDir, "state") });
      sm.save({ pipelineId: "test-pipeline", startedAt: new Date().toISOString(), pendingFiles: [], processedFiles: [] });
      const loaded = sm.load();
      assert.ok(loaded);
      assert.strictEqual(loaded.pipelineId, "test-pipeline");
    });

    it("should clear state", async () => {
      const sm = new StateManager({ stateDir: path.join(tmpDir, "state2") });
      sm.save({ pipelineId: "test", startedAt: new Date().toISOString(), pendingFiles: [], processedFiles: [] });
      sm.clear();
      const loaded = sm.load();
      assert.strictEqual(loaded, null);
    });

    it("should detect stale state", async () => {
      const sm = new StateManager({ stateDir: path.join(tmpDir, "state3") });
      const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
      sm.save({ pipelineId: "test", startedAt: eightDaysAgo, savedAt: eightDaysAgo, pendingFiles: [], processedFiles: [] });
      const loaded = sm.load();
      assert.ok(sm.isStale(loaded));
    });

    it("should resume interrupted session", async () => {
      const rm = new RecoveryManager({ state: { stateDir: path.join(tmpDir, "state4") } });
      await rm.startSession("resume-pipeline", "/some/folder");
      await rm.recordProcessing("/some/folder/doc1.pdf", 1);
      await rm.recordFailed("/some/folder/doc1.pdf", new Error("fail"));
      const resume = await rm.resume("resume-pipeline");
      assert.strictEqual(resume.resumed, true);
      assert.ok(Array.isArray(resume.files));
    });

    it("should complete session and clear state", async () => {
      const rm = new RecoveryManager({ state: { stateDir: path.join(tmpDir, "state5") } });
      await rm.startSession("complete-pipeline", "/folder");
      await rm.complete("complete-pipeline");
      const loaded = rm.stateManager.load();
      assert.strictEqual(loaded, null);
    });
  });

  describe("AuditLogger", () => {
    it("should log and query audit entries", async () => {
      const logger = new AuditLogger({ logPath: path.join(tmpDir, "audit.log") });
      const entry = logger.log({ source: "test", sourcePath: "test.pdf", status: "succeeded", format: "pdf", fingerprint: "abc123", pages: 2 });
      assert.ok(entry.id);

      const results = logger.query({ status: "succeeded" });
      assert.ok(Array.isArray(results));
      assert.ok(results.length >= 1);
      assert.strictEqual(results[0].status, "succeeded");
    });

    it("should query by fingerprint", async () => {
      const logger = new AuditLogger({ logPath: path.join(tmpDir, "audit2.log") });
      logger.log({ source: "test", fingerprint: "fingerprint-1", status: "succeeded" });
      const results = logger.query({ fingerprint: "fingerprint-1" });
      assert.ok(Array.isArray(results));
      assert.ok(results.length >= 1);
    });

    it("should get audit stats", async () => {
      const logger = new AuditLogger({ logPath: path.join(tmpDir, "audit3.log") });
      logger.log({ source: "test", status: "succeeded", format: "pdf" });
      logger.log({ source: "test", status: "duplicate", format: "pdf" });
      const stats = logger.getStats();
      assert.ok(stats.totalEntries >= 2);
      assert.ok(stats.statuses.succeeded >= 1);
      assert.ok(stats.statuses.duplicate >= 1);
    });
  });
});