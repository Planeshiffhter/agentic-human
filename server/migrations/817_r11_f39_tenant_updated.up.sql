CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f39_tenant_updated
  ON agentic_human_desktop_runtime_manifests_f39 (tenant_id, updated_at DESC);
