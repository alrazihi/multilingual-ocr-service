# OCR pipeline (default entry point)

How a document becomes extracted text in `app.js` today. Verified
against `app.js` during the repository organisation (Dec 2026).

```mermaid
flowchart TD
    A[POST /ocr or /ocr/batch<br/>multer upload] --> B{Extension + MIME<br/>allowlist}
    B -->|reject| E1[400 error]
    B --> C{File size<br/>MIN/MAX_FILE_SIZE}
    C -->|reject| E1
    C --> D{Sharp metadata<br/>valid image? PDFs skip}
    D -->|reject| E1
    D --> F{Language valid?<br/>eng ara fra + combos}
    F -->|reject| E1
    F --> G[preprocessImage<br/>Sharp: resize 2000, grayscale,<br/>normalize, sharpen]
    G --> H[runOcr via shared<br/>Tesseract.js scheduler<br/>timeout OCR_TIMEOUT_MS]
    H --> I[buildOcrResponse<br/>confidence, words, direction,<br/>Arabic pipeline options]
    I --> J[JSON response]
    A -. PDF .-> K[extractPdfText<br/>pdf-parse]
    K -.-> J
```

## Steps

1. **Upload.** `multer` disk storage into `uploads/`
   (`ocr-<timestamp><ext>`), `upload.single("file")` for `/ocr`,
   `upload.array("files", 10)` for `/ocr/batch`. Rate-limited by
   `uploadLimiter` (`RATE_LIMIT_MAX` per `RATE_LIMIT_WINDOW_MS`).
2. **Validation.** Extension allowlist
   (`.png .jpg .jpeg .tiff .bmp .pdf`), MIME allowlist
   (images + `application/pdf`), size bounds
   (`MIN_FILE_SIZE`/`MAX_FILE_SIZE`), Sharp metadata check for images,
   language allowlist (`eng`, `ara`, `fra`, `eng+ara`, `eng+fra`,
   `ara+fra`, `eng+ara+fra`).
3. **Preprocessing.** Sharp: resize to width 2000 (no enlargement),
   grayscale, normalize, sharpen → buffer.
4. **OCR.** A single shared Tesseract.js scheduler (`createScheduler`)
   is intended to be reused across requests; each job runs with
   `timeout: OCR_TIMEOUT_MS` (default 120000 ms).
   **Known defect (verified by live smoke test during the repository
   organisation, present on unmodified `main`): `getScheduler()` never
   calls `scheduler.addWorker(...)`, so the scheduler has no workers
   and every image OCR request fails with HTTP 500
   (`You need to have at least one worker before adding jobs`) for
   `eng`, `ara` and `fra` alike.** No existing test performs a real
   `POST /ocr` image request, which is why the suite passes despite
   this. Fixing worker registration/lifecycle is behavioural work for
   a follow-up change with a real-image regression test — deliberately
   not changed in the organisation branch. See also the PDF defect
   below.
5. **Response shaping.** `buildOcrResponse` returns raw OCR `text`
   (no destructive character stripping — French accents are preserved),
   `language`, `confidence`, word count, a low-confidence warning below
   `CONFIDENCE_THRESHOLD`, Arabic detection/direction, and the Arabic
   pipeline result. Arabic transformations are **opt-in** (all default
   `false`): hamza/ta-marbuta/alif-maqsura normalisation, tatweel
   removal, diacritic removal, numeral conversion, OCR corrections.

## Text endpoints

`POST /text/arabic/normalize`, `/text/arabic/analyze`,
`/text/french/normalize`, `/text/french/analyze` accept `text/plain`
and run only the corresponding text pipeline
(`src/arabicPipeline.js` / `src/frenchPipeline.js`). They perform no
OCR. Rate-limited by `textLimiter` (3× the upload limit).

## PDF path — known defect (documented, not fixed here)

`extractPdfText(filePath)` in `app.js` calls
`pdfParse(dataBuffer)` and reads `.text` synchronously. `pdf-parse`
v1 returns a **Promise**, so `.text` is `undefined` and the function
returns `""` — PDF uploads to `/ocr` and `/ocr/batch` therefore yield
empty extracted text through this path, and the floating promise can
surface as an unhandled rejection for some PDFs. Verified empirically
during the repository organisation. The modular ingestion handler
(`src/modules/ingestion/handlers/pdf-handler.js`) is a separate code
path exercised by `tests/enterprise.test.js`.

This is a behaviour change to fix (async extraction + error handling);
it was deliberately **not** changed in the organisation branch, which
is restricted to non-behavioural organisation. Recommended follow-up:
make `extractPdfText` async, `await` it in both handlers, add a
regression test uploading a known-text PDF to `POST /ocr`, and revisit
the `pdf-parse@1.1.1` dependency (unmaintained; see
`docs/historical/useful-git-notes.txt` neighbours in the index and the
final organisation report).

## Modular pipeline

`app.modular.js` wires the stage libraries (`src/modules/ingestion`,
`validation`, `preprocessing`, `engines`, `pipeline`, `postprocessing`,
`serialization`, `storage`) behind `POST /api/v1/ocr`. It is not the
default entry point and is not exercised by the default Docker image
flow; see `application-structure.md`.
