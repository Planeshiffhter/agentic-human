CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f21_tenant_updated
  ON agentic_human_perf_benchmark_runs_f21 (tenant_id, updated_at DESC);
