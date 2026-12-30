-- Reserved room event rows reuse the tenant policies and idempotency constraint.
CREATE INDEX r11_pair_delivery_due
  ON agentic_human_core_f07_state_f07 (tenant_id, updated_at, id)
  WHERE idempotency_key LIKE 'pair/outbox/%' AND status IN ('pending','leased');
