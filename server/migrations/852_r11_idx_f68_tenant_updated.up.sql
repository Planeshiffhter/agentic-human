CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f68_tenant_updated
  ON agentic_human_git_fabrics_f68 (tenant_id, updated_at DESC);
