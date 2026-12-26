CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f62_tenant_updated
  ON agentic_human_codebase_arch_maps_f62 (tenant_id, updated_at DESC);
