/**
 * @fileoverview Signature, stamp, logo, seal region detection.
 * Uses layout heuristics and visual characteristics.
 * @module modules/document-intelligence/regions
 */

const SIGNATURE_KEYWORDS = ["signature", "sign here", "sign:", "signed", "توقيع", "وقّع", "التوقيع"];
const STAMP_KEYWORDS = ["stamp", "seal", "official seal", "chop", "ختم", "الختم"];
const LOGO_KEYWORDS = ["logo", "الشعار"];

/**
 * Detect regions using layout and keyword heuristics.
 * @param {Array<{text: string, bbox: Object}>} lines
 * @param {number} pageNumber
 * @param {number} pageWidth
 * @param {number} pageHeight
 * @returns {RegionResult[]}
 */
function detectRegions(lines, pageNumber = 1, pageWidth = 1000, pageHeight = 1400) {
  const regions = [];
  const used = new Set();

  // 1. Keyword-based detection
  lines.forEach((line, idx) => {
    if (!line || !line.text) return;
    const lower = line.text.toLowerCase();
    let type = null;
    if (SIGNATURE_KEYWORDS.some((k) => lower.includes(k))) type = "signature";
    else if (STAMP_KEYWORDS.some((k) => lower.includes(k))) type = "stamp";
    else if (LOGO_KEYWORDS.some((k) => lower.includes(k))) type = "logo";

    if (type) {
      const bbox = line.bbox || { x0: 0, y0: 0, x1: pageWidth, y1: 50, pageWidth, pageHeight };
      regions.push({
        id: `region_${type}_${pageNumber}_${idx}`,
        type,
        pageNumber,
        bbox,
        confidence: 0.85,
        extractionMethod: "rule",
        evidence: {
          lineIds: [idx],
          wordIds: [],
          sources: [`line ${idx + 1}: "${line.text}"`],
        },
      });
      used.add(idx);
    }
  });

  // 2. Heuristic: bottom-center area often has signature (last 15% of page height)
  const bottomThreshold = pageHeight * 0.85;
  const signatureCandidates = lines
    .filter((l, i) => !used.has(i) && l.bbox && l.bbox.y0 > bottomThreshold && l.bbox.x0 > pageWidth * 0.3 && l.bbox.x1 < pageWidth * 0.9)
    .slice(-1);

  signatureCandidates.forEach((line, i) => {
    const bbox = line.bbox;
    regions.push({
      id: `region_signature_heuristic_${pageNumber}_${i}`,
      type: "signature",
      pageNumber,
      bbox,
      confidence: 0.6,
      extractionMethod: "heuristic",
      evidence: {
        lineIds: [lines.indexOf(line)],
        wordIds: [],
        sources: [`line ${lines.indexOf(line) + 1}: bottom-center area`],
      },
    });
  });

  // 3. Stamp heuristic: small rectangular area with high text density but not part of body
  // (simplified: look for "STAMP" or "SEAL" in all caps in upper right)
  const stampCandidates = lines.filter((l, i) => !used.has(i) && /^(STAMP|SEAL|ختم|الختم)$/i.test(l.text.trim()));
  stampCandidates.forEach((line, i) => {
    const bbox = line.bbox || { x0: pageWidth * 0.6, y0: 0, x1: pageWidth, y1: pageHeight * 0.2, pageWidth, pageHeight };
    regions.push({
      id: `region_stamp_${pageNumber}_${i}`,
      type: "stamp",
      pageNumber,
      bbox,
      confidence: 0.8,
      extractionMethod: "rule",
      evidence: {
        lineIds: [lines.indexOf(line)],
        wordIds: [],
        sources: [`line ${lines.indexOf(line) + 1}: "${line.text}"`],
      },
    });
  });

  return regions;
}

module.exports = { detectRegions };
