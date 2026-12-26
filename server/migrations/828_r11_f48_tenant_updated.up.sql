CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f48_tenant_updated
  ON agentic_human_hermetic_build_caches_f48 (tenant_id, updated_at DESC);
