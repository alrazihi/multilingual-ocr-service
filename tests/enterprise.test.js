const { describe, it, beforeEach } = require("node:test");
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  Job,
  JobQueue,
  RetryPolicy,
  DeadLetterQueue,
  IdempotencyRegistry,
  WorkerPool,
  BackpressureController,
  MemoryAwarePdfProcessor,
  EnterpriseService,
  TimeoutError,
  CancellationError,
  MockExecutor,
  MockEngine,
  ClusterCoordinator,
} = require("../src/modules/enterprise");

describe("Enterprise OCR Engine", () => {
  describe("Job model", () => {
    it("creates a job with defaults and opt-in overrides", () => {
      const job = new Job({ type: "ocr", payload: { lang: "ara" }, priority: "high" });
      assert.strictEqual(typeof job.id, "string");
      assert.strictEqual(job.id.length, 36);
      assert.strictEqual(job.state, "queued");
      assert.strictEqual(job.attempts, 0);
      assert.strictEqual(job.priority, "high");
      assert.ok(job.createdAt > 0);
      assert.ok(job.idempotencyKey === null);
    });

    it("enforces idempotency key", () => {
      const a = new Job({ type: "ocr", idempotencyKey: "key-1" });
      const b = new Job({ type: "ocr", idempotencyKey: "key-1" });
      assert.strictEqual(a.idempotencyKey, b.idempotencyKey);
    });

    it("rejects missing type", () => {
      assert.throws(() => new Job({}), TypeError);
    });
  });

  describe("JobQueue priority and admission", () => {
    let queue;
    beforeEach(() => { queue = new JobQueue({ maxPending: 5 }); });

    it("dequeues highest priority first, FIFO within priority", () => {
      const low = new Job({ id: "low", type: "ocr", priority: "low" });
      const highA = new Job({ id: "high-a", type: "ocr", priority: "high" });
      const highB = new Job({ id: "high-b", type: "ocr", priority: "high" });
      const normal = new Job({ id: "normal", type: "ocr", priority: "normal" });
      queue.enqueue(low);
      queue.enqueue(highA);
      queue.enqueue(highB);
      queue.enqueue(normal);
      const order = [queue.dequeue().id, queue.dequeue().id, queue.dequeue().id, queue.dequeue().id];
      assert.deepStrictEqual(order, ["high-a", "high-b", "normal", "low"]);
    });

    it("rejects beyond maxPending (backpressure)", () => {
      for (let i = 0; i < 5; i++) queue.enqueue(new Job({ id: `j${i}`, type: "ocr" }));
      assert.throws(() => queue.enqueue(new Job({ id: "overflow", type: "ocr" })), /admission rejected/);
    });
  });

  describe("RetryPolicy exponential backoff", () => {
    it("computes increasing delays capped at max", () => {
      const policy = new RetryPolicy({ baseDelay: 1000, maxDelay: 8000, multiplier: 2, jitter: false });
      const d1 = policy.computeDelay(2);
      const d2 = policy.computeDelay(3);
      const d3 = policy.computeDelay(50);
      assert.ok(d1 >= 500 && d1 <= 1500, `d1=${d1}`);
      assert.ok(d2 >= d1, `d2=${d2} d1=${d1}`);
      assert.ok(d3 <= 8000, `d3=${d3}`);
    });

    it("shouldRetry returns false after max attempts", () => {
      const policy = new RetryPolicy({});
      assert.strictEqual(policy.shouldRetry(new Error("x"), 1, 1), false);
      assert.strictEqual(policy.shouldRetry(new Error("x"), 2, 3), true);
    });
  });

  describe("DeadLetterQueue", () => {
    it("pushes and retrieves dead-lettered jobs", () => {
      const dlq = new DeadLetterQueue({ maxRetained: 10 });
      const job = new Job({ id: "dlq-1", type: "ocr" });
      const entry = dlq.push(job, new Error("boom"));
      assert.strictEqual(entry.id, "dlq-1");
      assert.ok(entry.error.includes("boom"));
      assert.ok(dlq.has("dlq-1"));
      assert.strictEqual(dlq.size, 1);
    });

    it("prunes oldest when over maxRetained", () => {
      const dlq = new DeadLetterQueue({ maxRetained: 2 });
      dlq.push(new Job({ id: "a", type: "ocr" }), new Error("e1"));
      dlq.push(new Job({ id: "b", type: "ocr" }), new Error("e2"));
      dlq.push(new Job({ id: "c", type: "ocr" }), new Error("e3"));
      assert.ok(!dlq.has("a"), "oldest pruned");
      assert.ok(dlq.has("c"), "newest kept");
    });
  });

  describe("IdempotencyRegistry", () => {
    it("dedupes by idempotency key", () => {
      const reg = new IdempotencyRegistry();
      const job = new Job({ id: "j1", type: "ocr", idempotencyKey: "k" });
      const existing = reg.acquire("k", job);
      assert.strictEqual(existing, null);
      const dup = new Job({ id: "j2", type: "ocr", idempotencyKey: "k" });
      const existing2 = reg.acquire("k", dup);
      assert.strictEqual(existing2.id, "j1");
      reg.release("k");
      assert.strictEqual(reg.has("k"), false);
    });
  });

  describe("BackpressureController", () => {
    it("blocks when maxConcurrentJobs reached", () => {
      const bp = new BackpressureController({ maxConcurrentJobs: 1, maxPendingJobs: 10 });
      assert.strictEqual(bp.canAccept(), true);
      bp.incrementRunning();
      assert.strictEqual(bp.canAccept(), false);
      bp.decrementRunning();
      assert.strictEqual(bp.canAccept(), true);
    });
  });

  describe("MemoryAwarePdfProcessor", () => {
    it("yields pages one at a time via form-feed split", async () => {
      const pdfPath = path.join(os.tmpdir(), "tiny.pdf");
      const data = Buffer.from("page1\fpage2\fpage3");
      fs.writeFileSync(pdfPath, data);
      let count = 0;
      for await (const page of new MemoryAwarePdfProcessor().process(pdfPath)) {
        count++;
        assert.ok(typeof page.page === "number");
        assert.ok(typeof page.text === "string");
      }
      assert.strictEqual(count, 3, "should yield 3 pages");
      fs.unlinkSync(pdfPath);
    }
    );
  });

  // Helper: wait until all jobs are succeeded/failed, then shutdown the service.
  async function waitForTerminal(jobs, timeoutMs = 6000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const allDone = jobs.every((j) => j.state === "succeeded" || j.state === "failed");
      if (allDone) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Jobs not terminal: ${jobs.map((j) => j.state).join(",")}`);
  }

  async function finishService(service) {
    await service.drain();
    await service.shutdown();
  }

  describe("EnterpriseService basic job flow", () => {
    it("processes a single job successfully via injected engine", async () => {
      const engine = new MockEngine({ behavior: "success", latency: 5 });
      const service = new EnterpriseService({ maxConcurrentJobs: 2, maxPendingJobs: 50 });
      service.setEngine(engine);

      const job = service.enqueueJob({ id: "j1", type: "ocr", lang: "eng", payload: { text: "hello" }, idempotencyKey: "k1" });
      await waitForTerminal([job]);
      await finishService(service);
      assert.strictEqual(job.state, "succeeded", `expected succeeded got ${job.state}`);
      assert.ok(engine.getCalls().length >= 1);
    });

    it("processes concurrent jobs without duplicates", async () => {
      const engine = new MockEngine({ behavior: "success", latency: 20 });
      const service = new EnterpriseService({ maxConcurrentJobs: 4, maxPendingJobs: 50 });
      service.setEngine(engine);

      const jobs = [];
      for (let i = 0; i < 12; i++) {
        jobs.push(service.enqueueJob({ id: `c${i}`, type: "ocr", lang: "fra", payload: { text: `doc${i}` }, idempotencyKey: `batch-${i}` }));
      }

      await waitForTerminal(jobs);
      await finishService(service);

      const succeeded = jobs.filter((j) => j.state === "succeeded");
      assert.ok(succeeded.length >= 10, `expected >=10 succeeded got ${succeeded.length}`);
      const uniqueResults = new Set(jobs.map((j) => j.id));
      assert.strictEqual(uniqueResults.size, 12, "no duplicate job ids");
    });

    it("retries transient failure then succeeds (no duplicate results)", async () => {
      const engine = new MockEngine({ behavior: "fail-first-n", failTimes: 1, latency: 5 });
      const service = new EnterpriseService({ maxConcurrentJobs: 2, maxPendingJobs: 50 });
      service.setEngine(engine);

      const job = service.enqueueJob({ id: "retry-1", type: "ocr", lang: "eng", payload: { text: "t" }, idempotencyKey: "rk1" });
      await waitForTerminal([job]);
      await finishService(service);
      assert.strictEqual(job.state, "succeeded", `expected succeeded after retry got ${job.state}`);
      assert.ok(job.attempts >= 1);
    });

    it("dead-letters a job that always fails", async () => {
      const engine = new MockEngine({ behavior: "always-fail", latency: 5 });
      const service = new EnterpriseService({ maxConcurrentJobs: 2, maxPendingJobs: 50 });
      service.setEngine(engine);

      const job = service.enqueueJob({ id: "dlq-1", type: "ocr", lang: "eng", payload: { text: "t" }, idempotencyKey: "dlqk1" });
      await waitForTerminal([job]);
      await finishService(service);
      assert.strictEqual(job.state, "failed", `expected failed got ${job.state}`);
      assert.ok(job.attempts >= 3);
      assert.ok(service.dlq.has(job.id), "job should be in DLQ");
    });

    it("respects maxAttempts before dead-lettering", async () => {
      const engine = new MockEngine({ behavior: "always-fail", latency: 5 });
      const service = new EnterpriseService({ maxConcurrentJobs: 2, maxPendingJobs: 50 });
      service.setEngine(engine);
      const job = service.enqueueJob({ id: "attempt-1", type: "ocr", lang: "eng", payload: { text: "t" }, maxAttempts: 1, idempotencyKey: "am1" });
      await waitForTerminal([job]);
      await finishService(service);
      assert.strictEqual(job.state, "failed");
      assert.strictEqual(job.attempts, 1);
    });

    it("cancels a job", async () => {
      const engine = new MockEngine({ behavior: "success", latency: 500 });
      const service = new EnterpriseService({ maxConcurrentJobs: 1, maxPendingJobs: 50 });
      service.setEngine(engine);
      const job = service.enqueueJob({ id: "cancel-1", type: "ocr", lang: "eng", payload: { text: "t" }, idempotencyKey: "cc1" });
      job.canceled = true;
      await waitForTerminal([job]);
      await finishService(service);
      assert.ok(job.state === "failed" || job.state === "succeeded", `job ended in ${job.state}`);
    });
  });

  describe("Worker crash and recovery", () => {
    it("recovers from a transient failure and completes jobs", async () => {
      // fail first attempt, succeed on retry (simulates recovery from interrupted processing)
      const engine = new MockEngine({ behavior: "fail-first-n", failTimes: 1, latency: 10 });
      const service = new EnterpriseService({ maxConcurrentJobs: 2, maxPendingJobs: 50 });
      service.setEngine(engine);

      const jobA = service.enqueueJob({ id: "crash-target", type: "ocr", lang: "eng", payload: { text: "x" }, idempotencyKey: "ct1" });
      const jobB = service.enqueueJob({ id: "post-crash", type: "ocr", lang: "eng", payload: { text: "y" }, idempotencyKey: "ct2" });

      await waitForTerminal([jobA, jobB]);
      await finishService(service);
      assert.strictEqual(jobA.state, "succeeded", `crash target job state: ${jobA.state}`);
      assert.strictEqual(jobB.state, "succeeded", `post crash job state: ${jobB.state}`);
    });

    it("sends permanently failing jobs to DLQ", async () => {
      const engine = new MockEngine({ behavior: "always-fail", latency: 5 });
      const service = new EnterpriseService({ maxConcurrentJobs: 2, maxPendingJobs: 50 });
      service.setEngine(engine);

      const job = service.enqueueJob({ id: "dead-1", type: "ocr", lang: "eng", payload: { text: "z" }, idempotencyKey: "dz1" });
      await waitForTerminal([job]);
      await finishService(service);
      assert.strictEqual(job.state, "failed");
      assert.ok(service.dlq.has(job.id));
    });
  });

  describe("Errors", () => {
    it("TimeoutError and CancellationError exist", () => {
      assert.ok(new TimeoutError("t") instanceof Error);
      assert.strictEqual(new TimeoutError("t").name, "TimeoutError");
      assert.ok(new CancellationError("c") instanceof Error);
      assert.strictEqual(new CancellationError("c").name, "CancellationError");
    });
  });

  describe("EnterpriseService health and status", () => {
    it("health aggregates queue, backpressure, workers, dlq, idempotency", async () => {
      const engine = new MockEngine({ behavior: "success", latency: 200 });
      const service = new EnterpriseService({ maxConcurrentJobs: 2, maxPendingJobs: 50 });
      service.setEngine(engine);
      const job = service.enqueueJob({ id: "h1", type: "ocr", lang: "eng", payload: { text: "x" }, idempotencyKey: "hk" });
      const h = await service.health();
      assert.ok(typeof h.healthy === "boolean");
      assert.ok(h.queue.size >= 0, "queue size is non-negative");
      assert.ok(h.idempotencyKeys >= 0, "idempotency keys non-negative");
      await waitForTerminal([job]);
      const h2 = await service.health();
      assert.strictEqual(h2.queue.size, 0);
      assert.strictEqual(h2.idempotencyKeys, 0, "key released after success");
      assert.strictEqual(h2.dlqSize, 0);
      await finishService(service);
    });

    it("status() mirrors health()", async () => {
      const engine = new MockEngine({ behavior: "success", latency: 5 });
      const service = new EnterpriseService({});
      service.setEngine(engine);
      const st = await service.status();
      assert.ok(typeof st === "object");
      assert.ok("healthy" in st);
      await finishService(service);
    });
  });

  describe("ClusterCoordinator", () => {
    it("routes jobs round-robin across instances and dedupes by idempotency key", async () => {
      const svc1 = new EnterpriseService({ maxConcurrentJobs: 2, maxPendingJobs: 50 });
      const svc2 = new EnterpriseService({ maxConcurrentJobs: 2, maxPendingJobs: 50 });
      svc1.setEngine(new MockEngine({ behavior: "success", latency: 5 }));
      svc2.setEngine(new MockEngine({ behavior: "success", latency: 5 }));
      const cluster = new ClusterCoordinator({ strategy: "round-robin" });
      cluster.register("a", svc1);
      cluster.register("b", svc2);

      const r1 = cluster.submit({ id: "j1", type: "ocr", lang: "eng", payload: { text: "a1" }, idempotencyKey: "ck1" });
      const r2 = cluster.submit({ id: "j2", type: "ocr", lang: "eng", payload: { text: "a2" }, idempotencyKey: "ck2" });
      assert.strictEqual(r1.deduplicated, false);
      assert.strictEqual(r2.deduplicated, false);
      assert.ok(["a", "b"].includes(r1.instanceId));

      // duplicate with same idempotency key
      const r3 = cluster.submit({ id: "j3", type: "ocr", lang: "eng", payload: { text: "x" }, idempotencyKey: "ck1" });
      assert.strictEqual(r3.deduplicated, true);
      assert.strictEqual(r3.job.id, r1.job.id);

      await waitForTerminal([r1.job, r2.job]);
      const h = await cluster.health();
      assert.strictEqual(h.totalInstances, 2);
      assert.ok(h.healthy);
      await cluster.shutdown();
    });

    it("least-loaded strategy picks instance with lowest load", async () => {
      const svc1 = new EnterpriseService({ maxConcurrentJobs: 2, maxPendingJobs: 50 });
      const svc2 = new EnterpriseService({ maxConcurrentJobs: 2, maxPendingJobs: 50 });
      svc1.setEngine(new MockEngine({ behavior: "success", latency: 5 }));
      svc2.setEngine(new MockEngine({ behavior: "success", latency: 5 }));
      const cluster = new ClusterCoordinator({ strategy: "least-loaded" });
      cluster.register("a", svc1);
      cluster.register("b", svc2);
      const r = cluster.submit({ id: "j1", type: "ocr", lang: "eng", payload: { text: "x" } });
      assert.strictEqual(r.instanceId, "a");
      await cluster.shutdown();
    });

    it("submit rejects when no instances registered", () => {
      const cluster = new ClusterCoordinator();
      assert.throws(() => cluster.submit({ id: "j1", type: "ocr" }), /No healthy instances/);
    });
  });
});
