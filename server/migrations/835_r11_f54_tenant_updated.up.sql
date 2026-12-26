CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f54_tenant_updated
  ON agentic_human_hybrid_burst_daemons_f54 (tenant_id, updated_at DESC);
