CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f14_tenant_updated
  ON agentic_human_search_sync_checkpoints_f14 (tenant_id, updated_at DESC);
