CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f38_tenant_updated
  ON agentic_human_standalone_web_profiles_f38 (tenant_id, updated_at DESC);
