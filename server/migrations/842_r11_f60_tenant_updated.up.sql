CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f60_tenant_updated
  ON agentic_human_cross_repo_refactors_f60 (tenant_id, updated_at DESC);
