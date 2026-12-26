CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f36_tenant_updated
  ON agentic_human_regional_shard_directory_f36 (tenant_id, updated_at DESC);
