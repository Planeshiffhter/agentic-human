-- Rollback migration 759: R11 Batch 4 (R11-F16 through R11-F20)

DROP TABLE IF EXISTS agentic_human_batch4_usage_ledger;
DROP TABLE IF EXISTS agentic_human_billing_entitlements_f20;
DROP TABLE IF EXISTS agentic_human_onboarding_progress_f19;
DROP TABLE IF EXISTS agentic_human_security_audit_ledger_f18;
DROP TABLE IF EXISTS agentic_human_storage_partition_catalog_f17;
DROP TABLE IF EXISTS agentic_human_api_key_grants_f16;
