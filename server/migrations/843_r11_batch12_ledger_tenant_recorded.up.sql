CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_batch12_ledger_tenant_recorded
  ON agentic_human_batch12_usage_ledger (tenant_id, recorded_at DESC);
