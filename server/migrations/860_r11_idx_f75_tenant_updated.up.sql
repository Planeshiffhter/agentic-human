CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f75_tenant_updated
  ON agentic_human_visual_e2es_f75 (tenant_id, updated_at DESC);
