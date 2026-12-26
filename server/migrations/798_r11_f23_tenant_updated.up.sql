CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f23_tenant_updated
  ON agentic_human_report_schedules_f23 (tenant_id, updated_at DESC);
