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
4. **OCR.** One Tesseract.js worker per requested language string is
   created lazily (`ensureWorker`), cached, and registered with a
   shared scheduler (`createScheduler`, retained for lifecycle/
   termination). Jobs are dispatched to the per-language worker
   directly — the installed tesseract.js v5 scheduler dequeues any
   idle worker regardless of language, so scheduler dispatch would
   silently OCR Arabic requests with an English worker — serialized
   per worker, with an `OCR_TIMEOUT_MS` race (default 120000 ms; a
   timeout rejects with a `timeout` error → HTTP 408). Worker creation
   uses `createWorker(lang)` (e.g. `"eng"`, `"ara"`, `"eng+ara"`);
   language data is fetched/cached by tesseract.js on first use.
   Regression tests: `tests/ocr-pipeline.test.js` (real image OCR for
   eng/ara/fra + PDF text, over real HTTP).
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

## PDF path

`extractPdfText(filePath)` in `app.js` is `async` and `await`s
`pdfParse(dataBuffer)` (`pdf-parse` v1 returns a Promise), returning
the extracted text; parse failures throw `PDF parsing is currently
unavailable` → HTTP 500 from the handler. Both `/ocr` and `/ocr/batch`
await it. (History: it previously read `.text` synchronously off the
Promise, always yielding `""`, and parse rejections were unhandled;
fixed with the worker-registration fix and covered by
`tests/ocr-pipeline.test.js`.) The modular ingestion handler
(`src/modules/ingestion/handlers/pdf-handler.js`) is a separate code
path exercised by `tests/enterprise.test.js`. Remaining debt:
`pdf-parse@1.1.1` itself is unmaintained — revisit the dependency
separately.

## Modular pipeline

`app.modular.js` wires the stage libraries (`src/modules/ingestion`,
`validation`, `preprocessing`, `engines`, `pipeline`, `postprocessing`,
`serialization`, `storage`) behind `POST /api/v1/ocr`. It is not the
default entry point and is not exercised by the default Docker image
flow; see `application-structure.md`.
