/**
 * UI Router Tests — exercise the real hash router in public/ui/js/app.js
 * with a stub DOM. Regression history: route parsing produced ids like
 * "/inbox" (leading slash never stripped) and dispatch required a
 * `render` function, so every nav route — including load-only screens —
 * fell through to the "Feature not available in current backend" screen.
 */
const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

function makeEl() {
  return {
    innerHTML: "",
    textContent: "",
    value: "",
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    getAttribute: () => null,
    appendChild() {},
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
  };
}

const rootEl = makeEl();
const navEl = makeEl();
global.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
global.location = { hash: "#/inbox" };
global.document = {
  readyState: "complete",
  getElementById: (id) => (id === "screen-root" ? rootEl : id === "nav" ? navEl : makeEl()),
  querySelectorAll: () => [],
  querySelector: () => makeEl(),
  createElement: () => makeEl(),
  addEventListener() {},
  documentElement: makeEl(),
};

// Register the real inbox + unavailable screens, plus fakes for the
// load-only dispatch and subpath cases. app.js init() runs route() on load.
global.SCREENS = {};
require("../public/ui/js/screens/unavailable.js");
require("../public/ui/js/screens/inbox.js");
const calls = { loadOnly: 0, docs: 0 };
global.SCREENS.overview = { load: async () => { calls.loadOnly++; rootEl.innerHTML = "OVERVIEW_LOADED"; } };
global.SCREENS.documents = { render: () => { calls.docs++; rootEl.innerHTML = "DOCUMENTS_LIST"; } };
require("../public/ui/js/app.js");

async function routeTo(hash) {
  rootEl.innerHTML = "";
  global.location.hash = hash;
  global.route();
  // load() screens are async; let microtasks flush.
  await new Promise((resolve) => setTimeout(resolve, 10));
}

describe("UI hash router", () => {
  beforeEach(() => {
    calls.loadOnly = 0;
    calls.docs = 0;
  });

  it("#/inbox renders the inbox screen (not the unavailable fallback)", async () => {
    await routeTo("#/inbox");
    assert.match(rootEl.innerHTML, /dropZone|Document Inbox/);
    assert.doesNotMatch(rootEl.innerHTML, /Feature not available/);
  });

  it("#/overview dispatches to a load-only screen", async () => {
    await routeTo("#/overview");
    assert.strictEqual(calls.loadOnly, 1);
    assert.match(rootEl.innerHTML, /OVERVIEW_LOADED/);
  });

  it("#/documents/:id resolves to the documents screen", async () => {
    await routeTo("#/documents/abc123");
    assert.strictEqual(calls.docs, 1);
    assert.match(rootEl.innerHTML, /DOCUMENTS_LIST/);
  });

  it("no hash defaults to overview", async () => {
    await routeTo("");
    assert.strictEqual(calls.loadOnly, 1);
  });

  it("unknown route still shows the unavailable fallback", async () => {
    await routeTo("#/definitely-not-a-screen");
    assert.match(rootEl.innerHTML, /Feature not available in current backend/);
    assert.match(rootEl.innerHTML, /definitely-not-a-screen/);
  });

  it("every NAV id resolves to a registered screen (no fallback)", async () => {
    const navIds = [
      "overview", "inbox", "ocr-studio", "documents", "pipelines",
      "verification", "classification", "languages-engines", "analytics",
      "integrations", "users-permissions", "administration",
    ];
    for (const id of navIds) {
      if (!global.SCREENS[id]) {
        global.SCREENS[id] = { render: () => { rootEl.innerHTML = `SCREEN:${id}`; } };
      }
      await routeTo(`#/${id}`);
      assert.doesNotMatch(rootEl.innerHTML, /Feature not available/, `#/${id} fell through to unavailable`);
    }
  });
});
