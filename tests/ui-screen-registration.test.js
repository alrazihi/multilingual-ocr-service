/**
 * UI Screen Registration Tests — verify SCREENS keys match NAV ids.
 * Run with: node --test tests/ui-screen-registration.test.js
 * These tests run in Node without a DOM; they only check module exports exist
 * and that screen registration keys correspond to navigation identifiers.
 */
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

// Load store first (screens depend on UIStore global)
require("../public/ui/js/store.js");

describe("UI Store", () => {
  it("stores and retrieves last file and result", () => {
    UIStore.setLastFile({ name: "test.png", size: 1024, type: "image/png" });
    assert.strictEqual(UIStore.getLastFile().name, "test.png");

    UIStore.setLastResult({ text: "OCR result", language: "eng", confidence: 0.95 });
    const result = UIStore.getLastResult();
    assert.strictEqual(result.text, "OCR result");
    assert.strictEqual(result.language, "eng");
    assert.strictEqual(result.confidence, 0.95);
  });

  it("tracks last extracted text", () => {
    UIStore.setLastExtractedText("extracted text");
    assert.strictEqual(UIStore.getLastExtractedText(), "extracted text");
  });

  it("clears all stored state", () => {
    UIStore.setLastFile({ name: "a.png" });
    UIStore.setLastResult({ text: "result" });
    UIStore.clear();
    assert.strictEqual(UIStore.getLastFile(), null);
    assert.strictEqual(UIStore.getLastResult(), null);
    assert.strictEqual(UIStore.getLastExtractedText(), "");
  });
});

describe("Screen Module Exports", () => {
  beforeEach(() => {
    // Reset SCREENS between tests so each gets a clean state
    global.SCREENS = {};
  });

  it("ocr-studio screen exports render function and registers SCREENS['ocr-studio']", () => {
    require("../public/ui/js/screens/ocr-studio.js");
    assert.strictEqual(typeof global.SCREENS["ocr-studio"], "object");
    assert.strictEqual(typeof global.SCREENS["ocr-studio"].render, "function");
    assert.strictEqual(typeof global.SCREENS["ocr-studio"].state, "object");
  });

  it("documents screen exports render function and registers SCREENS.documents", () => {
    require("../public/ui/js/screens/documents.js");
    assert.strictEqual(typeof global.SCREENS.documents, "object");
    assert.strictEqual(typeof global.SCREENS.documents.render, "function");
  });

  it("verification screen exports render function and registers SCREENS.verification", () => {
    require("../public/ui/js/screens/verification.js");
    assert.strictEqual(typeof global.SCREENS.verification, "object");
    assert.strictEqual(typeof global.SCREENS.verification.render, "function");
  });

  it("inbox screen exports render function and registers SCREENS.inbox", () => {
    require("../public/ui/js/screens/inbox.js");
    assert.strictEqual(typeof global.SCREENS.inbox, "object");
    assert.strictEqual(typeof global.SCREENS.inbox.render, "function");
    assert.ok(global.SCREENS.inbox.state);
  });

  // Every NAV id in app.js must resolve to a real screen (no unavailable fallback).
  const navScreens = [
    ["classification", "../public/ui/js/screens/classification.js"],
    ["languages-engines", "../public/ui/js/screens/languages-engines.js"],
    ["analytics", "../public/ui/js/screens/analytics.js"],
    ["users-permissions", "../public/ui/js/screens/users-permissions.js"],
    ["administration", "../public/ui/js/screens/administration.js"],
    ["overview", "../public/ui/js/screens/overview.js"],
    ["pipelines", "../public/ui/js/screens/pipelines.js"],
    ["integrations", "../public/ui/js/screens/integrations.js"],
  ];
  for (const [id, file] of navScreens) {
    it(`${id} screen registers SCREENS['${id}'] with load or render`, () => {
      require(file);
      assert.strictEqual(typeof global.SCREENS[id], "object", `SCREENS['${id}'] missing`);
      assert.ok(
        typeof global.SCREENS[id].load === "function" ||
          typeof global.SCREENS[id].render === "function",
        `SCREENS['${id}'] has neither load nor render`
      );
    });
  }
});