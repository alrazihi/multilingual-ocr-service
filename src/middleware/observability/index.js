/**
 * Structured Logging Module
 * Emits JSON logs with correlation IDs, tenant IDs, request IDs, operation names,
 * and severity levels. Compatible with Elasticsearch/Loki/CloudWatch via Loki/JSON
 * sinks. The middleware integrates into Express by attaching req.correlationId.
 */
const { randomUUID } = require("crypto");

/**
 * Generate a correlation ID for the current request context.
 * Stored in `req.correlationId` if not already present.
 */
function correlationId(req) {
  if (req && req.correlationId) return req.correlationId;
  return randomUUID();
}

/**
 * Structured log entry.
 * @param {Object} opts - { level: string, message: string, correlationId?: string, tenantId?: string, requestId?: string, meta?: object }
 */
function logEntry(opts = {}) {
  const entry = {
    time: new Date().toISOString(),
    level: opts.level || "info",
    message: opts.message || "",
    correlationId: opts.correlationId || correlationId(),
    tenantId: opts.tenantId || (opts.req && req.tenantId),
  };

  // Attach any extra metadata without mutating the entry structure
  if (opts.meta) {
    for (const [k, v] of Object.entries(opts.meta)) {
      entry[k] = v;
    }
  }

  return entry;
}

/**
 * Express middleware: adds correlationId to req, and logs request lifecycle.
 * @param {number} [delayMs=0] - Optional delay (ms) before the "request done" log
 */
function expressMiddleware(delayMs = 0) {
  return (req, res, next) => {
    req.correlationId = correlationId(req);
    req.requestId = randomUUID();

    // Log request start
    console.info(logEntry({ level: "info", message: `REQUEST_START`, reqId: req.requestId, path: req.path, method: req.method }));

    // Hook into "finish" to log response completion
    res.on("finish", () => {
      setTimeout(() => {
        console.info(
          logEntry({
            level: "info",
            message: `REQUEST_DONE`,
            reqId: req.requestId,
            path: req.path,
            method: req.method,
            status: res.statusCode,
            contentLength: res.getHeader("content-length"),
            correlationId: req.correlationId,
          })
        );
      }, delayMs);
    });

    next();
  };
}

/**
 * Produces a Prometheus-compatible metrics endpoint when mounted on an Express app.
 * @param {Object} deps - { requests: counter, successes: counter, failures: counter, durations: histogram, active: gauge }
 */
function prometheusMetrics(deps) {
  const { requests, successes, failures, durations, active } = deps || {};

  // Default counters/histograms if not provided
  if (!requests) requests = { inc: () => {} };
  if (!successes) successes = { inc: () => {} };
  if (!failures) failures = { inc: () => {} };
  if (!durations) durations = { observe: () => {} };
  if (!active) active = { inc: () => {}, dec: () => {} };

  return (req, res, next) => {
    active.inc();
    requests.inc();

    res.on("finish", () => {
      const status = res.statusCode;
      if (status >= 200 && status < 300) successes.inc();
      else failures.inc();
      durations.observe(Date.now() - res.locals.startTime || 0);
      active.dec();
    });

    next();
  };
}

module.exports = {
  correlationId,
  logEntry,
  expressMiddleware,
  prometheusMetrics,
};
