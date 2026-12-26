CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f11_tenant_updated
  ON agentic_human_telemetry_slo_windows_f11 (tenant_id, updated_at DESC);
