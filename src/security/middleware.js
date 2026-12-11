/**
 * @fileoverview Shared middleware helpers for auth + RBAC enforcement.
 * Exports factory functions that adapters use to protect routes.
 */
const { createAuthMiddleware, hashApiKey, verifyApiKey } = require("../modules/automation/auth");
const { RoleManager, requirePermission, requireAnyPermission } = require("./rbac");
const perms = require("./permissions");

// Singleton RoleManager with role assignments from env
const roleManager = new RoleManager();
const isProduction = process.env.NODE_ENV === "production";
const allowDevFallback = process.env.ALLOW_DEV_AUTH_FALLBACK === "true";
const devApiKeys = {};

// Load API keys from env
if (process.env.API_KEYS) {
  for (const entry of process.env.API_KEYS.split(",")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    devApiKeys[trimmed] = "default";
  }
}

// Load role assignments from env (comma-separated "principalId=role")
if (process.env.RBAC_ASSIGNMENTS) {
  for (const entry of process.env.RBAC_ASSIGNMENTS.split(",")) {
    const [principal, role] = entry.trim().split("=");
    if (principal && role) {
      roleManager.assignPrincipal(principal, "default", role);
    }
  }
}

// Deny-by-default: principals only get permissions via explicit RBAC_ASSIGNMENTS.
// Development fallback (non-production + ALLOW_DEV_AUTH_FALLBACK=true) may grant
// a configured DEV_FALLBACK_ROLE if set; otherwise ports deny-by-default.
// Never implicitly grant "admin".
function ensurePrincipalHasRole(principalId) {
  const fastPath = roleManager.getRoles(principalId);
  if (fastPath.length > 0) {
    return;
  }
  if (!isProduction && allowDevFallback) {
    const fallbackRole = process.env.DEV_FALLBACK_ROLE || "";
    if (fallbackRole) {
      roleManager.assignPrincipal(principalId, "default", fallbackRole);
      console.warn(`WARNING: Applying development fallback role "${fallbackRole}" to principal ${principalId} via ALLOW_DEV_AUTH_FALLBACK.`);
    }
    // No fallback role configured: principal has no permissions (deny-by-default).
  }
  // In production with no assignment: principal has no permissions (deny-by-default)
}

/**
 * Creates the authentication middleware (API key or JWT validation).
 * In production, requires API_KEYS or configured keys; fails fast if missing.
 * In dev, allows ALLOW_DEV_AUTH_FALLBACK=true to use default-key.
 */
function createSharedAuthMiddleware() {
  const apiKeys = { ...devApiKeys };
  // Production: if no keys, throw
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
  return createAuthMiddleware({ apiKeys });
}

/**
 * Middleware that runs AFTER authMiddleware to attach RBAC checks.
 * Resolves principal's roles from RoleManager and sets req.checkPermission/requirePermission.
 */
function rbacMiddleware() {
  return (req, res, next) => {
    const principalId = req.user?.sub || req.user?.apiKey || req.user?.id;
    if (!principalId) {
      return res.status(401).json({ error: "Authentication required" });
    }
    // Ensure principal has a role (dev fallback or explicit)
    ensurePrincipalHasRole(principalId);
    req.userRoles = roleManager.getRoles(principalId);
    req.checkPermission = (permission) => roleManager.hasPermission(principalId, permission, req.tenantId || "default");
    req.requirePermission = (permission) => {
      if (!req.checkPermission(permission)) {
        return res.status(403).json({ error: `Insufficient permission: ${permission}`, required: permission });
      }
      return null;
    };
    next();
  };
}

/**
 * Creates a route guard middleware that requires the given permission(s).
 * Usage: router.get("/path", authMiddleware, rbacMiddleware(), requirePerm("document:read"), handler)
 * @param {string|string[]} permissions
 */
function requirePerm(permissions) {
  const perms = Array.isArray(permissions) ? permissions : [permissions];
  return requireAnyPermission(roleManager, perms);
}

/**
 * Creates middleware for a specific permission (single).
 * Usage: router.get("/path", authMiddleware, rbacMiddleware(), requireDocRead, handler)
 */
const requireDocRead = requirePerm(perms.DOC_READ);
const requireDocWrite = requirePerm(perms.DOC_WRITE);
const requireDocDelete = requirePerm(perms.DOC_DELETE);
const requireDocDownload = requirePerm(perms.DOC_DOWNLOAD);
const requireDocMetadata = requirePerm(perms.DOC_METADATA);
const requireReviewRead = requirePerm(perms.REVIEW_READ);
const requireReviewAssign = requirePerm(perms.REVIEW_ASSIGN);
const requireReviewEdit = requirePerm(perms.REVIEW_EDIT);
const requireReviewApprove = requirePerm(perms.REVIEW_APPROVE);
const requireReviewReject = requirePerm(perms.REVIEW_REJECT);

// Export the singleton roleManager for tests/setup
module.exports = {
  createSharedAuthMiddleware,
  rbacMiddleware,
  requirePerm,
  requireDocRead,
  requireDocWrite,
  requireDocDelete,
  requireDocDownload,
  requireDocMetadata,
  requireReviewRead,
  requireReviewAssign,
  requireReviewEdit,
  requireReviewApprove,
  requireReviewReject,
  roleManager,
  perms,
};