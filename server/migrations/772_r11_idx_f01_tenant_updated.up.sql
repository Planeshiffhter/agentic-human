CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f01_tenant_updated
  ON agentic_human_core_f01_state_f01 (tenant_id, updated_at DESC);
