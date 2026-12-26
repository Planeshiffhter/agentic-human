CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f15_tenant_updated
  ON agentic_human_ci_quality_snapshots_f15 (tenant_id, updated_at DESC);
