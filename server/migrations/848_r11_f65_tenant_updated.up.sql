CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f65_tenant_updated
  ON agentic_human_deterministic_replays_f65 (tenant_id, updated_at DESC);
