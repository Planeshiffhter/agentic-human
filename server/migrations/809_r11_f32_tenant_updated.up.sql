CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f32_tenant_updated
  ON agentic_human_installed_extensions_f32 (tenant_id, updated_at DESC);
