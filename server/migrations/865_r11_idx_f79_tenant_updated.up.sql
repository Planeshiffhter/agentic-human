CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f79_tenant_updated
  ON agentic_human_openweight_economics_f79 (tenant_id, updated_at DESC);
