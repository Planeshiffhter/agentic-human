CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f10_tenant_updated
  ON agentic_human_ai_routing_traces_f10 (tenant_id, updated_at DESC);
