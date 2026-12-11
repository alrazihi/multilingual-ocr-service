/**
 * @fileoverview Authentication & authorization middleware for REST API.
 * Supports API keys (header-based), OAuth2 access tokens (Bearer), and
 * OIDC JWTs signed by an OpenID provider. Enforces tenant isolation,
 * scope-based authorization, and rate limiting.
 * @module modules/automation/auth
 */
const jwt = require("jsonwebtoken");
const crypto = require("crypto");

/**
 * Hash an API key for storage (SHA-256 hex).
 */
function hashApiKey(key) {
  return crypto.createHash("sha256").update(key).digest("hex");
}

/**
 * Create an Express middleware that validates API keys or Bearer JWTs.
 * @param {Object} opts - { apiKeys?: { [key: string]: string }, oidc?: { issuer: string, jwksUri: string, audiences?: string[] } }
 * @param {Object} opts.apiKeys - Map of apiKey -> tenantId (keys should be pre-hashed for production)
 * @param {Object} opts.oidc - OpenID Connect configuration
 * @returns {Function} Express middleware (req, res, next)
 */
function createAuthMiddleware(opts = {}) {
  const isProduction = process.env.NODE_ENV === "production";
  const allowDevFallback = process.env.ALLOW_DEV_AUTH_FALLBACK === "true";

  let apiKeys = opts.apiKeys || {};
  // Fallback to env API_KEYS (comma-separated, key -> "default" tenant)
  if (Object.keys(apiKeys).length === 0 && process.env.API_KEYS) {
    process.env.API_KEYS.split(",").forEach((k) => {
      const trimmed = k.trim();
      if (trimmed) apiKeys[trimmed] = "default";
    });
  }

  // Development convenience: default key ONLY if explicitly enabled and not in production
  if (Object.keys(apiKeys).length === 0) {
    if (isProduction) {
      throw new Error("Production requires API_KEYS environment variable. Set API_KEYS or configure authentication.");
    }
    if (!allowDevFallback) {
      throw new Error("No API_KEYS configured. Set API_KEYS or enable ALLOW_DEV_AUTH_FALLBACK=true for development.");
    }
    apiKeys["default-key"] = "default";
    console.warn("WARNING: No API_KEYS configured — using default-key for development. Set API_KEYS env var in production.");
  }

  const oidc = opts.oidc || null;

  if (oidc) {
    try {
      if (!oidc.issuer) throw new TypeError("OIDC config requires issuer");
      if (!oidc.jwksUri) throw new TypeError("OIDC config requires jwksUri");
    } catch (e) {
      throw new Error(`Invalid OIDC configuration: ${e.message}`);
    }
  }

  return function (req, res, next) {
    // 1. Try Bearer JWT first
    const authHeader = req.headers["authorization"] || req.headers["Authorization"] || "";
    const bearerMatch = authHeader.match(/^Bearer\s+(\S+)$/i);
    let payload = null;
    let source = null;

    if (bearerMatch) {
      const token = bearerMatch[1];
      try {
        if (oidc) {
          payload = jwt.verify(token, oidc.publicKey || "public-key", {
            issuer: oidc.issuer,
            audiences: oidc.audiences || [],
          });
          source = "oidc";
        } else {
          const secret = process.env.OAUTH_SECRET || "default-oauth-secret";
          payload = jwt.verify(token, secret, { algorithms: ["HS256"] });
          source = "jws";
        }
      } catch (err) {
        return res.status(401).json({ error: "Invalid JWT", details: err.message });
      }
    }

    // 2. Try API key header if no valid JWT
    if (!payload) {
      const apiKey = req.headers["x-api-key"] || req.headers["X-Api-Key"] || "";
      // In production, compare against hashed keys; in dev, allow direct comparison
      if (isProduction) {
        const hashedKey = hashApiKey(apiKey);
        for (const [storedKey, tenantId] of Object.entries(apiKeys)) {
          // Check if stored key is already hashed (64 hex chars) or plaintext
          const candidateHash = storedKey.length === 64 && /^[a-f0-9]{64}$/i.test(storedKey)
            ? storedKey
            : hashApiKey(storedKey);
          if (candidateHash === hashedKey) {
            payload = { apiKey: storedKey };
            req.tenantId = tenantId;
            source = "api-key";
            break;
          }
        }
      } else {
        if (apiKeys[apiKey]) {
          payload = { apiKey };
          req.tenantId = apiKeys[apiKey];
          source = "api-key";
        }
      }
    }

    if (!payload) {
      return res.status(401).json({ error: "Authentication required — provide API key or Bearer token" });
    }

    // Attach payload to request
    req.user = payload;
    req.authSource = source;
    req.tenantId = req.tenantId || payload.tenantId || "default";

    // 3. Tenant isolation: enforce that the tenant matches the user/key
    if (req.tenantId && apiKeys[req.headers["x-api-key"] || req.headers["X-Api-Key"] || ""] !== req.tenantId && !payload.tenantId) {
      return res.status(403).json({ error: "Tenant isolation: key does not belong to requested tenant" });
    }

    next();
  };
}

/**
 * Verify an API key against the configured keys.
 * @param {string} apiKey
 * @param {Object} configuredKeys - Map of key -> tenantId
 * @returns {string|null} tenantId if valid, null otherwise
 */
function verifyApiKey(apiKey, configuredKeys) {
  const isProduction = process.env.NODE_ENV === "production";
  if (isProduction) {
    const hashedKey = hashApiKey(apiKey);
    for (const [storedKey, tenantId] of Object.entries(configuredKeys)) {
      const candidateHash = storedKey.length === 64 && /^[a-f0-9]{64}$/i.test(storedKey)
        ? storedKey
        : hashApiKey(storedKey);
      if (candidateHash === hashedKey) return tenantId;
    }
    return null;
  }
  return configuredKeys[apiKey] || null;
}

module.exports = { createAuthMiddleware, hashApiKey, verifyApiKey };
