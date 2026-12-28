CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f26_tenant_updated
  ON agentic_human_comms_delivery_log_f26 (tenant_id, updated_at DESC);
