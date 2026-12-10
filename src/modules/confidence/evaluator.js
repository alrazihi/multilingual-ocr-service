/**
 * @fileoverview Confidence evaluation and threshold checking.
 * @module modules/confidence
 */
class ConfidenceEvaluator {
  constructor(opts = {}) {
    this.threshold = opts.threshold || 60;
  }

  evaluate(score) {
    const s = typeof score === "number" ? score : 0;
    return {
      score: s,
      level: s >= 80 ? "high" : s >= 60 ? "moderate" : s >= 40 ? "low" : "very_low",
      warning: s < this.threshold,
      message: s < this.threshold ? `Low confidence: ${s}% (threshold: ${this.threshold}%)` : null,
      threshold: this.threshold,
    };
  }
}

module.exports = { ConfidenceEvaluator };
