/**
 * @fileoverview Configuration profiles for OCR pipeline stages.
 * @module config/profiles
 */

const DEFAULT_PROFILE = {
  tenant: "default",
  engine: "tesseract.js",
  workflow: "standard",
  preprocessing: {
    resize: { width: 2000, withoutEnlargement: true },
    grayscale: true,
    normalize: true,
    sharpen: true,
  },
  ocr: {
    timeoutMs: 120000,
    lang: "eng",
  },
  arabic: {
    normalizeHamza: false,
    normalizeTaMarbuta: false,
    normalizeAlifMaqsura: false,
    normalizeTatweel: false,
    removeDiacritics: false,
    applyOcrCorrections: false,
    convertNumerals: false,
  },
  french: {
    accentMode: "default",
  },
  confidence: {
    threshold: 60,
  },
  engineSelection: {
    byTenant: {},
    byWorkflow: {},
    byDocumentType: {},
  },
  storage: {
    driver: "filesystem",
    baseDir: require("path").join(__dirname, "..", "..", "uploads"),
  },
};

function cloneProfile(p) {
  return JSON.parse(JSON.stringify(p || DEFAULT_PROFILE));
}

function mergeProfile(base, overrides) {
  if (!overrides) return cloneProfile(base);
  const result = cloneProfile(base);
  for (const key of Object.keys(overrides)) {
    const val = overrides[key];
    if (val && typeof val === "object" && !Array.isArray(val) && result[key] && typeof result[key] === "object") {
      result[key] = mergeProfile(result[key], val);
    } else {
      result[key] = val;
    }
  }
  return result;
}

class ConfigurationProfiles {
  constructor() {
    this.profiles = new Map();
    this.profiles.set("default", cloneProfile(DEFAULT_PROFILE));
  }

  register(name, overrides) {
    const base = this.profiles.get("default") || cloneProfile(DEFAULT_PROFILE);
    this.profiles.set(name, mergeProfile(base, overrides));
  }

  get(name = "default") {
    return this.profiles.get(name) || this.profiles.get("default");
  }

  resolveEngineFor({ tenant, workflow, documentType } = {}, profileName = "default") {
    const profile = this.get(profileName);
    const sel = profile.engineSelection || {};
    if (tenant && sel.byTenant && sel.byTenant[tenant]) return sel.byTenant[tenant];
    if (workflow && sel.byWorkflow && sel.byWorkflow[workflow]) return sel.byWorkflow[workflow];
    if (documentType && sel.byDocumentType && sel.byDocumentType[documentType]) return sel.byDocumentType[documentType];
    return profile.engine || "tesseract.js";
  }
}

module.exports = { DEFAULT_PROFILE, ConfigurationProfiles, mergeProfile };
