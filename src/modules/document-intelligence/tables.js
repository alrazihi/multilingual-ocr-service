/**
 * @fileoverview Table detection and structure reconstruction.
 * Extracts tables from OCR lines/words using rule-based heuristics.
 * @module modules/document-intelligence/tables
 */

/**
 * Detect tables in OCR word positions.
 * Heuristic: consecutive lines with similar column count and aligned x positions.
 * @param {Array<Object>} lines - OCR lines with words, bbox, text
 * @param {number} pageNumber
 * @param {number} pageWidth
 * @param {number} pageHeight
 * @returns {ExtractedTable[]}
 */
function detectTables(lines, pageNumber = 1, pageWidth = 1000, pageHeight = 1400) {
  if (!lines || lines.length === 0) return [];

  // Group words by line and sort left-to-right
  const sortedLines = lines.map((line, idx) => ({
    ...line,
    _idx: idx,
    words: [...(line.words || [])].sort((a, b) => a.bbox.x0 - b.bbox.x0),
    wordCount: line.words ? line.words.length : line.text.split(/\s+/).filter(Boolean).length,
  }));

  // Find contiguous blocks of lines with >= 2 words and similar word counts
  const candidateBlocks = [];
  let curr = [];
  for (const line of sortedLines) {
    if (line.wordCount >= 2) {
      if (curr.length === 0 || Math.abs(line.wordCount - curr[curr.length - 1].wordCount) <= 1) {
        curr.push(line);
        continue;
      } else {
        // Different column count → finalize block
        if (curr.length >= 2) candidateBlocks.push(curr);
        curr = [line];
      }
    } else {
      if (curr.length >= 2) candidateBlocks.push(curr);
      curr = [];
    }
  }
  if (curr.length >= 2) candidateBlocks.push(curr);

  // Build tables from blocks
  const tables = [];
  for (let bi = 0; bi < candidateBlocks.length; bi++) {
    const block = candidateBlocks[bi];
    const rowCount = block.length;
    const colCount = Math.max(...block.map((l) => l.wordCount));

    // Compute column x-ranges (estimate by average word positions)
    const columns = [];
    for (let c = 0; c < colCount; c++) {
      let totalX0 = 0, totalX1 = 0, count = 0;
      for (const line of block) {
        const word = line.words[c];
        if (word) { totalX0 += word.bbox.x0; totalX1 += word.bbox.x1; count++; }
      }
      columns.push({ center: (totalX0 + totalX1) / (2 * count) });
    }

    // Build cells
    const rows = block.map((line, ri) => {
      const cells = [];
      for (let ci = 0; ci < colCount; ci++) {
        const word = line.words[ci];
        if (!word) {
          cells.push({
            row: ri, col: ci, text: "",
            bbox: { x0: 0, y0: line.bbox.y0, x1: 0, y1: line.bbox.y1, pageWidth, pageHeight },
            confidence: 0, isHeader: ri === 0, rowSpan: 1, colSpan: 1,
          });
        } else {
          cells.push({
            row: ri, col: ci, text: word.text,
            bbox: word.bbox,
            confidence: (word.confidence || 0) / 100 || 0,
            isHeader: ri === 0, rowSpan: 1, colSpan: 1,
          });
        }
      }
      return cells;
    });

    // Table bounding box (from words)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    block.forEach((line) => {
      (line.words || []).forEach((w) => {
        minX = Math.min(minX, w.bbox.x0); minY = Math.min(minY, w.bbox.y0);
        maxX = Math.max(maxX, w.bbox.x1); maxY = Math.max(maxY, w.bbox.y1);
      });
    });
    if (minX === Infinity) { minX = 0; minY = 0; maxX = pageWidth; maxY = pageHeight; }

    const evidence = {
      lineIds: block.map((l) => l.id || `line${l._idx}`),
      wordIds: block.flatMap((l) => (l.words || []).map((w, wi) => w.id || `${l.id || "line"}_w${wi}`)),
      sources: block.map((l) => `row ${l._idx}: "${l.text}"`),
    };

    tables.push({
      id: `table_p${pageNumber}_${bi}`,
      pageNumber,
      bbox: { x0: minX, y0: minY, x1: maxX, y1: maxY, pageWidth, pageHeight },
      rows,
      rowCount,
      colCount,
      confidence: 0.75,
      extractionMethod: "rule",
      evidence,
    });
  }

  return tables.filter((t) => t.rowCount >= 2 && t.colCount >= 2);
}

module.exports = { detectTables };
