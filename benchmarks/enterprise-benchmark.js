/**
 * @fileoverview Enterprise benchmark harness — measures throughput,
 * latency percentiles, retry/DLQ behavior, backpressure, and cluster
 * routing under load. Uses MockEngine for deterministic timing.
 *
 * Usage:
 *   node benchmarks/enterprise-benchmark.js [--quick|--stress|--cluster]
 *
 * Output: benchmarks/enterprise-results.json + console summary.
 */
const fs = require("fs");
const path = require("path");
const {
  EnterpriseService,
  ClusterCoordinator,
  MockEngine,
  JobQueue,
  RetryPolicy,
} = require("../src/modules/enterprise");

const args = process.argv.slice(2);
const QUICK = args.includes("--quick");
const STRESS = args.includes("--stress");
const CLUSTER = args.includes("--cluster") || !QUICK && !STRESS;

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function summarize(name, latencies, totalMs, succeeded, failed) {
  const p50 = percentile(latencies, 50);
  const p95 = percentile(latencies, 95);
  const p99 = percentile(latencies, 99);
  const max = Math.max(...latencies, 0);
  const avg = latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
  const throughput = totalMs > 0 ? ((succeeded + failed) / (totalMs / 1000)).toFixed(2) : "0";
  return { name, count: latencies.length, succeeded, failed, totalMs: Math.round(totalMs), avgMs: Math.round(avg), p50Ms: Math.round(p50), p95Ms: Math.round(p95), p99Ms: Math.round(p99), maxMs: Math.round(max), throughputPerSec: Number(throughput) };
}

async function waitForTerminal(jobs, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (jobs.every((j) => j.state === "succeeded" || j.state === "failed")) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timeout waiting for terminal jobs: ${jobs.map((j) => j.state).join(",")}`);
}

async function benchSingleInstance({ jobCount = 50, concurrency = 4, latency = 10, behavior = "success", failTimes = 0 } = {}) {
  const engine = new MockEngine({ behavior, latency, failTimes });
  const service = new EnterpriseService({ maxConcurrentJobs: concurrency, maxPendingJobs: Math.max(100, jobCount * 2), retryBaseDelayMs: 50, retryMaxDelayMs: 200 });
  service.setEngine(engine);

  const start = Date.now();
  const jobs = [];
  const latencies = [];
  const startTimes = new Map();
  for (let i = 0; i < jobCount; i++) {
    const job = service.enqueueJob({ id: `bench-${Date.now()}-${i}`, type: "ocr", lang: "eng", payload: { text: `doc-${i}` }, idempotencyKey: `bench-k-${i}` });
    jobs.push(job);
    startTimes.set(job.id, Date.now());
  }
  await waitForTerminal(jobs, 60000);
  const totalMs = Date.now() - start;
  for (const j of jobs) latencies.push(Date.now() - (startTimes.get(j.id) || start));
  const succeeded = jobs.filter((j) => j.state === "succeeded").length;
  const failed = jobs.filter((j) => j.state === "failed").length;
  const dlqSize = service.dlq.size;
  await service.shutdown();
  return { ...summarize(`single-instance c=${concurrency}`, latencies, totalMs, succeeded, failed), dlqSize };
}

async function benchCluster({ instances = 3, jobCount = 90, latency = 10 } = {}) {
  const cluster = new ClusterCoordinator({ strategy: "round-robin" });
  const services = [];
  for (let i = 0; i < instances; i++) {
    const svc = new EnterpriseService({ maxConcurrentJobs: 4, maxPendingJobs: 200, retryBaseDelayMs: 50 });
    svc.setEngine(new MockEngine({ behavior: "success", latency }));
    cluster.register(`node-${i}`, svc);
    services.push(svc);
  }
  const start = Date.now();
  const jobs = [];
  const latencies = [];
  const startTimes = new Map();
  for (let i = 0; i < jobCount; i++) {
    const { job } = cluster.submit({ id: `cluster-${Date.now()}-${i}`, type: "ocr", lang: "eng", payload: { text: `c-${i}` }, idempotencyKey: `ck-${i}` });
    jobs.push(job);
    startTimes.set(job.id, Date.now());
  }
  await waitForTerminal(jobs, 60000);
  const totalMs = Date.now() - start;
  for (const j of jobs) latencies.push(Date.now() - (startTimes.get(j.id) || start));
  const succeeded = jobs.filter((j) => j.state === "succeeded").length;
  const health = await cluster.health();
  await cluster.shutdown();
  return { ...summarize(`cluster x${instances}`, latencies, totalMs, succeeded, jobCount - succeeded), healthyInstances: health.healthyInstances, totalInstances: health.totalInstances };
}

async function benchRetryAndDlq() {
  const retryPolicy = new RetryPolicy({ baseDelay: 50, maxDelay: 500, multiplier: 2, jitter: false });
  const delays = [2, 3, 4, 5].map((a) => retryPolicy.computeDelay(a));

  const engine = new MockEngine({ behavior: "always-fail", latency: 5 });
  const service = new EnterpriseService({ maxConcurrentJobs: 2, maxPendingJobs: 50, retryBaseDelayMs: 50, retryMaxDelayMs: 200 });
  service.setEngine(engine);
  const jobs = [];
  for (let i = 0; i < 10; i++) {
    jobs.push(service.enqueueJob({ id: `dlq-${i}`, type: "ocr", lang: "eng", payload: { text: "x" }, idempotencyKey: `dlq-k-${i}` }));
  }
  await waitForTerminal(jobs, 30000);
  const failed = jobs.filter((j) => j.state === "failed").length;
  const dlqSize = service.dlq.size;
  await service.shutdown();
  return { name: "retry-dlq", backoffDelaysMs: delays, jobsSubmitted: jobs.length, failed, dlqSize };
}

async function main() {
  const results = { timestamp: new Date().toISOString(), node: process.version, platform: process.platform };
  console.log("Enterprise OCR Benchmark\n");

  if (QUICK) {
    results.single = await benchSingleInstance({ jobCount: 20, concurrency: 2, latency: 5 });
    console.log(JSON.stringify(results.single, null, 2));
  } else if (STRESS) {
    results.stress = {};
    results.stress.c2 = await benchSingleInstance({ jobCount: 200, concurrency: 2, latency: 10 });
    console.log("c=2:", JSON.stringify(results.stress.c2));
    results.stress.c8 = await benchSingleInstance({ jobCount: 200, concurrency: 8, latency: 10 });
    console.log("c=8:", JSON.stringify(results.stress.c8));
    results.stress.transientFailures = await benchSingleInstance({ jobCount: 50, concurrency: 4, latency: 8, behavior: "fail-first-n", failTimes: 1 });
    console.log("transient:", JSON.stringify(results.stress.transientFailures));
    results.retryDlq = await benchRetryAndDlq();
    console.log("retry-dlq:", JSON.stringify(results.retryDlq));
  } else {
    results.single = await benchSingleInstance({ jobCount: 50, concurrency: 4, latency: 10 });
    console.log("single:", JSON.stringify(results.single));
    results.retryDlq = await benchRetryAndDlq();
    console.log("retry-dlq:", JSON.stringify(results.retryDlq));
    if (CLUSTER) {
      results.cluster = await benchCluster({ instances: 3, jobCount: 90, latency: 10 });
      console.log("cluster:", JSON.stringify(results.cluster));
    }
  }

  const outPath = path.join(__dirname, "enterprise-results.json");
  fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
  console.log(`\nResults written to ${outPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
