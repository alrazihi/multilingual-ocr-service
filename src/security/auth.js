/**
 * @fileoverview Central authentication + RBAC bootstrap.
 * Loads API keys and role assignments from environment, creates a shared
 * RoleManager, and exports middleware factories for route adapters.
 * Configuration:
 *   API_KEYS        - comma-separated API keys (dev mode) or key=sha256hex (prod mode)
 *   RBAC_ASSIGNMENTS- comma-separated principalId=role (e.g. "default-key=admin,user1=reviewer")
 *   ALLOW_DEV_AUTH_FALLBACK - "true" enables default-key fallback in dev
 */
const { RoleManager, rbacMiddleware } = require("./rbac");
const { createAuthMiddleware, hashApiKey } = require("../modules/automation/auth");

const DEFAULT_ROLE = "reader";

function parseAssignments(raw) {
  const map = new Map();
  if (!raw) return map;
  for (const entry of raw.split(",")) {
    const [principal, role] = entry.split("=");
    if (principal && role) map.set(principal, role);
  }
  return map;
}

class AuthBootstrap {
  constructor(opts = {}) {
    this.roleManager = new RoleManager();
    this.apiKeys = {}; // apiKey -> tenantId
    this.principalRoles = {}; // principalId -> roleId
    this.devFallback = process.env.ALLOW_DEV_AUTH_FALLBACK === "true";
    this._loadConfig(opts);
  }

  _loadConfig(opts = {}) {
    // Role assignments from env or opts
    if (opts.assignments) {
      this.principalRoles = parseAssignments(opts.assignments);
    } else if (process.env.RBAC_ASSIGNMENTS) {
      this.principalRoles = parseAssignments(process.env.RBAC_ASSIGNMENTS);
    }

    // API keys from opts or env
    if (opts.apiKeys) {
      this.apiKeys = { ...opts.apiKeys };
    } else if (process.env.API_KEYS) {
      for (const entry of process.env.API_KEYS.split(",")) {
        const trimmed = entry.trim();
        if (!trimmed) continue;
        // Support hashed keys: "sha256hex" or plaintext
        if (/^[a-f0-9]{64}$/i.test(trimmed)) {
          // hashed format: key=hash,tenant (not supported in this simple parser)
          continue;
        }
        this.apiKeys[trimmed] = "default";
      }
    }

    // Assign roles to principals
    for (const [principal, roleId] of this.principalRoles) {
      this.roleManager.assignPrincipal(principal, "default", roleId);
    }
  }

  getRoleFor(principalId) {
    return this.principalRoles.get(principalId) || DEFAULT_ROLE;
  }

  /**
   * Create the auth middleware for this bootstrap (validates API keys).
   */
  createAuthMiddleware() {
    // Pass API keys through so auth middleware can validate
    const isProduction = process.env.NODE_ENV === "production";
    const apiKeys = { ...this.apiKeys };
    if (Object.keys(apiKeys).length === 0 && this.devFallback) {
      apiKeys["default-key"] = "default";
    }
    return createAuthMiddleware({ apiKeys });
  }

  /**
   * Create a middleware that, after auth, resolves the principal and applies
   * the configured role (or denies with 403 if principal has no role).
   * Deny-by-default: unknown principals get no permissions.
   */
  createRbac() {
    const self = this;
    return (req, res, next) => {
      // rbacMiddleware attaches req.userRoles based on req.user
      // We need to populate req.user from auth middleware output.
      // The auth middleware sets req.user = { apiKey } or JWT payload.
      // Resolve roles:
      if (req.user) {
        const principalId = req.user.sub || req.user.apiKey || req.user.id;
        // Look up explicit assignment
        if (self.principalRoles.has(principalId)) {
          req.userRoles = [self.roleManager.getRoles(principalId)[0] ? self.principalRoles.get(principalId) : null].filter(Boolean);
          req.checkPermission = (permission) => self.roleManager.hasPermission(principalId, permission, req.tenantId || "default");
        } else {
          // Unknown principal: no permissions (deny-by-default)
          req.userRoles = [];
          req.checkPermission = () => false;
        }
      } else {
        // No auth yet; wait for next middleware (auth will run first)
        // This middleware should run after auth, so if no user, 401.
        return res.status(401).json({ error: "Authentication required" });
      }
      next();
    };
  }
}

const bootstrapCache = new Map();

function getBootstrap(opts = {}) {
  const key = JSON.stringify(opts);
  if (!bootstrapCache.has(key)) {
    bootstrapCache.set(key, new AuthBootstrap(opts));
  }
  return bootstrapCache.get(key);
}

module.exports = { AuthBootstrap, getBootstrap, parseAssignments };