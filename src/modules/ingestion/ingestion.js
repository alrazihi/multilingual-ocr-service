/**
 * @fileoverview Document ingestion — loads raw input into DocumentArtifact.
 * @module modules/ingestion
 */
const fs = require("fs");
const path = require("path");

const { DocumentArtifact } = require("../../contracts/contracts");

class DocumentIngestion {
  constructor({ uploadDir } = {}) {
    this.uploadDir = uploadDir || path.join(__dirname, "..", "..", "..", "uploads");
    if (!fs.existsSync(this.uploadDir)) fs.mkdirSync(this.uploadDir, { recursive: true });
  }

  fromBuffer(buffer, meta = {}) {
    const ext = meta.extension || "";
    return new DocumentArtifact({
      inputType: meta.inputType || "image",
      filePath: null,
      buffer,
      mimeType: meta.mimeType || "",
      extension: ext,
      size: buffer ? buffer.length : (meta.size || 0),
      pages: meta.pages || null,
      metadata: meta.metadata || {},
    });
  }

  fromFile(filePath, meta = {}) {
    const ext = meta.extension || path.extname(filePath).toLowerCase();
    return new DocumentArtifact({
      inputType: meta.inputType || (ext === ".pdf" ? "pdf" : "image"),
      filePath,
      buffer: null,
      mimeType: meta.mimeType || "",
      extension: ext,
      size: meta.size || 0,
      pages: meta.pages || null,
      metadata: meta.metadata || {},
    });
  }

  fromUploadedFile(file) {
    const ext = path.extname(file.originalname || "").toLowerCase();
    return new DocumentArtifact({
      inputType: ext === ".pdf" ? "pdf" : "image",
      filePath: file.path,
      buffer: null,
      mimeType: file.mimetype || "",
      extension: ext,
      size: file.size || 0,
      metadata: { originalname: file.originalname, fieldname: file.fieldname },
    });
  }

  fromText(text, meta = {}) {
    return new DocumentArtifact({
      inputType: "text",
      filePath: null,
      buffer: Buffer.from(text || "", "utf-8"),
      mimeType: "text/plain",
      extension: ".txt",
      size: Buffer.byteLength(text || ""),
      metadata: meta.metadata || {},
    });
  }
}

module.exports = { DocumentIngestion };
