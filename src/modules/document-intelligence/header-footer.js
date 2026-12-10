/**
 * @fileoverview Header, footer, and section recognition.
 * Detects repeated lines across pages (header/footer) and all-caps section headers.
 * @module modules/document-intelligence/header-footer
 */

/**
 * Detect header/footer based on vertical position and repetition across pages.
 * @param {Object} pages - { pageNumber: Array<{text,bbox,id}> } OCR lines per page
 * @returns {{headers: Array, footers: Array}}
 */
function detectHeadersFooters(pages = {}) {
  const headers = [];
  const footers = [];
  const pageNums = Object.keys(pages).sort((a, b) => Number(a) - Number(b));

  // Find text that appears on multiple pages at similar vertical positions
  const lineMap = new Map(); // normalized text -> {pages, y0s}
  pageNums.forEach((pn) => {
    const lines = pages[pn];
    lines.forEach((line) => {
      if (!line || !line.text) return;
      const norm = line.text.trim();
      if (!norm) return;
      if (!lineMap.has(norm)) lineMap.set(norm, { pages: [], y0s: [] });
      lineMap.get(norm).pages.push(Number(pn));
      lineMap.get(norm).y0s.push(line.bbox ? line.bbox.y0 : 0);
    });
  });

  pageNums.forEach((pn) => {
    const lines = pages[pn];
    const pageWidth = lines[0]?.bbox?.pageWidth || 1000;
    const pageHeight = lines[0]?.bbox?.pageHeight || 1400;
    lines.forEach((line) => {
      if (!line || !line.text || !line.bbox) return;
      const norm = line.text.trim();
      const info = lineMap.get(norm);
      if (info && info.pages.length > 1) {
        const bbox = line.bbox;
        const isTop = bbox.y0 < pageHeight * 0.1;
        const isBottom = bbox.y1 > pageHeight * 0.9;
        if (isTop) {
          headers.push({
            id: `header_${pn}_${lines.indexOf(line)}`,
            type: "header",
            pageNumber: Number(pn),
            bbox,
            text: norm,
            repeatsAcrossPages: true,
            confidence: 0.8,
            evidence: {
              lineIds: [lines.indexOf(line)],
              wordIds: [],
              sources: [`line ${lines.indexOf(line) + 1}: "${norm}" (repeats on pages ${info.pages.join(",")})`],
            },
          });
        } else if (isBottom) {
          footers.push({
            id: `footer_${pn}_${lines.indexOf(line)}`,
            type: "footer",
            pageNumber: Number(pn),
            bbox,
            text: norm,
            repeatsAcrossPages: true,
            confidence: 0.8,
            evidence: {
              lineIds: [lines.indexOf(line)],
              wordIds: [],
              sources: [`line ${lines.indexOf(line) + 1}: "${norm}" (repeats on pages ${info.pages.join(",")})`],
            },
          });
        }
      }
    });
  });

  return { headers, footers };
}

/**
 * Detect sections: all-caps lines or lines ending with colon that act as headers.
 * @param {Array<{text: string, bbox: Object}>} lines
 * @param {number} pageNumber
 * @returns {Array<{id, type:"section", pageNumber, bbox, text, confidence, evidence}>}
 */
function detectSections(lines, pageNumber = 1) {
  const sections = [];
  lines.forEach((line, idx) => {
    if (!line || !line.text) return;
    const t = line.text.trim();
    // All caps short line (likely section header)
    if (t.length >= 3 && t.length <= 80 && /^[A-Z\u0600-\u06FF][A-Z\u0600-\u06FF\s\-]+$/.test(t)) {
      sections.push({
        id: `section_${pageNumber}_${idx}`,
        type: "section",
        pageNumber,
        bbox: line.bbox || { x0: 0, y0: 0, x1: 0, y1: 0 },
        text: t,
        confidence: 0.75,
        evidence: {
          lineIds: [idx],
          wordIds: [],
          sources: [`line ${idx + 1}: "${t}"`],
        },
      });
    }
  });
  return sections;
}

module.exports = { detectHeadersFooters, detectSections };
