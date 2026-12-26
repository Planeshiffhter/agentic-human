CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f35_tenant_updated
  ON agentic_human_autonomous_agent_runs_f35 (tenant_id, updated_at DESC);
