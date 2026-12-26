CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_batch8_usage_tenant_feature
  ON agentic_human_batch8_usage_ledger (tenant_id, feature_id, created_at DESC);
