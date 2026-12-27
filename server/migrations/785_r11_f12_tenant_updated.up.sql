CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f12_tenant_updated
  ON agentic_human_mcp_tool_invocations_f12 (tenant_id, updated_at DESC);
