/**
 * @fileoverview Modular OCR service entry point — wires contracts, profiles, DI,
 * ingestion, validation, preprocessing, engines, pipeline, serialization, storage
 * and versioned /api/v1 routes. Legacy app.js routes are untouched.
 * @module app.modular
 */
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
require("dotenv").config();

const { makeOcrController } = require("./api/v1/controllers/ocrController");
const { createEngine } = require("./src/modules/engines/factory");
const { ConfigurationProfiles } = require("./src/config/profiles");
const { makeDiContainer } = require("./src/config/di");
const { DocumentIngestion } = require("./src/modules/ingestion/ingestion");
const { FileValidator } = require("./src/modules/validation/validator");
const { OcrPipeline } = require("./src/modules/pipeline/pipeline");

const app = express();

const PORT = parseInt(process.env.PORT || "5001", 10);
const MAX_FILE_SIZE = parseInt(process.env.MAX_FILE_SIZE || "10485760", 10);
const RATE_LIMIT_MAX = parseInt(process.env.RATE_LIMIT_MAX || "20", 10);
const RATE_LIMIT_WINDOW_MS = parseInt(process.env.RATE_LIMIT_WINDOW_MS || "900000", 10);
const CORS_ORIGINS = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(",").map((o) => o.trim())
  : ["http://localhost:3000", "http://localhost:5000"];

const ALLOWED_EXTENSIONS = [".png", ".jpg", ".jpeg", ".tiff", ".bmp", ".pdf"];
const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/tiff", "image/bmp"];

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin || CORS_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error("Not allowed by CORS"));
  },
  methods: ["GET", "POST"],
  allowedHeaders: ["Content-Type", "Authorization", "x-api-key"],
};

app.use(helmet());
app.use(cors(corsOptions));
app.use(morgan("combined"));
app.use(express.json({ limit: "10mb" }));

const uploadLimiter = rateLimit({
  windowMs: RATE_LIMIT_WINDOW_MS,
  max: RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many uploads, please try again later." },
});

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, "uploads");
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `modular-ocr-${Date.now()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_EXTENSIONS.includes(ext)) cb(null, true);
    else cb(new Error("Unsupported file type"), false);
  },
});

function validateImageFormat(file) {
  const ext = path.extname(file.originalname).toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return `Unsupported file extension: ${ext}`;
  }
  if (file.mimetype && !ALLOWED_IMAGE_TYPES.includes(file.mimetype) && file.mimetype !== "application/pdf") {
    return `Unsupported MIME type: ${file.mimetype}`;
  }
  return null;
}

async function validateImageContent(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".pdf") return null;
  const sharp = require("sharp");
  try {
    const metadata = await sharp(filePath).metadata();
    if (!metadata.format) return "Unable to determine image format";
    return null;
  } catch {
    return "File content is not a valid image";
  }
}

function validateLanguage(lang) {
  const VALID_LANGUAGES = ["eng", "ara", "fra", "eng+ara", "eng+fra", "ara+fra", "eng+ara+fra"];
  if (!VALID_LANGUAGES.includes(lang)) {
    return `Unsupported language: ${lang}`;
  }
  return null;
}

function buildEngineFactory() {
  return {
    resolve: (req, profile) => {
      const engineName = (profile && profile.engine) || "tesseract.js";
      try {
        return createEngine(engineName, { timeoutMs: (profile && profile.ocr && profile.ocr.timeoutMs) || 120000 });
      } catch {
        return null;
      }
    },
  };
}

async function bootstrap() {
  const profiles = new ConfigurationProfiles();
  profiles.register("default", {});
  profiles.register("arabic", { lang: "ara", arabic: { applyOcrCorrections: true } });
  profiles.register("french", { lang: "fra", french: { accentMode: "default" } });

  const container = makeDiContainer({
    profiles,
    engineFactory: buildEngineFactory(),
  });

  const ingestion = new DocumentIngestion({ allowedExtensions: ALLOWED_EXTENSIONS });
  const validator = new FileValidator({
    allowedImageTypes: ALLOWED_IMAGE_TYPES,
    maxFileSize: MAX_FILE_SIZE,
    minFileSize: 1024,
  });
  container.registerInstance("fileValidator", validator);
  container.registerInstance("documentIngestion", ingestion);

  const pipeline = new OcrPipeline(container);
const { PipelineEngine } = require("./src/modules/automation/engine");
const automationModule = require("./src/modules/automation/api/routes");
const { setEngine } = automationModule;
const automationRouter = automationModule.router;

// OCR controller
const controller = makeOcrController(pipeline, buildEngineFactory());

// Automation platform setup
const automationEngine = new PipelineEngine({
  lifecycleService: container.lifecycleService,
  reviewWorkstation: container.reviewWorkstation,
  defaultEngine: "tesseract.js",
});
setEngine(automationEngine);

app.get("/api/v1", controller.serviceInfo);
app.post("/api/v1/ocr", uploadLimiter, upload.single("file"), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: "No file uploaded" });
      const fmtErr = validateImageFormat(req.file);
      if (fmtErr) {
        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        return res.status(400).json({ error: fmtErr });
      }
      const lang = (req.body && req.body.lang) || "eng";
      const langErr = validateLanguage(lang);
      if (langErr) {
        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        return res.status(400).json({ error: langErr });
      }
      const contentErr = await validateImageContent(req.file.path);
      if (contentErr) {
        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
        return res.status(400).json({ error: contentErr });
      }
      const result = await pipeline.run(
        { filePath: req.file.path, mimeType: req.file.mimetype, extension: path.extname(req.file.originalname).toLowerCase() },
        buildEngineFactory().resolve(req, {}),
        { lang }
      );
      res.json(result);
    } catch (err) {
      console.error("Modular OCR error:", err.message);
      res.status(500).json({ error: "OCR processing failed" });
    } finally {
      if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    }
  });

  app.get("/api/v1/health", (req, res) => {
    res.json({ status: "ok", service: "multilingual-ocr-service", mode: "modular", timestamp: new Date().toISOString() });
  });

  // Mount automation platform routes (pipelines, executions, webhooks, openapi)
  app.use("/api/v1", automationRouter);

  // Mount Document Repository routes under /api/v1
  const documentRepoModule = require("./src/modules/document-repository/http-adapter");
  app.use("/api/v1", documentRepoModule.router);

  // Mount Review Workstation routes under /api/v1
  const reviewModule = require("./src/modules/review-workstation/http-adapter");
  app.use("/api/v1", reviewModule.router);

  return { app, container, pipeline };
}

let started = null;
bootstrap().then((result) => {
  started = result;
  if (require.main === module) {
    result.app.listen(PORT, () => {
      console.log(`Modular OCR service running on http://localhost:${PORT}`);
    });
  }
}).catch((err) => {
  console.error("Modular bootstrap failed:", err.message);
  process.exit(1);
});

module.exports = { app, bootstrap, started };
