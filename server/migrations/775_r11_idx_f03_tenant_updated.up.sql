CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f03_tenant_updated
  ON agentic_human_core_f03_state_f03 (tenant_id, updated_at DESC);
