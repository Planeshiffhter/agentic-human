CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_batch11_ledger_tenant_created
  ON agentic_human_batch11_usage_ledger (tenant_id, created_at DESC);
