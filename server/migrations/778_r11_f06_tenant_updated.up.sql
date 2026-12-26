CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f06_tenant_updated
  ON agentic_human_core_f06_state_f06 (tenant_id, updated_at DESC);
