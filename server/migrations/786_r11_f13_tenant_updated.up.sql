CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f13_tenant_updated
  ON agentic_human_cloudevents_outbox_f13 (tenant_id, updated_at DESC);
