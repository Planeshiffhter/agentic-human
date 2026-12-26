CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f57_tenant_updated
  ON agentic_human_sovereign_k8s_runners_f57 (tenant_id, updated_at DESC);
