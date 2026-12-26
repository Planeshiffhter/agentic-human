CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f04_tenant_updated
  ON agentic_human_core_f04_state_f04 (tenant_id, updated_at DESC);
