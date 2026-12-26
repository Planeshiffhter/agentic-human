CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f09_tenant_updated
  ON agentic_human_reliability_incidents_f09 (tenant_id, updated_at DESC);
