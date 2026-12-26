CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f63_tenant_updated
  ON agentic_human_adversarial_critics_f63 (tenant_id, updated_at DESC);
