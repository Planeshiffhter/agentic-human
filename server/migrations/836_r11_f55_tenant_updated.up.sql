CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f55_tenant_updated
  ON agentic_human_zero_trust_secret_brokers_f55 (tenant_id, updated_at DESC);
