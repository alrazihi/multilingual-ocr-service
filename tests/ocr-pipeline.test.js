/**
 * OCR pipeline regression tests — real HTTP requests against the default
 * entry point with real image/PDF payloads.
 *
 * Regression history (both defects shipped undetected because no test
 * performed a real POST /ocr request):
 *  1. getScheduler()/runOcr never registered a Tesseract worker with the
 *     scheduler and used the pre-v5 addJob(lang, fn) signature, so every
 *     image OCR request failed HTTP 500.
 *  2. extractPdfText read `.text` from the Promise returned by pdf-parse
 *     (v1 is async), so PDF uploads returned HTTP 200 with empty text.
 *
 * Image OCR needs Tesseract.js language data (downloaded/cached by
 * tesseract.js on first use), hence the generous timeouts.
 */
process.env.API_KEYS = process.env.API_KEYS || "ocr-pipeline-test-key";
process.env.RBAC_ASSIGNMENTS = process.env.RBAC_ASSIGNMENTS || "ocr-pipeline-test-key=admin";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { PDFDocument, StandardFonts } = require("pdf-lib");
const { app, getScheduler } = require("../app");

let server;
let base;

async function makeTextPdf(text) {
  const doc = await PDFDocument.create();
  // Padding keeps the fixture above MIN_FILE_SIZE (1024 bytes).
  doc.setTitle("x".repeat(1500));
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(text, { x: 72, y: 720, font, size: 24 });
  // Classic (uncompressed) xref table: the pdf-parse/pdf.js version in
  // use cannot read pdf-lib's default xref streams.
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

async function makeTextImagePng() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="400">` +
    `<rect width="100%" height="100%" fill="white"/>` +
    `<text x="60" y="230" font-family="Arial, sans-serif" font-size="120" fill="black">Hello DocuCore</text></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

async function postOcr(buffer, filename, contentType, lang) {
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: contentType }), filename);
  form.append("lang", lang);
  const res = await fetch(`${base}/ocr`, { method: "POST", body: form });
  return { status: res.status, body: await res.json() };
}

describe("OCR pipeline (real requests)", () => {
  before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.on("listening", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    try {
      await getScheduler().terminate();
    } catch (err) {
      // No worker was ever created (e.g. every test skipped) — nothing to stop.
    }
  });

  it("POST /ocr extracts text from a text-bearing PDF", async () => {
    const pdf = await makeTextPdf("Hello DocuCore PDF");
    assert.ok(pdf.length >= 1024, "fixture must pass MIN_FILE_SIZE");
    const { status, body } = await postOcr(pdf, "fixture.pdf", "application/pdf", "eng");
    assert.strictEqual(status, 200);
    assert.strictEqual(typeof body.text, "string");
    assert.ok(
      body.text.includes("Hello DocuCore PDF"),
      `expected extracted PDF text, got ${JSON.stringify(body.text)}`
    );
  });

  it("POST /ocr OCRs a real image for eng, ara and fra", { timeout: 600000 }, async () => {
    const png = await makeTextImagePng();
    assert.ok(png.length >= 1024, "fixture must pass MIN_FILE_SIZE");
    for (const lang of ["eng", "ara", "fra"]) {
      const { status, body } = await postOcr(png, "fixture.png", "image/png", lang);
      assert.strictEqual(status, 200, `${lang}: expected 200, got ${status} (${body.error || ""})`);
      assert.strictEqual(typeof body.text, "string", `${lang}: text must be a string`);
      assert.strictEqual(typeof body.confidence, "number", `${lang}: confidence must be a number`);
      assert.strictEqual(body.language, lang);
      if (lang === "eng") {
        assert.match(body.text, /hello/i, `eng: expected to recognize rendered text, got ${JSON.stringify(body.text)}`);
      }
    }
  });
});
