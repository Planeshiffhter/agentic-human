CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f20_tenant_updated
  ON agentic_human_billing_entitlements_f20 (tenant_id, updated_at DESC);
