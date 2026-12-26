CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_batch10_ledger_tenant_created
  ON agentic_human_batch10_usage_ledger (tenant_id, created_at DESC);
