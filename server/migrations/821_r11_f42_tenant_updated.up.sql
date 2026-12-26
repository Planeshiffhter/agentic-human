CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f42_tenant_updated
  ON agentic_human_speculative_patch_races_f42 (tenant_id, updated_at DESC);
