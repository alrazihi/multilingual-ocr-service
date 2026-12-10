/**
 * @fileoverview Form field recognition and checkbox/selection detection.
 * Detects "Label: _______" patterns and checkbox markers.
 * @module modules/document-intelligence/form-fields
 */

const CHECKBOX_PATTERNS = [
  { pattern: /\[(x|X|✓|✔)\]/, checked: true },
  { pattern: /\[\s*\/\s*\]/, checked: false },
  { pattern: /(?:✓|✔)/, checked: true },
  { pattern: /(?:☐|□)/, checked: false },
];

const CHECKBOX_RE = /[xX✓✔]|\[\s*\/\s*\]|☐|□/;

/**
 * Detect checkbox and selection markers in text.
 * @param {Array<{text: string}>} lines
 * @returns {{checkboxes: Array, matched: Array<{lineIdx: number, kind: boolean}>}}
 */
function detectCheckboxes(lines) {
  const checkboxes = [];
  const matched = [];
  lines.forEach((line, idx) => {
    if (!line || !line.text) return;
    for (const p of CHECKBOX_PATTERNS) {
      if (p.pattern.test(line.text)) {
        matched.push({ lineIdx: idx, kind: p.checked });
        break;
      }
    }
  });
  // For each matched line, try to associate with a preceding label
  const labelMap = new Map();
  lines.forEach((line, idx) => {
    if (!line || !line.text) return;
    const m = line.text.match(/^(.*?)\s*[\(\[][xX✓✔\/]{1,4}[\]\)]?\s*$/);
    if (m) labelMap.set(idx, m[1]);
  });

  for (const m of matched) {
    const label = labelMap.get(m.lineIdx) || "";
    checkboxes.push({
      id: `checkbox_${m.lineIdx}`,
      pageNumber: 1,
      bbox: { x0: 0, y0: 0, x1: 0, y1: 0, pageWidth: 1000, pageHeight: 1400 },
      checked: m.kind,
      label,
      confidence: 0.9,
      evidence: {
        lineIds: [m.lineIdx],
        wordIds: [],
        sources: [`line ${m.lineIdx + 1}: "${lines[m.lineIdx].text}"`],
      },
      extractionMethod: "rule",
    });
  }
  return { checkboxes, matched };
}

/**
 * Detect form fields: "Label: _______" or "Label [required]" or "Label ___"
 * @param {Array<{text: string}>} lines
 * @returns {Array<{label: string, fieldType: string, required: boolean, lineIdx: number}>}
 */
function detectFormFields(lines) {
  const fields = [];
  lines.forEach((line, idx) => {
    if (!line || !line.text) return;
    const m = line.text.match(/^([A-Z][\w .\-()\/:]*?)\s*[:：]\s*[_\-\s·]*$/);
    if (m) {
      const label = m[1].trim();
      if (label && !fields.some((f) => f.label === label)) {
        const lowerLabel = label.toLowerCase();
        let fieldType = "text";
        if (/date|birth|day|year/i.test(label)) fieldType = "date";
        else if (/amount|total|balance|price|qty|quantity|number|num|age/i.test(label)) fieldType = "number";
        if (/check|yes|no|confirm|approved/i.test(label)) fieldType = "select";
        fields.push({ label, fieldType, required: /required|obligatoire/i.test(line.text), lineIdx: idx });
      }
    }
  });
  return fields;
}

module.exports = { detectCheckboxes, detectFormFields };
