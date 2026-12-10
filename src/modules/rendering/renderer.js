/**
 * @fileoverview Document rendering — converts PDFs and other formats to image buffers for OCR.
 * @module modules/rendering
 */
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const { DocumentArtifact } = require("../../contracts/contracts");

class DocumentRenderer {
  constructor(opts = {}) {
    this.pdfToImageTool = opts.pdfToImageTool || "pdftoppm";
    this.renderDpi = opts.renderDpi || 300;
    this.tempDir = opts.tempDir || path.join(__dirname, "..", "..", "..", "uploads");
  }

  async render(artifact, profile = {}) {
    const ext = (artifact.extension || "").toLowerCase();

    if (ext === ".pdf") {
      return await this.renderPdf(artifact, profile);
    }

    // Already an image
    if (artifact.buffer) return artifact.buffer;
    if (artifact.filePath && fs.existsSync(artifact.filePath)) {
      return fs.readFileSync(artifact.filePath);
    }

    throw new Error("No renderable content");
  }

  async renderPdf(artifact, profile = {}) {
    const input = artifact.buffer
      ? { buffer: artifact.buffer, filename: artifact.metadata?.originalname || "input.pdf" }
      : { filePath: artifact.filePath };

    const page = profile.pdfPage || 1;
    const outputPrefix = `pdf-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    try {
      if (input.buffer) {
        const tempPdf = path.join(this.tempDir, `${outputPrefix}.pdf`);
        fs.writeFileSync(tempPdf, input.buffer);
        return await this.renderPdfPages(tempPdf, page);
      } else if (input.filePath) {
        return await this.renderPdfPages(input.filePath, page);
      }
    } catch (err) {
      throw new Error(`PDF rendering failed: ${err.message}`);
    }
  }

  async renderPdfPages(pdfPath, page) {
    const outputPrefix = pdfPath.replace(/\.pdf$/i, "");
    const cmd = `${this.pdfToImageTool} -png -r ${this.renderDpi} -f ${page} -l ${page} "${pdfPath}" "${outputPrefix}"`;

    try {
      execSync(cmd, { stdio: "ignore" });
      const outFile = `${outputPrefix}-${page}.png`;
      if (!fs.existsSync(outFile)) throw new Error("pdftoppm did not produce output");
      const buf = fs.readFileSync(outFile);
      fs.unlinkSync(outFile);
      return buf;
    } catch (err) {
      throw new Error(`pdftoppm failed: ${err.message}`);
    }
  }
}

module.exports = { DocumentRenderer };
