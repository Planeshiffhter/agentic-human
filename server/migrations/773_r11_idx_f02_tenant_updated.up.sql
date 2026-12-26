CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f02_tenant_updated
  ON agentic_human_core_f02_state_f02 (tenant_id, updated_at DESC);
