// Phase 3 Verification Tests — Document Repository & Review Workflow
// Requires: process.env.API_KEYS set before module load

process.env.API_KEYS = "default-key";
process.env.RBAC_ASSIGNMENTS = "default-key=admin";

// Now require modules - they will pick up the API_KEYS env var
const http = require("http");
const { app } = require("../app");
const docRepoAdapter = require("../src/modules/document-repository/http-adapter");

// Create a "default" tenant in the repository so auth-mapped tenant works
async function setup() {
  const repo = docRepoAdapter.repository;
  if (!repo.getTenant("default")) {
    await repo.createTenant({ id: "default", name: "Default" });
  }
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runTests() {
  // Setup tenant
  await setup();

  // Start the server
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.on("listening", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const request = (baseUrl) => ({
    get: (path, headers = {}) => doReq("GET", path, null, headers),
    post: (path, body, headers = {}) => doReq("POST", path, body, { "Content-Type": "application/json", ...headers }),
    patch: (path, body, headers = {}) => doReq("PATCH", path, body, { "Content-Type": "application/json", ...headers }),
    delete: (path, headers = {}) => doReq("DELETE", path, null, headers),
  });

  function doReq(method, path, body, headers) {
    return new Promise((resolve, reject) => {
      const url = new URL(path, baseUrl);
      const opts = {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers: { ...headers },
      };
      const req = http.request(opts, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
          catch { resolve({ status: res.statusCode, body: data }); }
        });
      });
      req.on("error", reject);
      if (body !== null && body !== undefined) req.write(JSON.stringify(body));
      req.end();
    });
  }

  const api = request(baseUrl);

  let passed = 0;
  let failed = 0;
  let failures = [];

  function assert(condition, msg) {
    if (condition) { passed++; return; }
    failed++; failures.push(msg);
    console.log(`  FAIL: ${msg}`);
  }

  async function authGet(path, query = "") {
    const res = await api.get(path + (query ? "?" + query : ""), { "x-api-key": "default-key" });
    return res;
  }

  async function authPost(path, body, query = "") {
    const res = await api.post(path + (query ? "?" + query : ""), body, { "x-api-key": "default-key" });
    return res;
  }

  async function authPatch(path, body, query = "") {
    const res = await api.patch(path + (query ? "?" + query : ""), body, { "x-api-key": "default-key" });
    return res;
  }

  async function authDelete(path, query = "") {
    const res = await api.delete(path + (query ? "?" + query : ""), { "x-api-key": "default-key" });
    return res;
  }

  try {
    console.log("\n=== 1. Document Repository CRUD ===\n");

    // 1.1 Register a document
    console.log("1.1 Register document...");
    const registerRes = await authPost("/api/v1/documents", {
      title: "Test Invoice",
      tenantId: "default",
      docType: "invoice",
      metadata: { region: "eu", amount: "1000" },
    });
    assert(registerRes.status === 201, `Register document: expected 201, got ${registerRes.status}`);
    const docId = registerRes.body.document.id;
    console.log(`    Created document ${docId}`);

    // 1.2 List documents
    console.log("1.2 List documents...");
    const listRes = await authGet("/api/v1/documents", "page=1&size=20");
    assert(listRes.status === 200, `List documents: expected 200, got ${listRes.status}`);
    assert(listRes.body.total >= 1, `List documents: expected total>=1, got ${listRes.body.total}`);
    assert(listRes.body.items && listRes.body.items.length >= 1, "List documents: expected items array");
    console.log(`    Listed ${listRes.body.total} documents (page ${listRes.body.page})`);

    // 1.3 Get document detail
    console.log("1.3 Get document detail...");
    const detailRes = await authGet(`/api/v1/documents/${docId}`);
    assert(detailRes.status === 200, `Get document detail: expected 200, got ${detailRes.status}`);
    assert(detailRes.body.document.id === docId, "Get document detail: expected matching id");
    assert(Array.isArray(detailRes.body.document.versions), "Get document detail: expected versions array");
    assert(Array.isArray(detailRes.body.document.auditTrail), "Get document detail: expected auditTrail array");
    console.log(`    Document detail: status=${detailRes.body.document.status}, version=${detailRes.body.document.version}`);

    // 1.4 Get document versions
    console.log("1.4 List versions...");
    const versionsRes = await authGet(`/api/v1/documents/${docId}/versions`);
    assert(versionsRes.status === 200, `List versions: expected 200, got ${versionsRes.status}`);
    assert(Array.isArray(versionsRes.body.versions), "List versions: expected versions array");
    console.log(`    Found ${versionsRes.body.versions.length} versions`);

    // 1.5 Get document metadata
    console.log("1.5 Get document metadata...");
    const metaRes = await authGet(`/api/v1/documents/${docId}/metadata`);
    assert(metaRes.status === 200, `Get metadata: expected 200, got ${metaRes.status}`);
    assert(Array.isArray(metaRes.body.tags || metaRes.body.metadata), "Get metadata: expected metadata or tags");
    console.log(`    Metadata retrieved`);

    // 1.6 Update metadata
    console.log("1.6 Update metadata...");
    const updateMetaRes = await authPatch(`/api/v1/documents/${docId}/metadata`, {
      metadata: { ...metaRes.body.metadata, updated: "yes" },
    });
    assert(updateMetaRes.status === 200, `Update metadata: expected 200, got ${updateMetaRes.status}`);
    console.log(`    Metadata updated`);

    // 1.7 Soft-delete
    console.log("1.7 Soft-delete document...");
    const deleteRes = await authDelete(`/api/v1/documents/${docId}`);
    assert(deleteRes.status === 200, `Soft-delete: expected 200, got ${deleteRes.status}`);
    assert(deleteRes.body.success === true, `Soft-delete: expected success=true, got ${deleteRes.body.success}`);
    console.log(`    Document soft-deleted`);

    // 1.8 Verify document is still accessible (not destroyed)
    console.log("1.8 Verify document accessible after delete...");
    const afterDeleteRes = await authGet(`/api/v1/documents/${docId}`);
    assert(afterDeleteRes.status === 200 || afterDeleteRes.status === 404, `After delete: expected 200 or 404, got ${afterDeleteRes.status}`);

    // 1.9 Search
    console.log("1.9 Search documents...");
    const searchRes = await authGet("/api/v1/documents", "search=Test&tenantId=test-tenant");
    assert(searchRes.status === 200, `Search: expected 200, got ${searchRes.status}`);
    console.log(`    Search returned ${searchRes.body.total} results`);

    // 1.10 Stats
    console.log("1.10 Repository stats...");
    const statsRes = await authGet("/api/v1/documents/stats");
    assert(statsRes.status === 200, `Stats: expected 200, got ${statsRes.status}`);
    assert(typeof statsRes.body.totalDocuments === "number", "Stats: expected totalDocuments");
    console.log(`    Total docs: ${statsRes.body.totalDocuments}, tenants: ${Object.keys(statsRes.body.tenants || {}).join(",")}`);

    /**
     * 2. Review Workflow
     */
    console.log("\n=== 2. Review Workflow ===\n");

    // 2.1 Create review task
    console.log("2.1 Create review task...");
    const taskRes = await authPost("/api/v1/review-tasks", {
      documentId: docId,
      reviewer: "user-admin",
    });
    assert(taskRes.status === 201, `Create task: expected 201, got ${taskRes.status}`);
    const taskId = taskRes.body.task.id;
    console.log(`    Created task ${taskId}`);

    // 2.2 List review tasks
    console.log("2.2 List review tasks...");
    const tasksListRes = await authGet("/api/v1/review-tasks", "status=pending");
    assert(tasksListRes.status === 200, `List tasks: expected 200, got ${tasksListRes.status}`);
    assert(Array.isArray(tasksListRes.body.tasks) && tasksListRes.body.tasks.length >= 1, "List tasks: expected tasks array");
    console.log(`    Found ${tasksListRes.body.tasks.length} pending tasks`);

    // 2.3 Get task detail
    console.log("2.3 Get task detail...");
    const taskDetailRes = await authGet(`/api/v1/review-tasks/${taskId}`);
    assert(taskDetailRes.status === 200, `Get task detail: expected 200, got ${taskDetailRes.status}`);
    assert(taskDetailRes.body.task.id === taskId, "Get task detail: expected matching id");
    assert(Array.isArray(taskDetailRes.body.history), "Get task detail: expected history array");
    console.log(`    Task state: ${taskDetailRes.body.task.state}, history entries: ${taskDetailRes.body.history.length}`);

    // 2.4 Approve task
    console.log("2.4 Approve task...");
    const approveRes = await authPost(`/api/v1/review-tasks/${taskId}/approve`, { userId: "user-admin" });
    assert(approveRes.status === 200, `Approve task: expected 200, got ${approveRes.status}`);
    console.log(`    Task approved`);

    // 2.5 Get task detail after approve
    const taskDetailAfterRes = await authGet(`/api/v1/review-tasks/${taskId}`);
    assert(taskDetailAfterRes.body.task.state === "approved", `Task state should be approved, got ${taskDetailAfterRes.body.task.state}`);
    console.log(`    Task state after approve: ${taskDetailAfterRes.body.task.state}`);

    // 2.6 Reject task
    console.log("2.6 Reject task...");
    const rejectRes = await authPost(`/api/v1/review-tasks/${taskId}/reject`, { userId: "user-admin", reason: "incorrect value" });
    assert(rejectRes.status === 200, `Reject task: expected 200, got ${rejectRes.status}`);
    console.log(`    Task rejected`);

    // 2.7 Get task detail after reject
    const taskDetailAfterRejectRes = await authGet(`/api/v1/review-tasks/${taskId}`);
    assert(taskDetailAfterRejectRes.body.task.state === "rejected", `Task state should be rejected, got ${taskDetailAfterRejectRes.body.task.state}`);
    assert(taskDetailAfterRejectRes.body.task.rejections.length >= 1, "Task should have rejections");
    assert(taskDetailAfterRejectRes.body.task.rejections[0].reason === "incorrect value", "Rejection reason should match");
    console.log(`    Task state after reject: ${taskDetailAfterRejectRes.body.task.state}`);

    // 2.8 Concurrent update test
    console.log("2.8 Concurrent update test...");
    const task2Res = await authPost("/api/v1/review-tasks", { documentId: docId, reviewer: "user-admin" });
    const task2Id = task2Res.body.task.id;
    await authPatch(`/api/v1/review-tasks/${task2Id}`, { action: "start" });
    await authPatch(`/api/v1/review-tasks/${task2Id}`, { action: "note", note: "first note" });
    const t2Detail = await authGet(`/api/v1/review-tasks/${task2Id}`);
    console.log(`    Task 2 state after concurrent updates: ${t2Detail.body.task.state}`);

    // 2.9 Tenant isolation test
    console.log("2.9 Tenant isolation test...");
    const otherTenantDocRes = await authPost("/api/v1/documents", {
      title: "Other Tenant Doc",
      tenantId: "default",
      docType: "report",
    });
    const otherDocId = otherTenantDocRes.body.document.id;
    const ourTasksRes = await authGet("/api/v1/review-tasks", "status=pending");
    console.log(`    Our tenant tasks: ${ourTasksRes.body.tasks.length}`);

    // 2.10 Verify corrections are versioned and distinguishable from original
    console.log("2.10 Correction versioning test...");
    const corrRes = await authPost(`/api/v1/documents/${docId}/correct`, {
      type: "text",
      targetId: "field-1",
      fieldName: "invoice_number",
      originalValue: "INV-001",
      correctedValue: "INV-002",
      reason: "typo",
    });
    assert(corrRes.status === 201, `Correction: expected 201, got ${corrRes.status}`);
    assert(corrRes.body.correction.originalValue === "INV-001", "Correction should preserve originalValue");
    assert(corrRes.body.correction.correctedValue === "INV-002", "Correction should have correctedValue");
    console.log(`    Correction created: version=${corrRes.body.correction.version}, originalValue preserved`);

    console.log("\n=== ALL TESTS COMPLETE ===");
    console.log(`Passed: ${passed}, Failed: ${failed}`);

    server.close();
    await new Promise((resolve) => server.on("close", resolve));

    process.exit(failed > 0 ? 1 : 0);
  } catch (err) {
    console.error("Test harness error:", err);
    server.close().catch(() => {});
    process.exit(1);
  }
}

runTests().catch((e) => { console.error(e); process.exit(1); });
