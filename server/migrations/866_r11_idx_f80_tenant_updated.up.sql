CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f80_tenant_updated
  ON agentic_human_autonomous_nl_exec_f80 (tenant_id, updated_at DESC);
