CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_batch16_usage_ledger_tenant
  ON agentic_human_batch16_usage_ledger (tenant_id, feature_id, created_at DESC);
