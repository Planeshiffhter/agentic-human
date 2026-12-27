CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_f02_usage_tenant_created
  ON agentic_human_core_f02_usage_ledger (tenant_id, created_at DESC);
