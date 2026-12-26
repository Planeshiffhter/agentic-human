CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f43_tenant_updated
  ON agentic_human_token_budget_breakers_f43 (tenant_id, updated_at DESC);
