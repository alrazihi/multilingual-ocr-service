const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

describe("Multilingual subsystem", () => {
  it("script detection classifies Arabic, Latin, digits", async () => {
    const m = (await import("../src/modules/multilingual/index.js")).default;
    assert.equal(m.classifyChar("ا"), "arabic");
    assert.equal(m.classifyChar("A"), "latin");
    assert.equal(m.classifyChar("1"), "digit-western");

    const ar = m.detectScript("مرحبا بالعالم");
    assert.equal(ar.primary, "arabic");
    assert.equal(ar.isMixed, false);

    const mixed = m.detectScript("Hello مرحبا world");
    assert.equal(mixed.isMixed, true);
  });

  it("language detection detects per-region", async () => {
    const m = (await import("../src/modules/multilingual/index.js")).default;
    const det = new m.MultilingualLanguageDetector();
    const r = det.detect("مرحبا بالعالم");
    assert.equal(r.language, "ara");
    assert.equal(r.direction, "rtl");

    const lat = det.detect("Hello world");
    assert.equal(lat.language, "eng");

    const regions = det.detectRegions("Hello world مرحبا");
    assert.equal(regions.regions.length, 2);
    assert.equal(regions.regions[0].language, "eng");
    assert.equal(regions.regions[1].language, "ara");
  });

  it("confidence scoring produces bounded scores", async () => {
    const m = (await import("../src/modules/multilingual/index.js")).default;
    const c = m.computeConfidence({ rawText: "Hello world 2024" }, { text: "Hello world 2024", language: "eng", confidence: 0.8 });
    assert.ok(c.overall >= 0 && c.overall <= 100);
    assert.ok(c.breakdown.charQuality <= 100);
    assert.equal(m.determineConfidenceLevel(c.overall), "high");
  });

  it("scan recovery detects poor OCR", async () => {
    const m = (await import("../src/modules/multilingual/index.js")).default;
    const a = m.assessOcrLikelihood("");
    assert.equal(a.level, "critical");
    const a2 = m.assessOcrLikelihood("a b c");
    assert.ok(["poor", "acceptable", "good"].includes(a2.level));
  });

  it("Arabic normalization policy is opt-in", async () => {
    const m = (await import("../src/modules/multilingual/index.js")).default;
    const p = new m.ArabicNormalizationPolicy({ normalizeHamza: true });
    const r = p.apply("أنا");
    assert.equal(r.changed, true);
    const pDefault = new m.ArabicNormalizationPolicy();
    const r2 = pDefault.apply("أنا");
    assert.equal(r2.changed, false);
  });

  it("French accent preservation by default", async () => {
    const m = (await import("../src/modules/multilingual/index.js")).default;
    const p = new m.FrenchNormalizationPolicy();
    const r = p.apply("Café naïf");
    assert.equal(r.normalized, "Café naïf");
  });

  it("dictionary corrector with correction disabled", async () => {
    const m = (await import("../src/modules/multilingual/index.js")).default;
    const c = new m.DictionaryAssistedCorrector({ correctToCommonWords: false });
    assert.equal(c.correct("hello 123"), "hello 123");
  });

  it("multilingual pipeline runs on mixed text", async () => {
    const m = (await import("../src/modules/multilingual/index.js")).default;
    const p = new m.MultilingualPipeline();
    const res = await p.run("Hello world مرحبا");
    assert.ok(res.rawText);
    assert.equal(res.isMixed, true);
    assert.ok(Array.isArray(res.pipelineStages));
  });
});
