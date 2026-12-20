-- Down migration 769: R11 Batch 14 (R11-F66..R11-F70)
DROP TABLE IF EXISTS agentic_human_batch14_usage_ledger;
DROP TABLE IF EXISTS agentic_human_rebac_path_policies_f70;
DROP TABLE IF EXISTS agentic_human_ai_provenances_f69;
DROP TABLE IF EXISTS agentic_human_git_fabrics_f68;
DROP TABLE IF EXISTS agentic_human_swebench_evals_f67;
DROP TABLE IF EXISTS agentic_human_formal_verifications_f66;
