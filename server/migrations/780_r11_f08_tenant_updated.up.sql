CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f08_tenant_updated
  ON agentic_human_core_f08_state_f08 (tenant_id, updated_at DESC);
