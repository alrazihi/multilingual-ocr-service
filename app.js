const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const { createWorker, createScheduler } = require("tesseract.js");
const sharp = require("sharp");
require("dotenv").config();

const { processArabicPipeline, tokenizeArabicText, containsArabic, detectTextDirection } = require("./src/arabicPipeline");
const { processFrenchPipeline } = require("./src/frenchPipeline");

const app = express();

const PORT = parseInt(process.env.PORT || "5000", 10);
const MAX_FILE_SIZE = parseInt(process.env.MAX_FILE_SIZE || "10485760", 10);
const MIN_FILE_SIZE = parseInt(process.env.MIN_FILE_SIZE || "1024", 10);
const DEFAULT_CONFIDENCE_THRESHOLD = parseInt(process.env.CONFIDENCE_THRESHOLD || "60", 10);
const OCR_TIMEOUT_MS = parseInt(process.env.OCR_TIMEOUT_MS || "120000", 10);
const RATE_LIMIT_MAX = parseInt(process.env.RATE_LIMIT_MAX || "20", 10);
const RATE_LIMIT_WINDOW_MS = parseInt(process.env.RATE_LIMIT_WINDOW_MS || "900000", 10);
const CORS_ORIGINS = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(",").map((o) => o.trim())
  : ["http://localhost:3000", "http://localhost:5000"];

const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/tiff", "image/bmp"];
const ALLOWED_EXTENSIONS = [".png", ".jpg", ".jpeg", ".tiff", ".bmp", ".pdf"];
const VALID_LANGUAGES = ["eng", "ara", "fra", "eng+ara", "eng+fra", "ara+fra", "eng+ara+fra"];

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

const textLimiter = rateLimit({
  windowMs: RATE_LIMIT_WINDOW_MS,
  max: RATE_LIMIT_MAX * 3,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests, please try again later." },
});

function validateImageFormat(file) {
  const ext = path.extname(file.originalname).toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return `Unsupported file extension: ${ext}. Allowed: ${ALLOWED_EXTENSIONS.join(", ")}`;
  }
  if (file.mimetype && !ALLOWED_IMAGE_TYPES.includes(file.mimetype) && file.mimetype !== "application/pdf") {
    return `Unsupported MIME type: ${file.mimetype}`;
  }
  return null;
}

function validateFileSize(file) {
  if (!file.size || file.size < MIN_FILE_SIZE) {
    return `File too small: ${file.size} bytes. Minimum: ${MIN_FILE_SIZE} bytes`;
  }
  if (file.size > MAX_FILE_SIZE) {
    return `File too large: ${file.size} bytes. Maximum: ${MAX_FILE_SIZE} bytes`;
  }
  return null;
}

async function validateImageContent(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".pdf") return null;
  try {
    const metadata = await sharp(filePath).metadata();
    if (!metadata.format) {
      return "Unable to determine image format";
    }
    return null;
  } catch {
    return "File content is not a valid image";
  }
}

function validateLanguage(lang) {
  if (!VALID_LANGUAGES.includes(lang)) {
    return `Unsupported language: ${lang}. Allowed: ${VALID_LANGUAGES.join(", ")}`;
  }
  return null;
}

function checkConfidenceThreshold(confidence, threshold = DEFAULT_CONFIDENCE_THRESHOLD) {
  if (confidence < threshold) {
    return { warning: true, message: `Low OCR confidence: ${confidence}% (threshold: ${threshold}%)` };
  }
  return { warning: false };
}

const pdfParse = require("pdf-parse");

async function extractPdfText(filePath) {
  try {
    const dataBuffer = fs.readFileSync(filePath);
    // pdf-parse v1 returns a Promise; reading .text synchronously yielded "".
    const pdfData = await pdfParse(dataBuffer);
    return pdfData.text || "";
  } catch (err) {
    console.error("PDF parsing error:", err.message);
    throw new Error("PDF parsing is currently unavailable");
  }
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, "uploads");
    if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `ocr-${Date.now()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (req, file, cb) => {
    const allowed = [".png", ".jpg", ".jpeg", ".tiff", ".bmp", ".pdf"];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error("Unsupported file type"), false);
  },
});

// Serve the enterprise OCR UI from public/ui/
app.use(express.static(path.join(__dirname, "public", "ui")));

let scheduler = null;

function getScheduler() {
  if (!scheduler) {
    scheduler = createScheduler();
  }
  return scheduler;
}

// One Tesseract.js worker per requested language string (e.g. "eng",
// "ara", "eng+ara"), created lazily and registered with the shared
// scheduler. Without registration the scheduler rejects every job
// ("You need to have at least one worker before adding jobs").
// Worker-creation failures are not cached, so a later request retries.
const workerPromises = new Map();
const workerChains = new Map();

function ensureWorker(lang) {
  if (!workerPromises.has(lang)) {
    const promise = (async () => {
      const worker = await createWorker(lang);
      getScheduler().addWorker(worker);
      return worker;
    })();
    promise.catch(() => workerPromises.delete(lang));
    workerPromises.set(lang, promise);
  }
  return workerPromises.get(lang);
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("OCR processing timed out")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function runOcr(buffer, lang = "eng") {
  const worker = await ensureWorker(lang);
  // Serialize jobs per worker: a single Tesseract worker handles one
  // recognition at a time. (The v5 scheduler's dequeue picks any idle
  // worker regardless of language, so jobs are dispatched to the
  // per-language worker directly; workers stay registered with the
  // scheduler purely for lifecycle/termination.)
  const prev = workerChains.get(lang) || Promise.resolve();
  const job = prev.catch(() => {}).then(() => worker.recognize(buffer));
  workerChains.set(lang, job.catch(() => {}));
  const { data } = await withTimeout(job, OCR_TIMEOUT_MS);
  return data;
}

async function preprocessImage(imagePath) {
  const buffer = await sharp(imagePath)
    .resize({ width: 2000, withoutEnlargement: true })
    .grayscale()
    .normalize()
    .sharpen()
    .toBuffer();
  return buffer;
}

function buildOcrResponse(result, lang, arabicOptions = {}) {
  const {
    convertNumerals = false,
    normalizeHamza = false,
    normalizeTaMarbuta = false,
    normalizeAlifMaqsura = false,
    normalizeTatweel = false,
    removeDiacritics = false,
    applyOcrCorrections = false,
  } = arabicOptions;

  const cleanedText = result.text || "";
  const confidenceWarning = checkConfidenceThreshold(result.confidence || 0);
  const arabicDetected = containsArabic(cleanedText);
  const direction = detectTextDirection(cleanedText);
  const pipeline = processArabicPipeline(cleanedText, {
    normalizeHamza,
    normalizeTaMarbuta,
    normalizeAlifMaqsura,
    normalizeTatweel,
    removeDiacritics,
    convertNumerals,
    applyOcrCorrections,
  });

  return {
    text: cleanedText,
    language: lang,
    confidence: result.confidence || 0,
    words: result.words?.length || 0,
    warning: confidenceWarning.warning,
    warningMessage: confidenceWarning.message,
    containsArabic: arabicDetected,
    direction,
    ...pipeline,
  };
}

const api = { runOcr, extractPdfText, getScheduler, buildOcrResponse, preprocessImage };

app.get("/", (req, res) => {
  const p = path.join(__dirname, "public", "ui", "index.html");
  if (fs.existsSync(p)) {
    res.type("text/html").send(fs.readFileSync(p));
  } else {
    res.type("text/html").sendFile(path.join(__dirname, "views", "index.ejs"));
  }
});

// SPA fallback for deep linking — serve index.html for unknown GET paths
// that are not API endpoints. Hash-based client routing handles the rest.
app.get(/^(?!\/api|\/health|\/text|\/ocr|\/legacy-form|\/uploads).*$/, (req, res) => {
  const p = path.join(__dirname, "public", "ui", "index.html");
  if (fs.existsSync(p)) {
    res.type("text/html").send(fs.readFileSync(p));
  } else {
    res.status(404).json({ error: "Not found" });
  }
});

// Legacy frontend form (still available)
app.get("/legacy-form", (req, res) => {
  res.type("text/html").send(fs.readFileSync(path.join(__dirname, "views", "index.ejs")));
});

app.get("/api", (req, res) => {
  res.json({
    service: "multilingual-ocr-service",
    status: "running",
    endpoints: ["/health", "/ocr", "/ocr/batch", "/text/arabic/normalize", "/text/arabic/analyze", "/text/french/normalize", "/text/french/analyze"],
    supportedLanguages: VALID_LANGUAGES,
    maxFileSize: `${MAX_FILE_SIZE / 1024 / 1024}MB`,
  });
});

app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "multilingual-ocr-service", timestamp: new Date().toISOString() });
});

app.post("/ocr", uploadLimiter, upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded" });

  const formatError = validateImageFormat(req.file);
  if (formatError) {
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: formatError });
  }

  const sizeError = validateFileSize(req.file);
  if (sizeError) {
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: sizeError });
  }

  const contentError = await validateImageContent(req.file.path);
  if (contentError) {
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: contentError });
  }

  const lang = req.body.lang || "eng";
  const langError = validateLanguage(lang);
  if (langError) {
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    return res.status(400).json({ error: langError });
  }

  const convertNumerals = req.body.convertNumerals === "true";
  const normalizeHamza = req.body.normalizeHamza === "true";
  const normalizeTaMarbuta = req.body.normalizeTaMarbuta === "true";
  const normalizeAlifMaqsura = req.body.normalizeAlifMaqsura === "true";
  const normalizeTatweel = req.body.normalizeTatweel === "true";
  const removeDiacritics = req.body.removeDiacritics === "true";
  const applyOcrCorrections = req.body.applyOcrCorrections === "true";

  try {
    const ext = path.extname(req.file.originalname).toLowerCase();
    if (ext === ".pdf") {
      const pdfText = await api.extractPdfText(req.file.path);
      const fakeResult = { text: pdfText, confidence: 0, words: [] };
      const response = api.buildOcrResponse(fakeResult, lang, {
        convertNumerals,
        normalizeHamza,
        normalizeTaMarbuta,
        normalizeAlifMaqsura,
        normalizeTatweel,
        removeDiacritics,
        applyOcrCorrections,
      });
      response.pages = 1;
      res.json(response);
    } else {
      const buffer = await api.preprocessImage(req.file.path);
      const result = await api.runOcr(buffer, lang);
      res.json(api.buildOcrResponse(result, lang, {
        convertNumerals,
        normalizeHamza,
        normalizeTaMarbuta,
        normalizeAlifMaqsura,
        normalizeTatweel,
        removeDiacritics,
        applyOcrCorrections,
      }));
    }
  } catch (err) {
    console.error("OCR error:", err.message);
    if (err.message && err.message.includes("timeout")) {
      res.status(408).json({ error: "OCR processing timed out" });
    } else {
      res.status(500).json({ error: "OCR processing failed" });
    }
  } finally {
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
  }
});

app.post("/ocr/batch", uploadLimiter, upload.array("files", 10), async (req, res) => {
  if (!req.files?.length) return res.status(400).json({ error: "No files uploaded" });

  const lang = req.body.lang || "eng";
  const langError = validateLanguage(lang);
  if (langError) {
    for (const f of req.files) {
      if (fs.existsSync(f.path)) fs.unlinkSync(f.path);
    }
    return res.status(400).json({ error: langError });
  }

  const convertNumerals = req.body.convertNumerals === "true";
  const normalizeHamza = req.body.normalizeHamza === "true";
  const normalizeTaMarbuta = req.body.normalizeTaMarbuta === "true";
  const normalizeAlifMaqsura = req.body.normalizeAlifMaqsura === "true";
  const normalizeTatweel = req.body.normalizeTatweel === "true";
  const removeDiacritics = req.body.removeDiacritics === "true";
  const applyOcrCorrections = req.body.applyOcrCorrections === "true";

  const results = [];

  for (const file of req.files) {
    const formatError = validateImageFormat(file);
    if (formatError) {
      results.push({ file: file.originalname, error: formatError });
      if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
      continue;
    }

    const sizeError = validateFileSize(file);
    if (sizeError) {
      results.push({ file: file.originalname, error: sizeError });
      if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
      continue;
    }

    const contentError = await validateImageContent(file.path);
    if (contentError) {
      results.push({ file: file.originalname, error: contentError });
      if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
      continue;
    }

    try {
      const ext = path.extname(file.originalname).toLowerCase();
      let result;
      if (ext === ".pdf") {
        const pdfText = await api.extractPdfText(file.path);
        result = { text: pdfText, confidence: 0, words: [] };
      } else {
        const buffer = await api.preprocessImage(file.path);
        result = await api.runOcr(buffer, lang);
      }
      const response = api.buildOcrResponse(result, lang, {
        convertNumerals,
        normalizeHamza,
        normalizeTaMarbuta,
        normalizeAlifMaqsura,
        normalizeTatweel,
        removeDiacritics,
        applyOcrCorrections,
      });
      if (ext === ".pdf") response.pages = 1;
      results.push({ file: file.originalname, ...response });
    } catch (err) {
      console.error("Batch OCR error:", err.message);
      results.push({ file: file.originalname, error: "OCR processing failed" });
    } finally {
      if (fs.existsSync(file.path)) fs.unlinkSync(file.path);
    }
  }

  res.json({ results, processed: results.length });
});

app.post("/text/arabic/normalize", textLimiter, express.text({ type: "text/plain", limit: "1mb" }), (req, res) => {
  const text = req.body || "";
  const query = req.query;

  const convertNumerals = query.convertNumerals === "true";
  const normalizeHamza = query.normalizeHamza === "true";
  const normalizeTaMarbuta = query.normalizeTaMarbuta === "true";
  const normalizeAlifMaqsura = query.normalizeAlifMaqsura === "true";
  const normalizeTatweel = query.normalizeTatweel === "true";
  const removeDiacritics = query.removeDiacritics === "true";
  const applyOcrCorrections = query.applyOcrCorrections === "true";

  const pipeline = processArabicPipeline(text, {
    normalizeHamza,
    normalizeTaMarbuta,
    normalizeAlifMaqsura,
    normalizeTatweel,
    removeDiacritics,
    convertNumerals,
    applyOcrCorrections,
  });

  res.json({
    ...pipeline,
    language: "ara",
  });
});

app.post("/text/arabic/analyze", textLimiter, express.text({ type: "text/plain", limit: "1mb" }), (req, res) => {
  const text = req.body || "";
  const query = req.query;

  const normalizeHamza = query.normalizeHamza === "true";
  const normalizeTaMarbuta = query.normalizeTaMarbuta === "true";
  const normalizeAlifMaqsura = query.normalizeAlifMaqsura === "true";
  const normalizeTatweel = query.normalizeTatweel === "true";
  const removeDiacritics = query.removeDiacritics === "true";

  const pipeline = processArabicPipeline(text, {
    normalizeHamza,
    normalizeTaMarbuta,
    normalizeAlifMaqsura,
    normalizeTatweel,
    removeDiacritics,
  });

  const tokens = tokenizeArabicText(pipeline.normalizedText);
  const wordFrequency = {};
  for (const token of tokens) {
    wordFrequency[token] = (wordFrequency[token] || 0) + 1;
  }
  const sortedFrequency = Object.entries(wordFrequency)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([word, count]) => ({ word, count }));

  res.json({
    ...pipeline,
    language: "ara",
    wordFrequency: sortedFrequency,
    morphologicalHints: pipeline.morphologicalHints,
    summary: pipeline.summary,
    complexity: pipeline.complexity,
  });
});

app.post("/text/french/normalize", textLimiter, express.text({ type: "text/plain", limit: "1mb" }), (req, res) => {
  const text = req.body || "";
  const query = req.query;
  const accentMode = query.accentMode || "default";

  const pipeline = processFrenchPipeline(text, { accentMode });

  res.json({
    ...pipeline,
    language: "fra",
  });
});

app.post("/text/french/analyze", textLimiter, express.text({ type: "text/plain", limit: "1mb" }), (req, res) => {
  const text = req.body || "";
  const query = req.query;
  const accentMode = query.accentMode || "default";

  const pipeline = processFrenchPipeline(text, { accentMode });

  res.json({
    ...pipeline,
    language: "fra",
  });
});

// Mount automation platform routes under /api/v1 (real existing routes)
const automationModule = require("./src/modules/automation/api/routes");
const { setEngine } = automationModule;
const automationRouter = automationModule.router;
const { PipelineEngine } = require("./src/modules/automation/engine");
const automationEngine = new PipelineEngine({});
setEngine(automationEngine);

// Require domain singletons (needed by loadAll and the write-through boundary).
const documentRepoModule = require("./src/modules/document-repository/http-adapter");
const reviewWorkstation = require("./src/modules/review-workstation");

// SQLite persistence (enabled via PERSISTENCE_ENABLED=true or DATABASE_PATH)
// When PERSISTENCE_REQUIRED=true, startup fails hard if the DB cannot be opened/restored.
// Phase 4C.1: PostgreSQL is used ONLY when explicitly selected
// (PERSISTENCE_BACKEND=postgres + POSTGRES_ENABLED=true); the SQLite path
// below is byte-for-byte the Phase 4B.2 behavior.
let persistenceManager = null;
const requirePersistence = process.env.PERSISTENCE_REQUIRED === "true";
const isPostgresPersistence = (() => {
  try {
    const { createPersistenceManager } = require("./src/modules/persistence");
    persistenceManager = createPersistenceManager({ requirePersistence });
    return persistenceManager && persistenceManager.backend === "postgres";
  } catch (e) {
    if (requirePersistence) {
      console.error("Persistence initialization FAILED (required):", e.message);
      throw e;
    }
    console.warn("Persistence initialization skipped:", e.message);
    return false;
  }
})();
let persistenceReadyPromise = null;
if (persistenceManager && isPostgresPersistence) {
  persistenceReadyPromise = (async () => {
    await persistenceManager.open();
    await persistenceManager.loadAll({
      repository: documentRepoModule.repository,
      workflow: reviewWorkstation.workflow,
      correctionStore: reviewWorkstation.store,
      auditTrail: reviewWorkstation.audit,
    });
  })();
  persistenceReadyPromise.catch((e) => {
    console.error("PostgreSQL persistence initialization FAILED:", e.message);
    if (requirePersistence) process.exit(1);
  });
} else if (persistenceManager) {
  try {
    persistenceManager.open();
    // Load state on startup (no-op for NullPersistenceManager)
    persistenceManager.loadAll({
      repository: documentRepoModule.repository,
      workflow: reviewWorkstation.workflow,
      correctionStore: reviewWorkstation.store,
      auditTrail: reviewWorkstation.audit,
    });
  } catch (e) {
    if (requirePersistence) {
      console.error("Persistence initialization FAILED (required):", e.message);
      throw e;
    }
    console.warn("Persistence initialization skipped:", e.message);
  }
}

// Write-through persistence: flush state durably before mutation responses are sent.
// Mounted before routes so res.send/res.json are patched first. Reads (GET/HEAD)
// and NullPersistenceManager are unaffected.
const { createWriteThroughMiddleware } = require("./src/modules/persistence/write-through");
let durabilityMiddleware = null;
if (persistenceManager && isPostgresPersistence) {
  const { createPostgresDurableMiddleware } = require("./src/modules/persistence/postgres/durable-boundary");
  durabilityMiddleware = createPostgresDurableMiddleware({
    persistenceManager,
    repository: documentRepoModule.repository,
    workflow: reviewWorkstation.workflow,
    correctionStore: reviewWorkstation.store,
    auditTrail: reviewWorkstation.audit,
    readyPromise: persistenceReadyPromise,
  });
  app.use(durabilityMiddleware);
} else if (persistenceManager) {
  durabilityMiddleware = createWriteThroughMiddleware({
    persistenceManager,
    repository: documentRepoModule.repository,
    workflow: reviewWorkstation.workflow,
    correctionStore: reviewWorkstation.store,
    auditTrail: reviewWorkstation.audit,
  });
  app.use(durabilityMiddleware);
}

// Mount routes (preserve original precedence order).
app.use("/api/v1", automationRouter);

// Mount Document Repository routes under /api/v1
app.use("/api/v1", documentRepoModule.router);

// Mount Review Workstation routes under /api/v1
const reviewRouterModule = require("./src/modules/review-workstation/http-adapter");
app.use("/api/v1", reviewRouterModule.router);

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: `Upload error: ${err.message}` });
  }
  console.error("Unhandled error:", err.message);
  res.status(500).json({ error: "Internal server error" });
});

function gracefulShutdown() {
  console.log("Received shutdown signal, draining...");
  // Persist state before closing
  if (persistenceManager) {
    try {
      const revWorkstation = require("./src/modules/review-workstation");
      persistenceManager.saveAll({
        repository: documentRepoModule.repository,
        workflow: revWorkstation.workflow,
        correctionStore: revWorkstation.store,
        auditTrail: revWorkstation.audit,
      });
      console.log("State persisted to SQLite");
    } catch (e) {
      console.error("Failed to persist state:", e.message);
    }
  }
  app.close(() => {
    console.log("HTTP server closed");
    if (scheduler) {
      scheduler.terminate();
    }
  });
  setTimeout(() => {
    console.error("Forced shutdown due to timeout");
    process.exit(1);
  }, 10000);
}

let postgresShutdownStarted = false;
let httpServer = null;
async function gracefulShutdownPostgres() {
  if (postgresShutdownStarted) return;
  postgresShutdownStarted = true;
  console.log("Received shutdown signal, draining (PostgreSQL)...");
  const force = setTimeout(() => {
    console.error("Forced shutdown due to timeout");
    process.exit(1);
  }, 10000);
  try {
    const revWorkstation = require("./src/modules/review-workstation");
    const results = await persistenceManager.saveAll({
      repository: documentRepoModule.repository,
      workflow: revWorkstation.workflow,
      correctionStore: revWorkstation.store,
      auditTrail: revWorkstation.audit,
    });
    console.log("State persisted to PostgreSQL:", JSON.stringify(results));
  } catch (e) {
    console.error("Failed to persist state to PostgreSQL:", e.message);
  }
  try { await persistenceManager.close(); } catch (e) { /* ignore */ }
  const finish = () => {
    console.log("HTTP server closed");
    if (scheduler) {
      scheduler.terminate();
    }
    clearTimeout(force);
  };
  if (httpServer) httpServer.close(finish);
  else finish();
}

process.on("SIGTERM", isPostgresPersistence ? gracefulShutdownPostgres : gracefulShutdown);
process.on("SIGINT", isPostgresPersistence ? gracefulShutdownPostgres : gracefulShutdown);

module.exports = { app, ...api };

if (require.main === module) {
  httpServer = app.listen(PORT, () => {
    console.log(`OCR service running on http://localhost:${PORT}`);
  });
}
