CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f17_tenant_updated
  ON agentic_human_storage_partition_catalog_f17 (tenant_id, updated_at DESC);
