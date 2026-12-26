CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f34_tenant_updated
  ON agentic_human_mobile_sync_cursors_f34 (tenant_id, updated_at DESC);
