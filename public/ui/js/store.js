/**
 * UI Store — shared in-memory state across screens.
 * No external deps, no persistence.
 */
(function (global) {
  "use strict";

  const store = {
    lastFile: null,
    lastResult: null,
    lastExtractedText: "",
    lastLanguage: null,
    lastConfidence: null,

    setLastFile(file) {
      this.lastFile = file;
    },
    getLastFile() {
      return this.lastFile;
    },

    setLastResult(result) {
      this.lastResult = result;
      if (result) {
        this.lastExtractedText = result.text || "";
        this.lastLanguage = result.language || null;
        this.lastConfidence = typeof result.confidence === "number" ? result.confidence : null;
      }
    },
    getLastResult() {
      return this.lastResult;
    },

    getLastExtractedText() {
      return this.lastExtractedText;
    },
    setLastExtractedText(text) {
      this.lastExtractedText = text;
    },

    getLastLanguage() {
      return this.lastLanguage;
    },
    getLastConfidence() {
      return this.lastConfidence;
    },

    clear() {
      this.lastFile = null;
      this.lastResult = null;
      this.lastExtractedText = "";
      this.lastLanguage = null;
      this.lastConfidence = null;
    },
  };

  global.UIStore = store;
})(typeof window !== "undefined" ? window : globalThis);