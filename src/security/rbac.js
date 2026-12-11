const crypto = require("crypto");

/**
 * Secret Management
 * Loads secrets from env vars at startup. No secrets in files.
 * Supports rotation via versioned keys: SECRET_ENCRYPTION_KEY_v2, etc.
 */
class SecretManager {
  constructor(opts = {}) {
    this.keys = new Map(); // keyId -> buffer
    this.defaultKeyId = opts.defaultKeyId || "v1";
    this._loadKeys(opts);
  }

  _loadKeys(opts) {
    const rawKeys = process.env.SECRET_ENCRYPTION_KEYS || process.env.ENCRYPTION_KEYS || "";
    // Format: "v1:abc123,v2:def456"
    for (const pair of rawKeys.split(",")) {
      const [id, key] = pair.trim().split(":");
      if (id && key) {
        try {
          this.keys.set(id, Buffer.from(key, "hex"));
        } catch (e) {
          console.warn(`Skipping invalid secret key ${id}: ${e.message}`);
        }
      }
    }

    // Fallback: single key from env
    if (this.keys.size === 0 && process.env.ENCRYPTION_KEY) {
      this.keys.set(this.defaultKeyId, Buffer.from(process.env.ENCRYPTION_KEY, "hex"));
    }

    if (this.keys.size === 0) {
      const isProduction = process.env.NODE_ENV === "production";
      if (isProduction) {
        throw new Error("Production requires ENCRYPTION_KEY or SECRET_ENCRYPTION_KEYS. Set encryption keys in environment.");
      }
      // Generate an ephemeral key (data will NOT survive restarts)
      this.keys.set(this.defaultKeyId, crypto.randomBytes(32));
      console.warn("WARNING: No ENCRYPTION_KEY configured — using ephemeral key. Restart will make encrypted data unrecoverable.");
    }
  }

  getKey(keyId) {
    const id = keyId || this.defaultKeyId;
    const key = this.keys.get(id);
    if (!key) throw new Error(`Secret key ${id} not found`);
    return key;
  }

  encrypt(plaintext, keyId) {
    const key = this.getKey(keyId);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    const out = Buffer.concat([iv, tag, ciphertext]);
    return `${keyId}:${out.toString("base64")}`;
  }

  decrypt(ciphertextWithKeyId) {
    const parts = ciphertextWithKeyId.split(":");
    const keyId = parts[0];
    const data = Buffer.from(parts.slice(1).join(":"), "base64");
    const key = this.getKey(keyId);
    const iv = data.subarray(0, 12);
    const tag = data.subarray(12, 28);
    const ciphertext = data.subarray(28);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  }
}

/**
 * Role-Based Access Control
 * Roles are granted access to resources based on tenant-scoped memberships.
 * Permissions: document:read, document:write, document:delete, document:download,
 * document:metadata, document:archive, document:retain, document:hold,
 * review:read, review:assign, review:edit, review:approve, review:reject,
 * pipeline:create, pipeline:execute, tenant:manage, webhook:manage, system:admin
 */
class RoleManager {
  constructor(opts = {}) {
    // role -> set of permissions
    this.rolePermissions = new Map();
    // principalId -> array of { tenantId, roleId }
    this.principalRoles = new Map();
    this._initDefaults();
  }

  _initDefaults() {
    // Guest - minimal read access
    this.addRole("guest", ["document:read"]);
    // Reader - read-only document access
    this.addRole("reader", ["document:read", "document:download"]);
    // Writer - read/write document access
    this.addRole("writer", ["document:read", "document:write", "document:download", "document:metadata"]);
    // Reviewer - can review documents
    this.addRole("reviewer", ["document:read", "document:write", "document:download", "document:metadata", "review:read", "review:edit"]);
    // Approver - can approve/reject reviews
    this.addRole("approver", ["document:read", "document:download", "review:read", "review:approve", "review:reject"]);
    // Editor - full document management
    this.addRole("editor", ["document:read", "document:write", "document:download", "document:metadata", "document:delete", "document:archive"]);
    // Admin - all permissions
    this.addRole("admin", [
      "document:read", "document:write", "document:delete", "document:download", "document:metadata",
      "document:archive", "document:retain", "document:hold",
      "review:read", "review:assign", "review:edit", "review:approve", "review:reject",
      "pipeline:create", "pipeline:execute", "tenant:manage",
      "webhook:manage", "system:admin",
    ]);
    // Operator - document and pipeline operations
    this.addRole("operator", [
      "document:read", "document:write", "document:download", "document:metadata",
      "pipeline:execute", "tenant:manage",
    ]);
  }

  addRole(roleId, permissions) {
    this.rolePermissions.set(roleId, new Set(permissions));
  }

  assignPrincipal(principalId, tenantId, roleId) {
    if (!this.principalRoles.has(principalId)) this.principalRoles.set(principalId, []);
    const roles = this.principalRoles.get(principalId);
    roles.push({ tenantId, roleId });
  }

  hasPermission(principalId, permission, tenantId) {
    const roles = this.principalRoles.get(principalId) || [];
    for (const r of roles) {
      if ((!tenantId || r.tenantId === tenantId) && this.rolePermissions.get(r.roleId)?.has(permission)) {
        return true;
      }
    }
    return false;
  }

  hasPermissions(principalId, permissions, tenantId) {
    return permissions.every((p) => this.hasPermission(principalId, p, tenantId));
  }

  getRoles(principalId) {
    return this.principalRoles.get(principalId) || [];
  }
}

/**
 * Express RBAC middleware factory
 * @param {RoleManager} roleManager
 */
function rbacMiddleware(roleManager) {
  return (req, res, next) => {
    const principalId = req.user?.sub || req.user?.apiKey || req.user?.id;
    req.userRoles = principalId ? roleManager.getRoles(principalId) : [];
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
 * Create a permission check middleware for a specific permission.
 * @param {RoleManager} roleManager
 * @param {string} permission
 */
function requirePermission(roleManager, permission) {
  return (req, res, next) => {
    const principalId = req.user?.sub || req.user?.apiKey || req.user?.id;
    if (!principalId) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!roleManager.hasPermission(principalId, permission, req.tenantId || "default")) {
      return res.status(403).json({ error: `Insufficient permission: ${permission}`, required: permission });
    }
    next();
  };
}

/**
 * Create a permission check middleware that allows any of the given permissions.
 * @param {RoleManager} roleManager
 * @param {string[]} permissions
 */
function requireAnyPermission(roleManager, permissions) {
  return (req, res, next) => {
    const principalId = req.user?.sub || req.user?.apiKey || req.user?.id;
    if (!principalId) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (!roleManager.hasPermissions(principalId, permissions, req.tenantId || "default")) {
      return res.status(403).json({ error: `Insufficient permission: one of [${permissions.join(", ")}] required`, required: permissions });
    }
    next();
  };
}

module.exports = { SecretManager, RoleManager, rbacMiddleware, requirePermission, requireAnyPermission };
