#!/usr/bin/env node
/**
 * @fileoverview Multilingual golden corpus benchmark harness.
 * Computes CER/WER for Arabic, French, and English against reference texts.
 * Usage: node benchmarks/multilingual-golden/benchmark.js [--lang arabic|french|english]
 * @module benchmarks/multilingual-golden/benchmark
 */
const fs = require("fs");
const path = require("path");

const baseDir = path.join(__dirname);

/**
 * Character Error Rate: Levenshtein distance / reference length.
 */
function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[m][n];
}

function cer(reference, hypothesis) {
  if (!reference.length) return hypothesis.length ? 1 : 0;
  return levenshtein(reference, hypothesis) / reference.length;
}

function wer(reference, hypothesis) {
  const refWords = reference.trim().split(/\s+/).filter(Boolean);
  const hypWords = hypothesis.trim().split(/\s+/).filter(Boolean);
  if (refWords.length === 0) return hypWords.length ? 1 : 0;
  return levenshtein(refWords.join(" "), hypWords.join(" ")) / refWords.length;
}

/**
 * Evaluate a set of predictions against golden corpus.
 * @param {string} lang
 * @param {Object} predictions - { sampleId: predictedText } (optional — if absent, reports corpus stats)
 */
function evaluate(lang, predictions = {}) {
  const refPath = path.join(baseDir, lang, "reference.json");
  const data = JSON.parse(fs.readFileSync(refPath, "utf8"));
  const results = [];

  for (const sample of data.samples) {
    const prediction = predictions[sample.id];
    if (prediction === undefined) {
      results.push({
        id: sample.id,
        difficulty: sample.difficulty,
        cer: null,
        wer: null,
        note: "No prediction supplied",
      });
    } else {
      results.push({
        id: sample.id,
        difficulty: sample.difficulty,
        cer: cer(sample.referenceText, prediction),
        wer: wer(sample.referenceText, prediction),
        referenceLength: sample.referenceText.length,
        hypothesisLength: prediction.length,
      });
    }
  }

  const scored = results.filter(r => r.cer !== null);
  const avgCER = scored.length ? scored.reduce((s, r) => s + r.cer, 0) / scored.length : null;
  const avgWER = scored.length ? scored.reduce((s, r) => s + r.wer, 0) / scored.length : null;

  return {
    language: lang,
    samples: results,
    aggregate: {
      totalSamples: data.samples.length,
      scoredSamples: scored.length,
      avgCER,
      avgWER,
    },
  };
}

// CLI
if (require.main === module) {
  const args = process.argv.slice(2);
  const langIdx = args.indexOf("--lang");
  const langs = langIdx >= 0 ? [args[langIdx + 1]] : ["arabic", "french", "english"];

  for (const lang of langs) {
    const result = evaluate(lang);
    console.log(`\n=== ${lang.toUpperCase()} ===`);
    console.log(`Samples: ${result.aggregate.totalSamples}, Scored: ${result.aggregate.scoredSamples}`);
    for (const s of result.samples) {
      console.log(`  ${s.id} (${s.difficulty}): CER=${s.cer ?? "n/a"} WER=${s.wer ?? "n/a"} ${s.note || ""}`);
    }
    if (result.aggregate.avgCER !== null) {
      console.log(`  Aggregate CER: ${result.aggregate.avgCER.toFixed(4)}, WER: ${result.aggregate.avgWER.toFixed(4)}`);
    } else {
      console.log("  No predictions supplied — corpus loaded successfully.");
    }
  }
}

module.exports = { evaluate, cer, wer, levenshtein };
