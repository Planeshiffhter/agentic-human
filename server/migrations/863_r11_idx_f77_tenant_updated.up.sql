CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f77_tenant_updated
  ON agentic_human_swarm_marketplace_f77 (tenant_id, updated_at DESC);
