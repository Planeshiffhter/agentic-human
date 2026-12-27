CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f27_tenant_updated
  ON agentic_human_enterprise_scim_sync_f27 (tenant_id, updated_at DESC);
