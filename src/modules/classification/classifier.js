/**
 * @fileoverview Document classification.
 * @module modules/classification
 */
class DocumentClassifier {
  constructor() {
    this.defaultType = "unknown";
  }

  classify(text, metadata = {}) {
    const lower = (text || "").toLowerCase();
    let documentType = "unknown";
    let confidence = 0.5;

    if (/\b(invoice|facture|فاتورة)\b/.test(lower)) { documentType = "invoice"; confidence = 0.9; }
    else if (/\b(ticket|reçu|إيصال)\b/.test(lower)) { documentType = "receipt"; confidence = 0.9; }
    else if (/\b(contract|contrat|عقد)\b/.test(lower)) { documentType = "contract"; confidence = 0.85; }
    else if (/\b(form|formulaire|استمارة)\b/.test(lower)) { documentType = "form"; confidence = 0.85; }
    else if (/\b(report|rapport|تقرير)\b/.test(lower)) { documentType = "report"; confidence = 0.8; }
    else if (/\b(letter|lettre|خطاب)\b/.test(lower)) { documentType = "letter"; confidence = 0.8; }

    return { documentType, confidence, language: metadata.language || null };
  }
}

module.exports = { DocumentClassifier };
