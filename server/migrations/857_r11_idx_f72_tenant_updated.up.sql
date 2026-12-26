CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f72_tenant_updated
  ON agentic_human_chat_swarm_bridges_f72 (tenant_id, updated_at DESC);
