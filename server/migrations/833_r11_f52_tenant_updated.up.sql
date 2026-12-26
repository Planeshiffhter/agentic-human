CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f52_tenant_updated
  ON agentic_human_midflight_steers_f52 (tenant_id, updated_at DESC);
