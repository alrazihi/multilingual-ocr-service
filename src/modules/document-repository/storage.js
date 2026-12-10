/**
 * @fileoverview Pluggable storage backends for document repository.
 * Supports local filesystem, network shares, Linux mounts, S3-compatible object storage,
 * and enterprise adapters.
 * @module modules/document-repository/storage
 */
const fs = require("fs");
const path = require("path");

/**
 * StorageBackend interface.
 * Every backend implements get/put/list/delete and returns immutable object storage handles.
 */
class StorageBackend {
  constructor(opts = {}) {
    this.type = opts.type || "base";
    this.root = opts.root || "/";
    this.tmpDir = opts.tmpDir || require("os").tmpdir();
  }

  /**
   * Get a document object by key.
   * @param {string} key
   * @returns {Promise<Buffer|Object>}
   */
  async get(key) {
    throw new Error("get not implemented");
  }

  /**
   * Store a document object by key (immutable write — creates new object).
   * @param {string} key
   * @param {Buffer|Object} value
   * @returns {Promise<{etag?: string, size?: number}>}
   */
  async put(key, value) {
    throw new Error("put not implemented");
  }

  /**
   * List objects under a prefix.
   * @param {string} prefix
   * @returns {Promise<Array<{key, size, lastModified?}>>>
   */
  async list(prefix = "") {
    throw new Error("list not implemented");
  }

  /**
   * Delete object by key.
   * @param {string} key
   * @returns {Promise<boolean>}
   */
  async delete(key) {
    throw new Error("delete not implemented");
  }

  /**
   * Check if key exists.
   * @param {string} key
   * @returns {Promise<boolean>}
   */
  async exists(key) {
    throw new Error("exists not implemented");
  }

  /**
   * Compute storage path key for a document.
   * @param {string} tenantId
   * @param {string} docId
   * @param {number} version
   * @returns {string}
   */
  static keyFor(tenantId, docId, version) {
    return `${tenantId}/${docId}/v${version}`;
  }
}

/**
 * Local filesystem backend. Uses a root directory.
 */
class LocalStorageBackend extends StorageBackend {
  constructor(opts = {}) {
    super({ ...opts, type: "local" });
    this.root = opts.root || path.resolve(require("os").tmpdir(), "ocr-repo-local");
    this._ensureRoot();
  }

  _ensureRoot() {
    try {
      fs.mkdirSync(this.root, { recursive: true });
    } catch (e) {
      // ignore if exists
    }
  }

  _fullPath(key) {
    const safeKey = String(key).replace(/\.\./g, "__");
    return path.join(this.root, safeKey);
  }

  async get(key) {
    const fullPath = this._fullPath(key);
    try {
      return fs.readFileSync(fullPath);
    } catch (e) {
      return null;
    }
  }

  async put(key, value) {
    const fullPath = this._fullPath(key);
    const dir = path.dirname(fullPath);
    fs.mkdirSync(dir, { recursive: true });
    const buf = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
    fs.writeFileSync(fullPath, buf);
    return { etag: require("crypto").createHash("md5").update(buf).digest("hex"), size: buf.length };
  }

  async list(prefix = "") {
    const results = [];
    const walk = (dir, relPrefix) => {
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          const relKey = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
          const fullPath = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (relKey.startsWith(prefix) || prefix === "") walk(fullPath, relKey);
          } else {
            if (relKey.startsWith(prefix) || prefix === "") {
              const stat = fs.statSync(fullPath);
              results.push({ key: relKey, size: stat.size, lastModified: stat.mtime });
            }
          }
        }
      } catch (e) { /* ignore */ }
    };
    walk(this.root, "");
    return results;
  }

  async delete(key) {
    const fullPath = this._fullPath(key);
    try {
      fs.unlinkSync(fullPath);
      return true;
    } catch (e) {
      return false;
    }
  }

  async exists(key) {
    try {
      fs.statSync(this._fullPath(key));
      return true;
    } catch (e) {
      return false;
    }
  }
}

/**
 * Windows network share backend. Accepts UNC paths like \\server\share.
 * Falls back to local-style file access via absolute network path.
 */
class NetworkShareStorageBackend extends LocalStorageBackend {
  constructor(opts = {}) {
    super(opts);
    this.type = "network";
    this.root = opts.root || "\\\\localhost\\share";
    // Network shares are file-path accessible on Windows; treat like local.
    this._ensureRoot();
  }
}

/**
 * Linux-mounted storage backend. Accepts Linux mount paths like /mnt/storage.
 */
class LinuxMountStorageBackend extends LocalStorageBackend {
  constructor(opts = {}) {
    super(opts);
    this.type = "linux-mount";
    this.root = opts.root || "/mnt/ocr-storage";
    this._ensureRoot();
  }
}

/**
 * S3-compatible object storage backend.
 * Attempts to use aws-sdk-v3 if present; otherwise raises unsupported error on use.
 * Backend is registered so the architecture supports S3 without requiring the SDK at load time.
 */
class S3StorageBackend extends StorageBackend {
  constructor(opts = {}) {
    super({ ...opts, type: "s3" });
    this.bucket = opts.bucket || null;
    this.region = opts.region || null;
    this.endpoint = opts.endpoint || null;
    this.accessKeyId = opts.accessKeyId || null;
    this.secretAccessKey = opts.secretAccessKey || null;
    this._client = null;
  }

  async _getClient() {
    if (this._client) return this._client;
    try {
      // dynamic require so absence doesn't break module load
      const { S3Client } = require("@aws-sdk/client-s3");
      this._client = new S3Client({
        region: this.region || "us-east-1",
        endpoint: this.endpoint || undefined,
        credentials: this.accessKeyId && this.secretAccessKey
          ? { accessKeyId: this.accessKeyId, secretAccessKey: this.secretAccessKey }
          : undefined,
      });
    } catch (e) {
      throw new Error("S3 backend requires @aws-sdk/client-s3 which is not installed");
    }
    return this._client;
  }

  async get(key) {
    const client = await this._getClient();
    const { GetObjectCommand } = require("@aws-sdk/client-s3");
    try {
      const res = await client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const chunks = [];
      for await (const chunk of res.Body) chunks.push(chunk);
      return Buffer.concat(chunks);
    } catch (e) {
      return null;
    }
  }

  async put(key, value) {
    const client = await this._getClient();
    const { PutObjectCommand } = require("@aws-sdk/client-s3");
    const buf = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
    await client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: buf }));
    return { etag: require("crypto").createHash("md5").update(buf).digest("hex"), size: buf.length };
  }

  async list(prefix = "") {
    const client = await this._getClient();
    const { ListObjectsV2Command } = require("@aws-sdk/client-s3");
    const res = await client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix }));
    return (res.Contents || []).map((o) => ({ key: o.Key, size: o.Size, lastModified: o.LastModified }));
  }

  async delete(key) {
    const client = await this._getClient();
    const { DeleteObjectCommand } = require("@aws-sdk/client-s3");
    try {
      await client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (e) {
      return false;
    }
  }

  async exists(key) {
    return (await this.get(key)) !== null;
  }
}

/**
 * Enterprise storage adapter — abstract base for vendor-specific enterprise storage.
 * Extend this class for proprietary storage integrations.
 */
class EnterpriseStorageBackend extends StorageBackend {
  constructor(opts = {}) {
    super({ ...opts, type: "enterprise" });
    this.vendor = opts.vendor || "unknown";
    this.config = opts.config || {};
  }

  async get(key) {
    throw new Error(`Enterprise storage adapter "${this.vendor}" does not implement get`);
  }

  async put(key, value) {
    throw new Error(`Enterprise storage adapter "${this.vendor}" does not implement put`);
  }

  async list(prefix = "") {
    throw new Error(`Enterprise storage adapter "${this.vendor}" does not implement list`);
  }

  async delete(key) {
    throw new Error(`Enterprise storage adapter "${this.vendor}" does not implement delete`);
  }
}

/**
 * Registry of storage backends.
 * register(type, Ctor)
 * create(type, opts) -> instance
 */
class StorageRegistry {
  constructor() {
    this.backends = new Map();
    this.register("local", LocalStorageBackend);
    this.register("network", NetworkShareStorageBackend);
    this.register("linux-mount", LinuxMountStorageBackend);
    this.register("s3", S3StorageBackend);
    this.register("enterprise", EnterpriseStorageBackend);
  }

  register(type, ctor) {
    this.backends.set(type, ctor);
  }

  create(type, opts = {}) {
    const Ctor = this.backends.get(type);
    if (!Ctor) throw new Error(`Unknown storage backend type: ${type}`);
    return new Ctor(opts);
  }

  listTypes() {
    return Array.from(this.backends.keys());
  }
}

const storageRegistry = new StorageRegistry();

module.exports = {
  StorageBackend,
  LocalStorageBackend,
  NetworkShareStorageBackend,
  LinuxMountStorageBackend,
  S3StorageBackend,
  EnterpriseStorageBackend,
  StorageRegistry,
  storageRegistry,
};
