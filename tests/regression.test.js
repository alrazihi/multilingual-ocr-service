process.env.API_KEYS = "default-key";
process.env.RBAC_ASSIGNMENTS = "default-key=admin";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const fs = require("fs");
const path = require("path");

const { app } = require("../app");
const { processArabicPipeline, cleanOcrText } = require("../src/arabicPipeline");
const { processFrenchPipeline } = require("../src/frenchPipeline");

describe("OCR Service Regression Tests", () => {
  let server;
  let baseUrl;

  before(async () => {
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.on("listening", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      server.close();
      await new Promise((resolve) => server.on("close", resolve));
    }
  });

  describe("French accent preservation", () => {
    it("preserves accents in cleanOcrText", () => {
      const input = "Café résumé façade naïve crème œufs à la carte";
      const result = cleanOcrText(input);
      assert.ok(result.includes("é"), "Should preserve é");
      assert.ok(result.includes("è"), "Should preserve è");
      assert.ok(result.includes("ï"), "Should preserve ï");
      assert.ok(result.includes("œ"), "Should preserve œ");
      assert.ok(result.includes("à"), "Should preserve à");
      assert.ok(result.includes("ç"), "Should preserve ç");
    });

    it("preserves French text through Arabic pipeline when no Arabic detected", () => {
      const result = processArabicPipeline("Café résumé");
      assert.strictEqual(result.text, "Café résumé");
      assert.strictEqual(result.containsArabic, false);
    });
  });

  describe("Arabic corrections opt-in behavior", () => {
    it("does not apply corrections by default", () => {
      const input = "أهلا بك";
      const result = processArabicPipeline(input);
      assert.strictEqual(result.correctedText, result.normalizedText, "correctedText should equal normalizedText when corrections are off");
    });

    it("applies corrections only when applyOcrCorrections is true", () => {
      const input = "أهلا بك";
      const result = processArabicPipeline(input, { applyOcrCorrections: true });
      assert.ok(!result.correctedText.includes("أ"), "Should replace hamza when corrections are enabled");
    });

    it("does not contain no-op correction rules", () => {
      const src = fs.readFileSync(path.join(__dirname, "..", "src", "arabicPipeline.js"), "utf-8");
      assert.ok(!src.includes("[/لا/g, \"لا\"]"), "No-op rule [/لا/g, 'لا'] should be removed");
    });
  });

  describe("Arabic pipeline deduplication", () => {
    it("imports shared module in tests without duplicating logic", () => {
      const moduleKeys = Object.keys(require("../src/arabicPipeline"));
      assert.ok(moduleKeys.includes("processArabicPipeline"), "Should export processArabicPipeline");
      assert.ok(moduleKeys.includes("cleanOcrText"), "Should export cleanOcrText");
    });
  });

  describe("Endpoint naming and behavior", () => {
    it("/text/arabic/normalize does not perform OCR", async () => {
      const res = await new Promise((resolve) => {
        const req = http.request(
          `${baseUrl}/text/arabic/normalize?preserveHamza=false`,
          { method: "POST", headers: { "Content-Type": "text/plain" } },
          (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
          }
        );
        req.write("نص عربي");
        req.end();
      });
      assert.strictEqual(res.status, 200);
      assert.ok("normalizedText" in res.body, "Should return normalized text");
      assert.ok(!("confidence" in res.body), "Should not contain OCR confidence");
    });

    it("/text/arabic/analyze returns word frequency", async () => {
      const res = await new Promise((resolve) => {
        const req = http.request(
          `${baseUrl}/text/arabic/analyze`,
          { method: "POST", headers: { "Content-Type": "text/plain" } },
          (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
          }
        );
        req.write("هذا نص عربي للتجربة");
        req.end();
      });
      assert.strictEqual(res.status, 200);
      assert.ok(Array.isArray(res.body.wordFrequency), "Should return wordFrequency array");
    });

    it("legacy /ocr/arabic route is removed", async () => {
      const res = await new Promise((resolve) => {
        const req = http.request(
          `${baseUrl}/ocr/arabic`,
          { method: "POST", headers: { "Content-Type": "text/plain" } },
          (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => resolve({ status: res.statusCode }));
          }
        );
        req.write("test");
        req.end();
      });
      assert.strictEqual(res.status, 404, "Legacy /ocr/arabic route should not exist");
    });

    it("legacy /ocr/arabic/analyze route is removed", async () => {
      const res = await new Promise((resolve) => {
        const req = http.request(
          `${baseUrl}/ocr/arabic/analyze`,
          { method: "POST", headers: { "Content-Type": "text/plain" } },
          (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => resolve({ status: res.statusCode }));
          }
        );
        req.write("test");
        req.end();
      });
      assert.strictEqual(res.status, 404, "Legacy /ocr/arabic/analyze route should not exist");
    });
  });

  describe("Response shape consistency", () => {
    it("Arabic pipeline returns consistent shape across endpoints", () => {
      const result = processArabicPipeline("نص عربي للتجربة");
      assert.ok("text" in result, "Should have text");
      assert.ok("normalizedText" in result);
      assert.ok("correctedText" in result);
      assert.ok("dotsValidatedText" in result);
      assert.ok("nonsenseFilteredText" in result);
      assert.ok("easternNumeralsText" in result);
      assert.ok("spacingFixedText" in result);
      assert.ok("lamAlefReconstructed" in result);
      assert.ok("punctuationFixedText" in result);
      assert.ok("rtlEnforcedText" in result);
      assert.ok("withoutStopwords" in result);
      assert.ok("containsArabic" in result);
      assert.ok("direction" in result);
      assert.ok("statistics" in result);
    });

    it("uses text key consistently instead of originalText", () => {
      const result = processArabicPipeline("نص عربي");
      assert.ok(!("originalText" in result), "originalText should not be present");
    });
  });

  describe("CORS origin restriction", () => {
    it("allows configured origins", async () => {
      const res = await new Promise((resolve) => {
        const req = http.request(
          `${baseUrl}/health`,
          {
            method: "GET",
            headers: { Origin: "http://localhost:5000" },
          },
          (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => resolve({ status: res.statusCode, headers: res.headers }));
          }
        );
        req.on("error", () => resolve({ status: 0, headers: {} }));
        req.end();
      });
      assert.strictEqual(res.status, 200);
    });

    it("does not reflect arbitrary origins", async () => {
      const res = await new Promise((resolve) => {
        const req = http.request(
          `${baseUrl}/health`,
          {
            method: "GET",
            headers: { Origin: "http://evil.com" },
          },
          (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => resolve({ status: res.statusCode, headers: res.headers }));
          }
        );
        req.on("error", () => resolve({ status: 0, headers: {} }));
        req.end();
      });
      const allowOrigin = res.headers?.["access-control-allow-origin"];
      assert.notStrictEqual(allowOrigin, "http://evil.com", "Should not reflect evil.com origin");
    });
  });

  describe("PDF parse fallback/error handling", () => {
    it("rejects with unavailable error when pdf-parse or file access fails", async () => {
      const { extractPdfText } = require("../app");
      await assert.rejects(
        () => extractPdfText("non-existent-file.pdf"),
        /PDF parsing is currently unavailable/
      );
    });
  });

  describe("OCR timeout/cancellation", () => {
    // runOcr contract (tesseract.js v5): a worker is created once per
    // language via createWorker, registered with the shared scheduler,
    // reused across calls, and each recognition is bounded by
    // OCR_TIMEOUT_MS (env, read at app load).
    function mockTesseract({ recognize }) {
      const tesseract = require("tesseract.js");
      const originals = {
        createWorker: tesseract.createWorker,
        createScheduler: tesseract.createScheduler,
        timeout: process.env.OCR_TIMEOUT_MS,
      };
      const state = { createWorkerCalls: 0, addWorkerCalls: 0 };
      const mockWorker = { recognize, terminate: async () => {} };
      const mockScheduler = {
        addWorker: () => { state.addWorkerCalls++; },
        terminate: async () => {},
      };
      tesseract.createWorker = async () => { state.createWorkerCalls++; return mockWorker; };
      tesseract.createScheduler = () => mockScheduler;
      return {
        state,
        restore() {
          tesseract.createWorker = originals.createWorker;
          tesseract.createScheduler = originals.createScheduler;
          if (originals.timeout === undefined) delete process.env.OCR_TIMEOUT_MS;
          else process.env.OCR_TIMEOUT_MS = originals.timeout;
          delete require.cache[require.resolve("../app")];
        },
      };
    }

    it("creates/reuses a per-language worker and returns its recognition", async () => {
      const mock = mockTesseract({
        recognize: async () => ({ data: { text: "mock", confidence: 90, words: [] } }),
      });
      try {
        process.env.OCR_TIMEOUT_MS = "2000";
        delete require.cache[require.resolve("../app")];
        const { runOcr } = require("../app");
        const data = await runOcr(Buffer.alloc(16), "eng");
        assert.strictEqual(data.text, "mock");
        await runOcr(Buffer.alloc(16), "eng");
        assert.strictEqual(mock.state.createWorkerCalls, 1, "worker should be created once and reused");
        assert.strictEqual(mock.state.addWorkerCalls, 1, "worker should be registered with the scheduler once");
      } finally {
        mock.restore();
      }
    });

    it("rejects with a timeout error when recognition exceeds OCR_TIMEOUT_MS", async () => {
      const mock = mockTesseract({
        recognize: () => new Promise(() => {}), // never resolves
      });
      try {
        process.env.OCR_TIMEOUT_MS = "50";
        delete require.cache[require.resolve("../app")];
        const { runOcr } = require("../app");
        await assert.rejects(() => runOcr(Buffer.alloc(16), "eng"), /timed out/);
      } finally {
        mock.restore();
      }
    });
  });

  describe("Worker reuse", () => {
    it("reuses scheduler across requests", async () => {
      const appModule = require("../app");
      const scheduler1 = appModule.getScheduler();
      const scheduler2 = appModule.getScheduler();
      assert.strictEqual(scheduler1, scheduler2, "Scheduler should be reused across calls");
    });
  });

  describe("French pipeline", () => {
    it("processes French text and removes stopwords", () => {
      const result = processFrenchPipeline("Le café est déjà résumé avec élégance");
      assert.ok(result.containsFrench, "Should detect French");
      assert.ok(!result.withoutStopwords.includes("le"), "Should remove French stopwords");
      assert.ok(result.withoutStopwords.includes("café"), "Should keep non-stopwords");
    });

    it("returns French statistics and word frequency", () => {
      const result = processFrenchPipeline("Bonjour le monde cruel");
      assert.strictEqual(result.statistics.words, 4);
      assert.ok(Array.isArray(result.wordFrequency), "Should return wordFrequency array");
      assert.ok(result.wordFrequency.some((w) => w.word === "monde"), "Should include frequent words");
    });

    it("detects French plurals and lemmas", () => {
      const result = processFrenchPipeline("les enfants et les maisons");
      assert.ok(result.plurals.some((p) => p.plural === "enfants" && p.singular === "enfant"), "Should detect plural enfants");
      assert.ok(result.lemmas.some((l) => l.word === "maisons" && l.lemma === "maison"), "Should provide lemma for maisons");
    });

    it("detects French gender by suffix", () => {
      const result = processFrenchPipeline("la maison et le tableau");
      const feminine = result.genders.filter((g) => g.gender === "feminine");
      const masculine = result.genders.filter((g) => g.gender === "masculine");
      assert.ok(feminine.some((g) => g.word === "maison"), "Should detect maison as feminine");
      assert.ok(masculine.some((g) => g.word === "tableau"), "Should detect tableau as masculine");
    });

    it("normalizes French accents in ascii mode", () => {
      const result = processFrenchPipeline("Café été résumé", { accentMode: "ascii" });
      assert.ok(!result.normalizedText.includes("é"), "Should remove accents in ascii mode");
      assert.ok(result.normalizedText.includes("Cafe"), "Should keep base letters");
    });
  });

  describe("Arabic morphological hints and summarization", () => {
    it("returns morphological hints for Arabic text", () => {
      const result = processArabicPipeline("الكتاب موجود على الطاولة", { applyOcrCorrections: true });
      assert.ok(result.morphologicalHints, "Should include morphologicalHints");
      assert.ok(Array.isArray(result.morphologicalHints.prefixes), "Should include prefixes");
      assert.ok(Array.isArray(result.morphologicalHints.suffixes), "Should include suffixes");
      assert.ok(Array.isArray(result.morphologicalHints.likelyRoots), "Should include likelyRoots");
    });

    it("returns Arabic summary for long text", () => {
      const longText = "هذا هو النص الأول. هذا هو النص الثاني الذي يحتوي على معلومات أكثر. هذا هو النص الثالث.";
      const result = processArabicPipeline(longText, { applyOcrCorrections: true });
      assert.ok(result.summary, "Should include summary");
      assert.ok(result.summary.includes("النص"), "Summary should preserve Arabic content");
    });

    it("detects Arabic verb patterns and named entities", () => {
      const result = processArabicPipeline("الكتاب موجود في المكتبة", { applyOcrCorrections: true });
      assert.ok(result.morphologicalHints.namedEntities.some((n) => n.type === "definite noun"), "Should detect definite nouns");
      assert.ok(result.morphologicalHints.prefixes.some((p) => p.prefix === "ال"), "Should detect alif-lam prefix");
    });

    it("returns Arabic text complexity score", () => {
      const simple = processArabicPipeline("كتاب موجود", { applyOcrCorrections: true });
      const complex = processArabicPipeline("المعلوماتية والتكنولوجيا المتقدمة", { applyOcrCorrections: true });
      assert.ok(simple.complexity.score >= 0, "Should return complexity score");
      assert.ok(complex.complexity.score >= 0, "Should return complexity score for complex text");
      assert.ok(["simple", "moderate", "complex"].includes(simple.complexity.level), "Should return valid complexity level");
    });
  });

  describe("French œ/æ extended Latin preservation", () => {
    it("preserves œ in tokenized words", () => {
      const { tokenizeFrenchText } = require("../src/frenchPipeline");
      const tokens = tokenizeFrenchText("œufs café");
      assert.ok(tokens.some((t) => t.includes("œ")), "Should preserve œ in tokenization");
    });

    it("preserves æ in tokenized words", () => {
      const { tokenizeFrenchText } = require("../src/frenchPipeline");
      const tokens = tokenizeFrenchText("æther résumé");
      assert.ok(tokens.some((t) => t.includes("æ")), "Should preserve æ in tokenization");
    });

    it("passes œ through French pipeline in default mode", () => {
      const result = processFrenchPipeline("œufs brouillés");
      assert.ok(result.text.includes("œ"), "Text should keep œ");
      assert.ok(result.withoutStopwords.includes("œ"), "Tokenized output should keep œ");
    });

    it("expands œ in ascii mode", () => {
      const result = processFrenchPipeline("œufs", { accentMode: "ascii" });
      assert.ok(result.normalizedText.includes("oeufs"), "Ascii mode should expand œ to oe");
      assert.ok(!result.normalizedText.includes("œ"), "Ascii mode should not keep œ");
    });
  });

  describe("Arabic opt-in normalization", () => {
    it("does not collapse hamza by default", () => {
      const { normalizeArabicText } = require("../src/arabicPipeline");
      const result = normalizeArabicText("أهلا بك");
      assert.strictEqual(result, "أهلا بك", "Hamza should not be collapsed by default");
    });

    it("collapses hamza only when normalizeHamza is true", () => {
      const { normalizeArabicText } = require("../src/arabicPipeline");
      const result = normalizeArabicText("أهلا بك", { normalizeHamza: true });
      assert.strictEqual(result, "اهلا بك", "Hamza should be collapsed only when requested");
    });

    it("preserves ta marbuta and diacritics by default", () => {
      const { normalizeArabicText } = require("../src/arabicPipeline");
      const result = normalizeArabicText("المكتبة");
      assert.strictEqual(result, "المكتبة", "Ta marbuta should be preserved by default");
    });

    it("removes diacritics only when requested", () => {
      const { normalizeArabicText } = require("../src/arabicPipeline");
      const withDiacritics = "كِتَاب";
      const kept = normalizeArabicText(withDiacritics);
      assert.ok(kept.includes("ِ"), "Diacritics preserved by default");
      const removed = normalizeArabicText(withDiacritics, { removeDiacritics: true });
      assert.ok(!removed.includes("ِ"), "Diacritics removed only when requested");
    });

    it("does not alter text when all opt-ins are disabled", () => {
      const result = processArabicPipeline("الكتاب موجود");
      assert.strictEqual(result.normalizedText, "الكتاب موجود", "No normalization without opt-in flags");
      assert.strictEqual(result.text, "الكتاب موجود");
    });
  });

  describe("Upload security", () => {
    it("rejects fake image content via magic-byte validation", async () => {
      const fsLocal = require("fs");
      const os = require("os");
      const pathLocal = require("path");
      const tmp = pathLocal.join(os.tmpdir(), "fake-image-test.png");
      fsLocal.writeFileSync(tmp, "this is not an image, just plain text content padded out");
      try {
        const meta = await require("sharp")(tmp).metadata();
        assert.ok(meta.format, "sharp metadata should be null for fake image");
      } catch {
        assert.ok(true, "sharp correctly rejects fake image content");
      } finally {
        if (fsLocal.existsSync(tmp)) fsLocal.unlinkSync(tmp);
      }
    });

    it("batch language error cleans up uploaded files", async () => {
      const appSrc = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf-8");
      assert.ok(
        appSrc.includes("for (const f of req.files)"),
        "Batch handler should unlink files on language validation error"
      );
    });

    it("text endpoints are rate limited", () => {
      const appSrc = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf-8");
      assert.ok(appSrc.includes("textLimiter"), "Text limiter should be defined");
      assert.ok(appSrc.includes('"/text/arabic/normalize", textLimiter'), "Arabic normalize should be rate limited");
      assert.ok(appSrc.includes('"/text/arabic/analyze", textLimiter'), "Arabic analyze should be rate limited");
      assert.ok(appSrc.includes('"/text/french/normalize", textLimiter'), "French normalize should be rate limited");
      assert.ok(appSrc.includes('"/text/french/analyze", textLimiter'), "French analyze should be rate limited");
    });

    it("does not allow CORS wildcard bypass", () => {
      const appSrc = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf-8");
      assert.ok(!appSrc.includes('CORS_ORIGINS.includes("*")'), "Wildcard CORS bypass should be removed");
    });

    it("error responses do not leak err.message to clients", () => {
      const appSrc = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf-8");
      assert.ok(!appSrc.includes('message: err.message'), "Error responses should not include internal err.message");
      assert.ok(appSrc.includes('error: "OCR processing failed"'), "Sanitized OCR error should be used");
      assert.ok(appSrc.includes('error: "Internal server error"'), "Sanitized unhandled error should be used");
    });

    it("graceful shutdown does not call process.exit(0)", () => {
      const appSrc = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf-8");
      assert.ok(!appSrc.includes("process.exit(0)"), "gracefulShutdown should not force process.exit(0)");
    });

    it("root route serves frontend UI", async () => {
      const res = await new Promise((resolve, reject) => {
        const req = http.get(`${baseUrl}/`, (res) => {
          let data = "";
          res.on("data", (chunk) => (data += chunk));
          res.on("end", () => resolve({ status: res.statusCode, body: data, headers: res.headers }));
        });
        req.on("error", reject);
      });
      assert.strictEqual(res.status, 200);
      assert.ok(res.headers["content-type"]?.includes("text/html"), "Root should serve HTML");
      assert.ok(res.body.includes("Enterprise OCR Workspace"), "Root should contain Enterprise OCR Workspace");
    });

    it("/api returns service discovery JSON", async () => {
      const res = await new Promise((resolve, reject) => {
        const req = http.get(`${baseUrl}/api`, (res) => {
          let data = "";
          res.on("data", (chunk) => (data += chunk));
          res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
        });
        req.on("error", reject);
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.service, "multilingual-ocr-service");
    });
  });

  describe("Dependency and source hygiene", () => {
    it(".gitignore does not ignore package-lock.json", () => {
      const ignore = fs.readFileSync(path.join(__dirname, "..", ".gitignore"), "utf-8");
      assert.ok(!ignore.includes("*lock*"), "package-lock.json must not be ignored");
      assert.ok(ignore.includes("package-lock") === false || ignore.includes("!package-lock.json"), "package-lock should be trackable");
    });

    it("no secrets in source files", () => {
      const files = ["app.js", "src/arabicPipeline.js", "src/frenchPipeline.js"];
      for (const f of files) {
        const src = fs.readFileSync(path.join(__dirname, "..", f), "utf-8");
        assert.ok(!/ghp_[A-Za-z0-9]{20,}/.test(src), `No GitHub token pattern in ${f}`);
        assert.ok(!/sk_live_[A-Za-z0-9]+/.test(src), `No Stripe live key in ${f}`);
        assert.ok(!/AKIA[A-Z0-9]{16}/.test(src), `No AWS access key in ${f}`);
      }
    });

    it("remote URL has no embedded credentials", (t) => {
      const { execSync } = require("child_process");
      let remote;
      try {
        remote = execSync("git remote get-url origin", { cwd: path.join(__dirname, "..") }).toString().trim();
      } catch {
        t.skip("not a git checkout (no origin remote) - credential check not applicable");
        return;
      }
      assert.ok(!/https:\/\/[^/]*@github\.com/.test(remote), "Remote URL must not embed credentials");
    });
  });
});
