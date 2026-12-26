CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f51_tenant_updated
  ON agentic_human_agent_terminal_panes_f51 (tenant_id, updated_at DESC);
