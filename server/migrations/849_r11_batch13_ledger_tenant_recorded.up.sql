CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_batch13_ledger_tenant_recorded
  ON agentic_human_batch13_usage_ledger (tenant_id, recorded_at DESC);
