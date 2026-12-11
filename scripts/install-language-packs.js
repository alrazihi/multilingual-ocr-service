#!/usr/bin/env node
/**
 * @fileoverview Offline Language Pack Installer
 * Downloads traineddata files for Tesseract OCR engines.
 * Usage: node scripts/install-language-packs.js [--lang eng,ara,fra] [--out ./packs/languages] [--verify]
 */
const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");

const TESSDATA_URL = "https://github.com/tesseract-ocr/tessdata_best/raw/main/";
const SUPPORTED_LANGS = {
  eng: "eng.traineddata",
  ara: "ara.traineddata",
  fra: "fra.traineddata",
  spa: "spa.traineddata",
  deu: "deu.traineddata",
  ita: "ita.traineddata",
  por: "por.traineddata",
  rus: "rus.traineddata",
  chi_sim: "chi_sim.traineddata",
  chi_tra: "chi_tra.traineddata",
  jpn: "jpn.traineddata",
  kor: "kor.traineddata",
  hin: "hin.traineddata",
  nld: "nld.traineddata",
  pol: "pol.traineddata",
  tur: "tur.traineddata",
  vie: "vie.traineddata",
  tha: "tha.traineddata"
};

const KNOWN_SHA256 = {
  // SHA256 hashes for integrity verification (example placeholders — update when files downloaded)
  // These will be populated on first successful download
};

function parseArgs() {
  const args = process.argv.slice(2);
  return {
    langs: args.find(a => a.startsWith("--lang"))?.split("=")[1]?.split(",") || Object.keys(SUPPORTED_LANGS),
    outDir: path.resolve(args.find(a => a.startsWith("--out"))?.split("=")[1] || "./packs/languages"),
    verify: args.includes("--verify"),
    list: args.includes("--list"),
    dryRun: args.includes("--dry-run")
  };
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    https.get(url, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        return;
      }
      res.pipe(file);
      file.on("finish", () => file.close(resolve));
      file.on("error", (err) => {
        fs.unlink(dest, () => {});
        reject(err);
      });
    }).on("error", reject);
  });
}

function computeSHA256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (d) => hash.update(d));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

async function installLanguagePacks(opts) {
  ensureDir(opts.outDir);

  if (opts.list) {
    console.log("Available language packs:");
    for (const [code, file] of Object.entries(SUPPORTED_LANGS)) {
      console.log(`  ${code}: ${file}`);
    }
    return;
  }

  const results = { success: [], failed: [], skipped: [] };

  for (const lang of opts.langs) {
    const file = SUPPORTED_LANGS[lang];
    if (!file) {
      console.error(`Unknown language: ${lang}`);
      results.failed.push({ lang, reason: "unknown" });
      continue;
    }

    const dest = path.join(opts.outDir, file);
    const url = TESSDATA_URL + file;

    if (fs.existsSync(dest) && !opts.dryRun) {
      if (opts.verify) {
        const sha = await computeSHA256(dest);
        console.log(`  ${file}: exists (SHA256: ${sha})`);
      } else {
        console.log(`  ${file}: already exists (skipped)`);
        results.skipped.push(file);
        continue;
      }
    }

    if (opts.dryRun) {
      console.log(`[dry-run] Would download ${file} from ${url}`);
      results.success.push(file);
      continue;
    }

    try {
      console.log(`Downloading ${file}...`);
      await downloadFile(url, dest);
      const sha = await computeSHA256(dest);
      console.log(`  OK: ${file} (SHA256: ${sha})`);
      KNOWN_SHA256[file] = sha;
      results.success.push({ file, sha256: sha });
    } catch (err) {
      console.error(`  FAILED: ${file} - ${err.message}`);
      results.failed.push({ lang, reason: err.message });
    }
  }

  // Save manifest
  const manifest = {
    installedAt: new Date().toISOString(),
    packs: results.success.map(r => typeof r === "string" ? r : r.file),
    checksums: {}
  };
  results.success.filter(r => typeof r === "object").forEach(r => {
    manifest.checksums[r.file] = r.sha256;
  });

  const manifestPath = path.join(opts.outDir, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(`\nManifest written: ${manifestPath}`);

  console.log(`\nSummary: ${results.success.length} installed, ${results.skipped.length} skipped, ${results.failed.length} failed`);
  if (results.failed.length > 0) process.exitCode = 1;
}

if (require.main === module) {
  installLanguagePacks(parseArgs());
}

module.exports = { installLanguagePacks, SUPPORTED_LANGS, TESSDATA_URL };
