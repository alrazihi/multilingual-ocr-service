/**
 * @fileoverview Review Workstation viewer utilities.
 * Builds view models for document viewer, OCR text viewer,
 * side-by-side comparison, bounding-box highlighting,
 * confidence-based highlighting, and before/after comparison.
 * @module modules/review-workstation/viewer
 */

/**
 * Build a per-page view from OCR lines with bboxes.
 * Each line/word gets a highlight classification based on confidence.
 * @param {Array<{text: string, bbox: Object, confidence: number}>} lines
 * @param {Object} options - { highThreshold, mediumThreshold }
 * @returns {Array}
 */
function buildPageView(lines, options = {}) {
  const highThreshold = options.highThreshold || 0.8;
  const mediumThreshold = options.mediumThreshold || 0.5;

  return (lines || []).map((line, lineIdx) => {
    const view = {
      id: line.id || `line_${lineIdx}`,
      text: line.text,
      bbox: line.bbox,
      items: [],
    };
    const words = line.words || (line.text ? line.text.split(/\s+/).filter(Boolean).map((w, i) => ({ text: w, confidence: 0.9 })) : []);
    words.forEach((w, i) => {
      let cls = "low";
      if ((w.confidence ?? 0) >= highThreshold) cls = "high";
      else if ((w.confidence ?? 0) >= mediumThreshold) cls = "medium";
      view.items.push({
        text: w.text,
        bbox: w.bbox || line.bbox,
        confidence: w.confidence ?? 0,
        class: cls,
      });
    });
    return view;
  });
}

/**
 * Build side-by-side view: document pages and extracted text views.
 * @param {Array<{pageNumber: number, lines: Array}>} pages
 * @param {Object} options
 * @returns {Object}
 */
function buildSideBySide(pages, options = {}) {
  return pages.map((page) => ({
    pageNumber: page.pageNumber,
    document: {
      pageNumber: page.pageNumber,
      view: buildPageView(page.lines || []),
    },
    text: {
      pageNumber: page.pageNumber,
      view: buildPageView((page.lines || []).map((l) => ({
        ...l,
        words: l.words || (l.text ? l.text.split(/\s+/).filter(Boolean).map((w) => ({ text: w, confidence: 0.9 })) : []),
      }))),
    },
  }));
}

/**
 * Build an OCR text viewer model from lines.
 * @param {Array<{text: string, bbox: Object}>} lines
 * @returns {Array<{index: number, text: string, bbox: Object}>}
 */
function buildTextViewer(lines) {
  return (lines || []).map((l, i) => ({
    index: i,
    text: l.text,
    bbox: l.bbox,
  }));
}

/**
 * Compare two texts (before/after correction) and produce difference data.
 * @param {string} original
 * @param {string} corrected
 * @returns {{identical: boolean, changedLines: Array, original, corrected}}
 */
function compareTexts(original, corrected) {
  const origLines = (original || "").split("\n");
  const corrLines = (corrected || "").split("\n");
  const changedLines = [];
  const maxLen = Math.max(origLines.length, corrLines.length);
  for (let i = 0; i < maxLen; i++) {
    const a = origLines[i] || "";
    const b = corrLines[i] || "";
    if (a !== b) changedLines.push({ lineIndex: i, original: a, corrected: b });
  }
  return {
    identical: original === corrected,
    changedLines,
    original,
    corrected: corrected || "",
  };
}

/**
 * Get highlighted items for a given confidence class.
 * @param {Object} pageView - from buildPageView
 * @param {string} className - "high" | "medium" | "low"
 */
function getHighlightedItems(pageView, className) {
  if (!pageView) return [];
  return pageView.items.filter((i) => i.class === className);
}

module.exports = {
  buildPageView,
  buildSideBySide,
  buildTextViewer,
  compareTexts,
  getHighlightedItems,
};
