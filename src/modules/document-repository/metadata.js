/**
 * @fileoverview Metadata schemas and custom document types.
 * @module modules/document-repository/metadata
 */

/**
 * MetadataSchema definition.
 * Fields with types: string | number | boolean | date | enum | array
 */
class MetadataSchema {
  constructor(data = {}) {
    this.name = data.name || "schema";
    this.id = data.id || data.name;
    this.fields = data.fields || {}; // { fieldName: { type, required, enum?, description? } }
    this.version = data.version || 1;
  }
}

/**
 * DocumentTypeDefinition.
 */
class DocumentType {
  constructor(data = {}) {
    this.id = data.id || `doctype_${Date.now()}`;
    this.name = data.name || data.id;
    this.description = data.description || null;
    this.schemaId = data.schemaId || null; // metadata schema reference
    this.requiredMetadata = data.requiredMetadata || [];
  }
}

const SCHEMA_REGISTRY = new Map();
const TYPE_REGISTRY = new Map();

/**
 * Register a metadata schema.
 * @param {MetadataSchema} schema
 */
function registerSchema(schema) {
  SCHEMA_REGISTRY.set(schema.id, schema);
  return schema;
}

/**
 * Get schema by id.
 */
function getSchema(id) {
  return SCHEMA_REGISTRY.get(id) || null;
}

/**
 * Register a document type.
 */
function registerDocumentType(type) {
  TYPE_REGISTRY.set(type.id, type);
  return type;
}

/**
 * Get document type by id.
 */
function getDocumentType(id) {
  return TYPE_REGISTRY.get(id) || null;
}

/**
 * Validate metadata against a schema.
 * @param {Object} metadata
 * @param {string} schemaId
 * @returns {{valid: boolean, errors: Array}}
 */
function validateMetadata(metadata, schemaId) {
  const schema = getSchema(schemaId);
  if (!schema) return { valid: false, errors: [`Schema ${schemaId} not found`] };
  const errors = [];
  for (const [fieldName, def] of Object.entries(schema.fields)) {
    if (def.required) {
      if (metadata[fieldName] === undefined || metadata[fieldName] === null || metadata[fieldName] === "") {
        errors.push(`Missing required field: ${fieldName}`);
      }
    }
    if (metadata[fieldName] !== undefined) {
      const type = def.type;
      const value = metadata[fieldName];
      if (type === "string" && typeof value !== "string") errors.push(`Field ${fieldName} must be string`);
      if (type === "number" && typeof value !== "number") errors.push(`Field ${fieldName} must be number`);
      if (type === "boolean" && typeof value !== "boolean") errors.push(`Field ${fieldName} must be boolean`);
      if (type === "enum" && def.enum && !def.enum.includes(value)) errors.push(`Field ${fieldName} must be one of ${def.enum.join(",")}`);
    }
  }
  return { valid: errors.length === 0, errors };
}

// Pre-register common schemas
registerSchema(new MetadataSchema({
  id: "default",
  name: "Default",
  fields: {},
}));

// Pre-register custom doc type example
registerDocumentType(new DocumentType({
  id: "invoice",
  name: "Invoice",
  schemaId: "default",
  requiredMetadata: ["title", "docType"],
}));

module.exports = {
  MetadataSchema,
  DocumentType,
  SCHEMA_REGISTRY,
  TYPE_REGISTRY,
  registerSchema,
  registerDocumentType,
  getSchema,
  getDocumentType,
  validateMetadata,
};
