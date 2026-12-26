CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f59_tenant_updated
  ON agentic_human_stacked_pr_queues_f59 (tenant_id, updated_at DESC);
