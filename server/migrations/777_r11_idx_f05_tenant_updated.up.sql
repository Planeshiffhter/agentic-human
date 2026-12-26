CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f05_tenant_updated
  ON agentic_human_core_f05_state_f05 (tenant_id, updated_at DESC);
