CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f78_tenant_updated
  ON agentic_human_oss_bounty_swarms_f78 (tenant_id, updated_at DESC);
