CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f40_tenant_updated
  ON agentic_human_platform_integration_waves_f40 (tenant_id, updated_at DESC);
