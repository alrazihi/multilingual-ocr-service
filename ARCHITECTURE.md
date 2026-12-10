# Architecture Document — multilingual-ocr-service

**Status:** Post-remediation baseline  
**Date:** 2026-12-10  
**Author:** Principal Software Architect

---

## 1. Overview

multilingual-ocr-service is a Node.js (Express) OCR service supporting English, Arabic, and French multilingual text extraction from images and PDFs. It uses Tesseract.js (WASM), Sharp (image preprocessing), pdf-parse (PDF text), Multer (file uploads), and Express middleware (security, rate limiting, CORS).

This document maps modules, endpoints, processing pipelines, dependencies, and the documented baseline architecture after full remediation.

---

## 2. Module Map

| Module | Path | Purpose |
|--------|------|---------|
| **Entry point** | `app.js` | Express app, middleware, route handlers, OCR orchestration |
| **Arabic pipeline** | `src/arabicPipeline.js` | Text normalization, corrections, tokenization, morphology, summarization |
| **French pipeline** | `src/frenchPipeline.js` | Accent handling, stopword removal, lemmatization, plural/gender/lemma detection |
| **Shared** | `src/arabicPipeline.js` (cleanOcrText) | Text cleanup used by both pipelines |

### Core Functional Modules (in `app.js`)

| Function | Lines | Purpose |
|----------|-------|---------|
| `validateImageFormat()` | 57–66 | Ext + MIME check |
| `validateFileSize()` | 68–76 | Size boundary enforcement |
| `validateImageContent()` | 92–104 | Sharp metadata validation (magic bytes) |
| `validateLanguage()` | 78–83 | Language allowlist |
| `checkConfidenceThreshold()` | 85–90 | Confidence warning logic |
| `extractPdfText()` | 92–103 | pdf-parse fallback with error handling |
| `buildOcrResponse()` | 177–209 | Unified response shape for Arabic + non-Arabic OCR |
| `preprocessImage()` | 165–175 | Sharp pipeline: resize → grayscale → normalize → sharpen |
| `runOcr()` | 137–143 | Tesseract scheduler with timeout |
| `getScheduler()` | 128–135 | Singleton scheduler for worker reuse |
| `gracefulShutdown()` | 489–501 | SIGTERM/SIGINT handler, scheduler terminate |

### API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/` | GET | Serves the upload UI (HTML form). |
| `/api` | GET | Service discovery JSON (same shape as old `/`). |
| `/health` | GET | Health check: `{status, service, timestamp}`. |
| `/ocr` | POST | Single file upload → OCR. Rate limited (20/15min). |
| `/ocr/batch` | POST | Up to 10 files → OCR. Rate limited (20/15min). |
| `/text/arabic/normalize` | POST | Arabic text normalization + analysis (no OCR). |
| `/text/arabic/analyze` | POST | Arabic text analysis: word freq, morphology, summary, complexity. |
| `/text/french/normalize` | POST | French text normalization + accent handling. |
| `/text/french/analyze` | POST | French text analysis: word freq, lemmas, plurals, gender. |

---

## 3. Processing Pipelines

### 3.1 Arabic OCR Pipeline (`processArabicPipeline`)

```
Input: text + options (all opt-in defaults false)
   │
   ├─── cleanOcrText() ──┐
   │                    │   strips non-printable/Latin/Arabic outside allowed blocks
   │                    │   preserves Arabic + Latin-1 Supplement + Latin Ext-A
   │                    └──► cleanedText
   │
   ├─── arabicDetected = containsArabic(cleanedText)
   │
   ├─── if arabicDetected:
   │       normalizeArabicText(cleanedText, { normalize*: false by default })
   │       │   • normalizeHamza:false → hamza preserved (أ → unchanged)
   │   │   • normalizeTaMarbuta:false → ة → unchanged
   │   │   • normalizeAlifMaqsura:false → ى → unchanged
   │   │   • normalizeTatweel:false → ـ → unchanged
   │   │   • removeDiacritics:false → diacritics preserved
   │   └──► normalizedText (Arabic orthography preserved)
   │
   ├─── correctedText = applyOcrCorrections ? applyCommonArabicOcrCorrections(normalizedText) : normalizedText
   │       • default: false → no corrections applied
   │       • true: replaces: [رː→را], [ٰ→], [أ→ا], [إ→ا], [آ→ا]
   │
   ├─── validateArabicDots(correctedText) — dot normalization
   ├─── filterNonsenseArabicWords(dotsValidatedText) — removes nonsensical token patterns
   ├─── convertNumerals ? convertToEasternArabicNumerals() : identity
   ├─── fixArabicSpacing() — whitespace & punctuation spacing
   ├─── reconstructLamAlef() — لحق/لا reconstruction
   ├─── normalizeArabicPunctuation() — punctuation collapsing
   ├─── enforceRtlDirection() — RTL mark insertion if needed
   ├─── removeArabicStopwords(normalizedText) — optional stopword filtering
   ├─── statistics / morphologicalHints / summary / complexity
   └──► Output object with 20+ fields
```

### 3.2 French OCR Pipeline (`processFrenchPipeline`)

```
Input: text + options {accentMode}
   │
   ├─── cleanOcrText() ──┐   preserves \x20-\x7E + \u00A0-\u024F + Arabic blocks
   │                    │   (includes French accents + œ/æ via Latin Ext-A)
   │                    └──► cleanedText
   │
   ├─── normalizeFrenchAccents(cleanedText, accentMode)
   │   • default: unchanged
   • ascii: strips diacritics + expands œ→oe, æ→ae, ß→ss
   • lower: toLowerCase()
   └──► normalizedText
   │
   ├─── containsFrench(normalizedText) — checks \u00C0-\u00FF + \u0100-\u017F
   │
   ├─── removeFrenchStopwords(normalizedText) — 139 stopwords
   │
   ├─── statistics / wordFrequency / plurals / genders / lemmas
   └──► Output object with 10+ fields
```

### 3.3 Text Endpoints (no OCR)

- `/text/arabic/normalize` — runs `processArabicPipeline` on submitted text (normalization + analysis).
- `/text/arabic/analyze` — runs `processArabicPipeline` + token frequency + morphological hints + summary + complexity.
- `/text/french/normalize` — runs `processFrenchPipeline` with accent mode.
- `/text/french/analyze` — runs `processFrenchPipeline` + word frequency + lemmas + plurals + gender detection.

---

## 4. Dependency Map

| Dependency | Version | Purpose | Audit Status |
|------------|---------|---------|--------------|
| **express** | ^4.18.0 → 4.22.2 | Web framework, routing, middleware | ✅ Updated; transitive qs vuln fixed via overrides |
| **multer** | ^2.0.0 → 2.5.0 | Disk-based file uploads | ✅ Updated (high vulns fixed) |
| **tesseract.js** | ^5.0.0 → 5.1.1 | Tesseract WASM OCR engine | — (no advisories) |
| **sharp** | ^0.33.0 → 0.33.5 | Image resizing, grayscale, normalization, metadata | ⚠️ 4 libvips CVEs (breaking upgrade to 0.35.6 needed) |
| **pdf-parse** | ^1.1.1 → 1.1.4 | PDF text extraction | — (no advisories in audit) |
| **express-rate-limit** | ^7.0.0 → 7.5.1 | Rate limiting (20/15min uploads) | ✅ Updated |
| **helmet** | ^7.0.0 → 7.2.0 | Security headers (CSP, HSTS, X-Frame-Options, etc.) | ✅ Updated |
| **cors** | ^2.8.5 → 2.8.5 | CORS origin restriction | ✅ Updated (wildcard removed) |
| **morgan** | ^1.10.0 → 1.12.1 | HTTP request logging | ✅ Updated |
| **dotenv** | ^16.0.0 → 16.6.1 | Environment variable loading | ✅ Updated |
| **qs** | transitive → 6.15.5 → 6.16.x (override) | URL query string parsing (embedded in express) | ✅ Fixed via npm audit + overrides |
| **nodemon** | ^3.0.0 → 3.1.14 | Dev server auto-restart | ✅ Updated (minimatch vuln fixed) |

**Overrides** (in `package.json`):
```json
"overrides": { "qs": "6.16.x" }
```

---

## 5. Configuration Layer

| Variable | Default | Source |
|----------|---------|--------|
| `PORT` | 5000 | `process.env.PORT || 5000` |
| `MAX_FILE_SIZE` | 10485760 (10 MB) | `process.env.MAX_FILE_SIZE || 10485760` |
| `MIN_FILE_SIZE` | 1024 (1 KB) | `process.env.MIN_FILE_SIZE || 1024` |
| `CONFIDENCE_THRESHOLD` | 60 | `process.env.CONFIDENCE_THRESHOLD || 60` |
| `OCR_TIMEOUT_MS` | 120000 (2 min) | `process.env.OCR_TIMEOUT_MS || 120000` |
| `RATE_LIMIT_MAX` | 20 | `process.env.RATE_LIMIT_MAX || 20` |
| `RATE_LIMIT_WINDOW_MS` | 900000 (15 min) | `process.env.RATE_LIMIT_WINDOW_MS || 900000` |
| `CORS_ORIGINS` | `http://localhost:3000,http://localhost:5000` | `process.env.CORS_ORIGINS || [...]` |

All constants are read from environment via `dotenv`. No hardcoded values in route logic.

---

## 6. File Upload Flow

```
Client → Multer (diskStorage) → uploads/ocr-${timestamp}${ext} →
  validateImageFormat() → validateFileSize() → validateImageContent() (sharp) →
  validateLanguage() → body/query param parsing → processArabicPipeline / processFrenchPipeline →
  buildOcrResponse() → res.json()
```

Key points:
- **Generated filename**: `ocr-<timestamp><ext>` — no user-controlled path component.
- **sharp content validation**: Verifies file is a valid image format; rejects polyglots / fakes.
- **PDF handling**: pdf-parse used; validateImageContent skips PDFs.
- **Batch cleanup**: On any early error (format/size/content/lang), all uploaded files are unlinked.
- **Error sanitization**: Generic client messages; internal details logged server-side.

---

## 7. Security Architecture

| Layer | Controls |
|-------|----------|
| **Network** | CORS restricted to known origins; no wildcard; no credentials in URLs |
| **Input** | Format, size, content (magic-byte), language, MIME all validated |
| **Processing** | Timeouts (120s OCR); worker reuse; no process.exit(0) on shutdown |
| **Dependencies** | npm audit fix applied; qs overridden; sharp risk documented |
| **Error Handling** | Generic client responses; server-side logging only `err.message` |
| **Secrets** | None in code, logs, or git history; env vars via .env.example only |

---

## 8. API Response Shapes

### Single OCR (`/ocr`)

```json
{
  "text": "Extracted text …",
  "language": "eng",
  "confidence": 92.5,
  "words": 145,
  "warning": false,
  "warningMessage": null,
  "containsArabic": false,
  "direction": "ltr",
  "barcodes": null,
  "tables": null
}
```

(PDF adds `"pages": 1`; Arabic adds `normalizedText`, `correctedText`, `statistics`, `morphologicalHints`, `summary`, `complexity`.)

### Batch OCR (`/ocr/batch`)

```json
{
  "results": [{ "file": "img.png", "text": "...", "language": "eng", … }, …],
  "processed": 1
}
```

### Arabic Text Endpoints

```json
{
  "text": "أهلا بك",
  "normalizedText": "أهلا بك",     /* hamza preserved by default */
  "correctedText": "أهلا بك",     /* corrections off by default */
  "language": "ara",
  "containsArabic": true,
  "direction": "rtl",
  "statistics": { words, characters, arabicCharacters, uniqueWords, stopwordsRemoved },
  "morphologicalHints": { prefixes, suffixes, likelyRoots, verbPatterns, namedEntities },
  "summary": null,
  "complexity": { score, level, avgWordLength, longWords, diacriticCount, lamPrefixCount }
}
```

### French Text Endpoints

```json
{
  "text": "Café résumé",
  "normalizedText": "Café résumé",   /* accents preserved */
  "language": "fra",
  "containsFrench": true,
  "withoutStopwords": ["Café", "résumé"],
  "wordFrequency": [{ word: "monde", count: 1 }, …],
  "plurals": [],
  "genders": [],
  "lemmas": []
}
```

---

## 9. Migration Guide (Arabic Pipeline API Change)

The Arabic pipeline API changed from `preserveHamza/preserveTaMarbuta/removeDiacritics` (double-negative) to `normalizeHamza/normalizeTaMarbuta/removeDiacritics` (positive opt-in).

| Old API | New API | Behavior Change |
|---------|---------|-----------------|
| `preserveHamza = false` (default) → hamza collapsed | `normalizeHamza = false` (default) → hamza preserved | Destructive normalization opt-in |
| `preserveTaMarbuta` (double-negative) | `normalizeTaMarbuta = false` (default) → preserved | Same semantics, clearer intent |
| `removeDiacritics = true` (default) | `removeDiacritics = false` (default) | Diacritics kept by default |
| `preserveDiacritics` query param | `removeDiacritics = query === "true"` | Query semantics inverted; documented |
| `applyOcrCorrections` | unchanged | Still opt-in `false` |

Clients must update query/body params. Example: `normalizeHamza=true` to get previous `preserveHamza=false` behavior.

---

## 10. Diagrams

### 8.1 Request Flow (Single OCR)

```mermaid
sequenceDiagram
    participant C as Client
    participant E as Express
    participant M as Multer
    participant V as Validation (format/size/content/lang)
    participant P as ProcessArabic/FrenchPipeline
    participant R as buildOcrResponse
    participant J as JSON Response
    
    C->>E: POST /ocr (multipart/form-data)
    E->>M: diskStorage (generated filename)
    M->>E: req.file
    E->>V: validateImageFormat()
    V-->>E: error or continue
    E->>V: validateFileSize()
    V-->>E: error or continue
    E->>V: validateImageContent() [sharp]
    V-->>E: error or continue
    E->>V: validateLanguage()
    V-->>E: error or continue
    E->>P: processArabicPipeline()/processFrenchPipeline()
    P->>R: buildOcrResponse()
    R->>J: res.json()
    J-->>C: JSON response
```

### 8.2 Text Processing Pipeline (Arabic)

```mermaid
flowchart TD
    A[Input text] --> B{arabicDetected?}
    B -->|yes| C[normalizeArabicText(opt-in flags)]
    B -->|no| D[cleanedText = input]
    C --> E[applyOcrCorrections?(opt-in)]
    D --> E
    E --> F[validateArabicDots]
    F --> G[filterNonsenseArabicWords]
    G --> H[convertNumerals?]
    H --> I[fixArabicSpacing]
    I --> J[reconstructLamAlef]
    J --> K[normalizeArabicPunctuation]
    K --> L[enforceRtlDirection]
    L --> M[removeArabicStopwords]
    M --> N[statistics / morphology / summary / complexity]
    O[Output object]
```

---

## 11. Compliance & Governance

- **No secrets** in git history, source code, or logs.
- **Package-lock.json** tracked for reproducible builds.
- **Semantic versioning** — `package.json` follows semver for dependencies.
- **Security reviews** — documented in SECURITY_REVIEW.md.
- **Architecture baseline** — this document (ARCHITECTURE.md).
- **Remediation tracking** — REMEDIATION_REPORT.md.
- **Test coverage** — 47 regression tests covering all repaired issues and boundary conditions.
