CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f64_tenant_updated
  ON agentic_human_mutation_gates_f64 (tenant_id, updated_at DESC);
