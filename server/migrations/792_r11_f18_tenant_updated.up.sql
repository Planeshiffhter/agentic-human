CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_r11_f18_tenant_updated
  ON agentic_human_security_audit_ledger_f18 (tenant_id, updated_at DESC);
