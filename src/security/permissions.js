/**
 * @fileoverview Central permission constants for RBAC.
 * Permissions are strings; each route declares required permissions.
 */

// Document permissions
const DOC_READ = "document:read";
const DOC_WRITE = "document:write";
const DOC_DELETE = "document:delete";
const DOC_DOWNLOAD = "document:download";
const DOC_METADATA = "document:metadata";
const DOC_ARCHIVE = "document:archive";
const DOC_RETAIN = "document:retain";
const DOC_HOLD = "document:hold";

// Review permissions
const REVIEW_READ = "review:read";
const REVIEW_ASSIGN = "review:assign";
const REVIEW_EDIT = "review:edit";
const REVIEW_APPROVE = "review:approve";
const REVIEW_REJECT = "review:reject";

module.exports = {
  // Document permissions
  DOC_READ, DOC_WRITE, DOC_DELETE, DOC_DOWNLOAD, DOC_METADATA,
  DOC_ARCHIVE, DOC_RETAIN, DOC_HOLD,
  // Review permissions
  REVIEW_READ, REVIEW_ASSIGN, REVIEW_EDIT, REVIEW_APPROVE, REVIEW_REJECT,
  // Combined guards: each route lists its required permission(s)
  documentRead: [DOC_READ],
  documentWrite: [DOC_WRITE],
  documentDelete: [DOC_DELETE],
  documentDownload: [DOC_DOWNLOAD],
  documentMetadata: [DOC_METADATA],
  documentArchive: [DOC_ARCHIVE],
  reviewRead: [REVIEW_READ],
  reviewAssign: [REVIEW_ASSIGN],
  reviewEdit: [REVIEW_EDIT],
  reviewApprove: [REVIEW_APPROVE],
  reviewReject: [REVIEW_REJECT],
};
