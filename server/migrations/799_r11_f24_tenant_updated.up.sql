CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f24_tenant_updated
  ON agentic_human_document_export_jobs_f24 (tenant_id, updated_at DESC);
