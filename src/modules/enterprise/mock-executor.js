/**
 * @fileoverview Mock worker executor for tests — simulates tesseract worker behavior
 * including failures, crashes, and latency.
 * @module enterprise/mock-executor
 */

class MockExecutor {
  constructor(options = {}) {
    this._behavior = options.behavior || "success";
    this._failTimes = options.failTimes || 0;
    this._latency = options.latency || 10;
    this._calls = [];
    this._callCount = 0;
  }

  async execute(job) {
    this._calls.push({ jobId: job?.id, type: job?.type, attempt: job?.attempts, at: Date.now() });
    this._callCount += 1;

    if (this._behavior === "always-fail") {
      throw new Error("OCR processing failed");
    }

    if (this._behavior === "fail-first-n" && this._callCount <= this._failTimes) {
      throw new Error("Transient worker failure");
    }

    if (this._behavior === "timeout") {
      await new Promise((r) => setTimeout(r, 5000));
      throw new Error("Job timed out");
    }

    if (this._failTimes && this._callCount <= this._failTimes) {
      throw new Error("Transient worker failure");
    }

    await new Promise((r) => setTimeout(r, this._latency));
    return {
      text: job?.payload?.text || "mock ocr text",
      confidence: 92,
      words: [],
    };
  }

  get calls() {
    return [...this._calls];
  }
}

class MockWorkerSimulator {
  constructor() {
    this._crashed = false;
    this._killOnJob = null;
    this._executor = null;
  }

  start(executor) {
    this._executor = executor;
  }

  killOnJob(jobId) {
    this._killOnJob = jobId;
  }

  kill() {
    this._crashed = true;
  }

  revive() {
    this._crashed = false;
  }

  async execute(job) {
    if (this._crashed) {
      throw new Error("Worker crashed (simulated)");
    }
    if (this._killOnJob === job.id) {
      this._killOnJob = null;
      this._crashed = true;
      throw new Error("Worker crashed mid-job (simulated)");
    }
    return this._executor.execute(job);
  }
}

class MockEngine {
  constructor(options = {}) {
    this._executor = new MockExecutor({
      behavior: options.behavior || "success",
      latency: options.latency || 10,
      failTimes: options.failTimes || 0,
    });
    this._calls = [];
  }

  async recognizeBuffer(buffer, lang, opts = {}) {
    // Normalize: accept (buffer, lang, opts)
    const text = Buffer.isBuffer(buffer) ? buffer.toString() : (buffer?.toString?.() || "mock text");
    const result = await this._executor.execute({ id: opts.id || "m", type: "ocr", attempts: 0, payload: { text } });
    this._calls.push({ type: "recognizeBuffer", at: Date.now() });
    return {
      text: result.text || text,
      confidence: result.confidence || 0,
      words: result.words || [],
    };
  }

  async recognize(buffer, lang, opts = {}) {
    return await this.recognizeBuffer(buffer, lang, opts);
  }

  getCalls() { return [...this._calls]; }
}

module.exports = { MockExecutor, MockWorkerSimulator, MockEngine };
