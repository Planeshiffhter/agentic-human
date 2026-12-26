CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f16_tenant_updated
  ON agentic_human_api_key_grants_f16 (tenant_id, updated_at DESC);
