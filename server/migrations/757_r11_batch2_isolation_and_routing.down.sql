-- Rollback migration 757: R11 Batch 2 (R11-F06 through R11-F10)

DROP TABLE IF EXISTS agentic_human_batch2_usage_ledger;
DROP TABLE IF EXISTS agentic_human_ai_routing_traces_f10;
DROP TABLE IF EXISTS agentic_human_reliability_incidents_f09;
DROP TABLE IF EXISTS agentic_human_core_f08_state_f08;
DROP TABLE IF EXISTS agentic_human_core_f07_state_f07;
DROP TABLE IF EXISTS agentic_human_core_f06_state_f06;
