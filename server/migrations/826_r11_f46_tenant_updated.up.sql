CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f46_tenant_updated
  ON agentic_human_dag_task_decomposers_f46 (tenant_id, updated_at DESC);
