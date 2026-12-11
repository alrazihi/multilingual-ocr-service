-- ============================================================================
-- 02-indexes.sql
-- ============================================================================

-- Tenant isolation indexes
CREATE INDEX IF NOT EXISTS idx_tenants_root_path ON tenants(root_path);
CREATE INDEX IF NOT EXISTS idx_tenants_active ON tenants(is_active);

-- Document indexes
CREATE INDEX IF NOT EXISTS idx_documents_tenant ON documents(tenant_id);
CREATE INDEX IF NOT EXISTS idx_documents_folder ON documents(folder_id);
CREATE INDEX IF NOT EXISTS idx_documents_parent ON documents(parent_id);
CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);
CREATE INDEX IF NOT EXISTS idx_documents_ocr_status ON documents(ocr_status);
CREATE INDEX IF NOT EXISTS idx_documents_doc_type ON documents(doc_type);
CREATE INDEX IF NOT EXISTS idx_documents_tenant_status ON documents(tenant_id, status);

-- Full-text search (PostgreSQL tsvector)
CREATE INDEX IF NOT EXISTS idx_documents_extracted_text ON documents USING GIN (to_tsvector('english', extracted_text));

-- Audit indexes
CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_tenant ON audit_log(tenant_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_document ON audit_log(document_id);

-- Access control indexes
CREATE INDEX IF NOT EXISTS idx_access_control_principal ON access_control_entries(principal_id, principal_type);
CREATE INDEX IF NOT EXISTS idx_access_control_document ON access_control_entries(document_id);

-- Legal hold indexes
CREATE INDEX IF NOT EXISTS idx_legal_holds_status ON legal_holds(status);
CREATE INDEX IF NOT EXISTS idx_legal_hold_docs_doc ON legal_hold_documents(document_id);
CREATE INDEX IF NOT EXISTS idx_legal_hold_docs_hold ON legal_hold_documents(hold_id);

-- Retention policy indexes
CREATE INDEX IF NOT EXISTS idx_retention_policies_action ON retention_policies(action);
CREATE INDEX IF NOT EXISTS idx_storage_objects_tenant ON storage_objects(tenant_id);
CREATE INDEX IF NOT EXISTS idx_storage_objects_doc ON storage_objects(document_id);

-- OCR jobs indexes
CREATE INDEX IF NOT EXISTS idx_ocr_jobs_status ON ocr_jobs(status);
CREATE INDEX IF NOT EXISTS idx_ocr_jobs_doc ON ocr_jobs(document_id);
CREATE INDEX IF NOT EXISTS idx_ocr_jobs_tenant ON ocr_jobs(tenant_id);

-- Pipeline executions indexes
CREATE INDEX IF NOT EXISTS idx_pipeline_executions_status ON pipeline_executions(status);
CREATE INDEX IF NOT EXISTS idx_pipeline_executions_tenant ON pipeline_executions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_pipeline_executions_created ON pipeline_executions(created_at DESC);

-- Metadata schema indexes
CREATE INDEX IF NOT EXISTS idx_metadata_schemas_name ON metadata_schemas(name);

-- Document type indexes
CREATE INDEX IF NOT EXISTS idx_document_types_name ON document_types(name);
