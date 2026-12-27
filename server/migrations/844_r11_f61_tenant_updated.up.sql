CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f61_tenant_updated
  ON agentic_human_pr_review_remediations_f61 (tenant_id, updated_at DESC);
