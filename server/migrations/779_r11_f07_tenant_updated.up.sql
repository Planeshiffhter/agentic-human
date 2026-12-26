CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f07_tenant_updated
  ON agentic_human_core_f07_state_f07 (tenant_id, updated_at DESC);
