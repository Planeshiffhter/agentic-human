CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f30_tenant_updated
  ON agentic_human_ocr_extraction_jobs_f30 (tenant_id, updated_at DESC);
