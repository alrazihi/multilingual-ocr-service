# Screenshot Gallery — Multilingual OCR Enterprise Workspace

**Phase 12 deliverable** — visual record of the enterprise OCR workspace.

---

## Capture limitation

No real browser automation toolchain (Playwright/Cypress/Selenium) is installed,
and screenshots cannot be captured from the authoring environment (no display
server). This gallery documents the UI layout per screen and indicates which
views are **live vs. planned**, along with how to regenerate screenshots once a
browser toolchain is available.

---

## Screenshots to capture (planned)

| # | Screen | File name | Status | Notes |
|---|---|---|---|---|
| 1 | Shell (sidebar + header) | `01-shell-light.png` | Not captured | Light theme, `#/overview` |
| 2 | Shell dark theme | `02-shell-dark.png` | Not captured | `data-theme="dark"` |
| 3 | Overview dashboard | `03-overview.png` | Not captured | `#/overview`, real health data |
| 4 | Document Inbox | `04-inbox.png` | Not captured | `#/inbox`, drop zone, results |
| 5 | OCR Studio | `05-ocr-studio.png` | Not captured | `#/ocr-studio`, viewer + text |
| 6 | Unavailable banner | `06-unavailable.png` | Not captured | `#/documents` or `#/analytics` |
| 7 | Mobile view | `07-mobile.png` | Not captured | 375px width, off-canvas nav |
| 8 | Inbox with results | `08-inbox-results.png` | Not captured | After `/ocr` batch upload |
| 9 | OCR Studio text analysis | `09-ocr-studio-text.png` | Not captured | Arabic analysis panel |

Place screenshots under `docs/screenshots/` (commit alongside UI changes).

---

## How to regenerate

1. Start the service: `node app.js` (serves SPA at `http://localhost:5000/`).
2. Install a browser test runner (e.g. Playwright).
3. For each route above, navigate to `http://localhost:5000/#/<screen>`,
   optionally set `data-theme="dark"`, and capture a full-page screenshot at
   viewport 1280×800 (or 375×812 for mobile).
4. Add screenshots to `docs/screenshots/` and update this table to "Captured".

---

## Documentation status

| Doc | Status | Location |
|---|---|---|
| Enterprise design system | Written | `DESIGN_SYSTEM.md` |
| UI → API mapping | Written | `UI_API_MAPPING.md` |
| UI test report | Written | `UI_TEST_REPORT.md` |
| Screenshot gallery | Written (limitations noted) | `SCREENSHOT_GALLERY.md` |
