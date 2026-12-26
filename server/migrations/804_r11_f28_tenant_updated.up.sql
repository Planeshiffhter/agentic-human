CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f28_tenant_updated
  ON agentic_human_graph_sync_entities_f28 (tenant_id, updated_at DESC);
