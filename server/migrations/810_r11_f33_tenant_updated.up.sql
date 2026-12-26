CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f33_tenant_updated
  ON agentic_human_i18n_override_bundles_f33 (tenant_id, updated_at DESC);
