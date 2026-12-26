CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_batch3_usage_tenant_feature
  ON agentic_human_batch3_usage_ledger (tenant_id, feature_id, created_at DESC);
