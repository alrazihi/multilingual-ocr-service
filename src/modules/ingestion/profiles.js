/**
 * @fileoverview Configurable ingestion profiles.
 * Defines ingestion configuration presets per workflow/document-type,
 * similar to Laserfiche Quick Fields and IBM Datacap processing profiles.
 *
 * @module modules/ingestion/profiles
 */

const fs = require("fs");
const path = require("path");

const PROFILES_DIR = path.join(__dirname, "..", "..", "..", "config", "ingestion-profiles");
const DEFAULT_PROFILE_PATH = path.join(PROFILES_DIR, "default.json");

/**
 * Default ingestion profile — general-purpose, safe defaults.
 */
const DEFAULT_PROFILE = {
  id: "default",
  name: "Default Ingestion Profile",
  description: "General-purpose ingestion with conservative validation and processing",
  enabled: true,

  // Size constraints
  maxFileSize: 200 * 1024 * 1024, // 200MB
  minFileSize: 1024, // 1 byte
  maxPages: 500,
  maxImageDimension: 10000, // pixels

  // Format allowances
  allowPdf: true,
  allowTiff: true,
  allowImage: true,
  allowDocx: true,
  allowZip: true,

  // Processing flags
  detectOrientation: true,
  assessImageQuality: true,
  detectBlankPages: true,
  verifyIntegrity: true,
  fingerprintForDuplicates: true,
  blockPasswordedPdfs: false, // false = warn only; true = quarantine

  // Quality thresholds
  minImageQuality: 30, // 0-100 scale (sharp metadata)
  minSharpness: 20,    // Laplacian variance threshold
  maxBlankPageRatio: 0.95, // >95% blank → flag

  // Language / metadata
  defaultLanguage: "eng",
  extractMetadata: true,

  // Quarantine handling
  quarantineOnCorruption: true,
  quarantineOnPasswordedPdf: false, // false = warn; true = quarantine,

  // Deprecated / legacy
  legacyMode: false,
};

/**
 * Load a profile by ID.
 *
 * @param {string} profileId
 * @returns {Promise<Object>}
 */
async function loadProfile(profileId) {
  // Try file-based profiles first
  if (fs.existsSync(DEFAULT_PROFILE_PATH)) {
    const profiles = JSON.parse(fs.readFileSync(DEFAULT_PROFILE_PATH, "utf-8"));
    if (profiles[profileId]) {
      return { ...DEFAULT_PROFILE, ...profiles[profileId] };
    }
  }

  // Fall back to in-memory default
  if (profileId === "default" || !profileId) {
    return { ...DEFAULT_PROFILE };
  }

  // Try to load from configurable profiles directory
  const profilePath = path.join(PROFILES_DIR, `${profileId}.json`);
  if (fs.existsSync(profilePath)) {
    const profileData = JSON.parse(fs.readFileSync(profilePath, "utf-8"));
    return { ...DEFAULT_PROFILE, ...profileData };
  }

  // Return minimal default
  return { id: profileId || "default", ...DEFAULT_PROFILE };
}

/**
 * List all available profile IDs.
 *
 * @returns {Promise<Array<string>>}
 */
async function listProfiles() {
  try {
    if (!fs.existsSync(PROFILES_DIR)) {
      return ["default"];
    }
    const files = fs.readdirSync(PROFILES_DIR).filter((f) => f.endsWith(".json"));
    const ids = files.map((f) => path.basename(f, ".json"));
    if (!ids.includes("default")) ids.push("default");
    return ids;
  } catch {
    return ["default"];
  }
}

/**
 * Create a new profile from a base with overrides.
 *
 * @param {string} baseId - Base profile ID
 * @param {Object} overrides - Override properties
 * @param {string} newId - New profile ID
 * @returns {Promise<Object>}
 */
async function createProfile(baseId, overrides, newId) {
  const base = await loadProfile(baseId);
  const profile = { ...base, ...overrides, id: newId };

  // Persist if profiles directory is writable
  try {
    if (!fs.existsSync(PROFILES_DIR)) {
      fs.mkdirSync(PROFILES_DIR, { recursive: true });
    }
    const profilePath = path.join(PROFILES_DIR, `${newId}.json`);
    // Remove id from persisted data before saving
    const { id: savedId, ...data } = profile;
    fs.writeFileSync(profilePath, JSON.stringify(data, null, 2));
    console.log(`[Profiles] Created profile "${newId}" at ${profilePath}`);
  } catch (e) {
    console.warn("[Profiles] Failed to persist profile:", e.message);
  }

  return profile;
}

/**
 * Profile presets for common workflows.
 *
 * @param {string} type - "ocr", "archival", "quick", etc.
 * @returns {Promise<Object>}
 */
async function preset(type) {
  const profiles = {
    ocr: {
      id: "ocr",
      name: "OCR Processing Profile",
      description: "Optimized for OCR ingestion: image quality assessment, orientation detection, blank-page detection",
      maxFileSize: 100 * 1024 * 1024,
      detectOrientation: true,
      assessImageQuality: true,
      detectBlankPages: true,
      minImageQuality: 40,
      fingerprintForDuplicates: true,
    },
    archival: {
      id: "archival",
      name: "Archival Preservation Profile",
      description: "Conservative, high-fidelity preservation: no quality reduction, full metadata preservation",
      maxFileSize: 500 * 1024 * 1024,
      minImageQuality: 80,
      detectOrientation: false,
      assessImageQuality: false,
      detectBlankPages: false,
      fingerprintForDuplicates: false,
    },
    quick: {
      id: "quick",
      name: "Quick Scan Profile",
      description: "Fast ingestion with minimal processing: suitable for high-volume scanning",
      maxFileSize: 50 * 1024 * 1024,
      detectOrientation: true,
      assessImageQuality: false,
      detectBlankPages: false,
      fingerprintForDuplicates: false,
      blockPasswordedPdfs: false,
    },
  };

  if (profiles[type]) {
    const base = await loadProfile(type);
    const { id: _, ...baseWithoutId } = base;
    return { ...baseWithoutId, ...profiles[type] };
  }
  return await loadProfile(type || "default");
}

module.exports = {
  DEFAULT_PROFILE,
  loadProfile,
  listProfiles,
  createProfile,
  preset,
};
