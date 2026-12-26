CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f31_tenant_updated
  ON agentic_human_deployment_release_meta_f31 (tenant_id, updated_at DESC);
