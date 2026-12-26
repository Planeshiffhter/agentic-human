CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f19_tenant_updated
  ON agentic_human_onboarding_progress_f19 (tenant_id, updated_at DESC);
