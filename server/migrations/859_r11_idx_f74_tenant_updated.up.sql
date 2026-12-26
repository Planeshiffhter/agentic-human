CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f74_tenant_updated
  ON agentic_human_oncall_triages_f74 (tenant_id, updated_at DESC);
