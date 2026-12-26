CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f50_tenant_updated
  ON agentic_human_inline_diff_hunks_f50 (tenant_id, updated_at DESC);
