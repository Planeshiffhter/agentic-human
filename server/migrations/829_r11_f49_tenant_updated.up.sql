CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f49_tenant_updated
  ON agentic_human_yjs_spec_canvases_f49 (tenant_id, updated_at DESC);
