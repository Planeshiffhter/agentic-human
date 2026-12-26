DROP POLICY IF EXISTS r11_workspace ON agentic_human_core_f01_state_f01;
ALTER TABLE agentic_human_core_f01_state_f01 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_core_f01_state_f01 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_core_f01_state_f01
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_core_f02_state_f02;
ALTER TABLE agentic_human_core_f02_state_f02 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_core_f02_state_f02 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_core_f02_state_f02
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_core_f02_usage_ledger;
ALTER TABLE agentic_human_core_f02_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_core_f02_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_core_f02_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_core_f03_state_f03;
ALTER TABLE agentic_human_core_f03_state_f03 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_core_f03_state_f03 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_core_f03_state_f03
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_core_f04_state_f04;
ALTER TABLE agentic_human_core_f04_state_f04 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_core_f04_state_f04 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_core_f04_state_f04
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_core_f05_state_f05;
ALTER TABLE agentic_human_core_f05_state_f05 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_core_f05_state_f05 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_core_f05_state_f05
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_core_f06_state_f06;
ALTER TABLE agentic_human_core_f06_state_f06 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_core_f06_state_f06 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_core_f06_state_f06
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_core_f07_state_f07;
ALTER TABLE agentic_human_core_f07_state_f07 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_core_f07_state_f07 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_core_f07_state_f07
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_core_f08_state_f08;
ALTER TABLE agentic_human_core_f08_state_f08 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_core_f08_state_f08 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_core_f08_state_f08
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_reliability_incidents_f09;
ALTER TABLE agentic_human_reliability_incidents_f09 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_reliability_incidents_f09 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_reliability_incidents_f09
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_ai_routing_traces_f10;
ALTER TABLE agentic_human_ai_routing_traces_f10 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_ai_routing_traces_f10 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_ai_routing_traces_f10
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch2_usage_ledger;
ALTER TABLE agentic_human_batch2_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch2_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch2_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_telemetry_slo_windows_f11;
ALTER TABLE agentic_human_telemetry_slo_windows_f11 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_telemetry_slo_windows_f11 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_telemetry_slo_windows_f11
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_mcp_tool_invocations_f12;
ALTER TABLE agentic_human_mcp_tool_invocations_f12 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_mcp_tool_invocations_f12 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_mcp_tool_invocations_f12
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_cloudevents_outbox_f13;
ALTER TABLE agentic_human_cloudevents_outbox_f13 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_cloudevents_outbox_f13 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_cloudevents_outbox_f13
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_search_sync_checkpoints_f14;
ALTER TABLE agentic_human_search_sync_checkpoints_f14 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_search_sync_checkpoints_f14 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_search_sync_checkpoints_f14
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_ci_quality_snapshots_f15;
ALTER TABLE agentic_human_ci_quality_snapshots_f15 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_ci_quality_snapshots_f15 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_ci_quality_snapshots_f15
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch3_usage_ledger;
ALTER TABLE agentic_human_batch3_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch3_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch3_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_api_key_grants_f16;
ALTER TABLE agentic_human_api_key_grants_f16 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_api_key_grants_f16 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_api_key_grants_f16
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_storage_partition_catalog_f17;
ALTER TABLE agentic_human_storage_partition_catalog_f17 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_storage_partition_catalog_f17 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_storage_partition_catalog_f17
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_security_audit_ledger_f18;
ALTER TABLE agentic_human_security_audit_ledger_f18 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_security_audit_ledger_f18 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_security_audit_ledger_f18
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_onboarding_progress_f19;
ALTER TABLE agentic_human_onboarding_progress_f19 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_onboarding_progress_f19 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_onboarding_progress_f19
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_billing_entitlements_f20;
ALTER TABLE agentic_human_billing_entitlements_f20 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_billing_entitlements_f20 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_billing_entitlements_f20
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch4_usage_ledger;
ALTER TABLE agentic_human_batch4_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch4_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch4_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_perf_benchmark_runs_f21;
ALTER TABLE agentic_human_perf_benchmark_runs_f21 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_perf_benchmark_runs_f21 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_perf_benchmark_runs_f21
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_collab_crdt_snapshots_f22;
ALTER TABLE agentic_human_collab_crdt_snapshots_f22 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_collab_crdt_snapshots_f22 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_collab_crdt_snapshots_f22
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_report_schedules_f23;
ALTER TABLE agentic_human_report_schedules_f23 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_report_schedules_f23 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_report_schedules_f23
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_document_export_jobs_f24;
ALTER TABLE agentic_human_document_export_jobs_f24 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_document_export_jobs_f24 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_document_export_jobs_f24
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_experiment_assignments_f25;
ALTER TABLE agentic_human_experiment_assignments_f25 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_experiment_assignments_f25 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_experiment_assignments_f25
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch5_usage_ledger;
ALTER TABLE agentic_human_batch5_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch5_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch5_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_comms_delivery_log_f26;
ALTER TABLE agentic_human_comms_delivery_log_f26 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_comms_delivery_log_f26 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_comms_delivery_log_f26
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_enterprise_scim_sync_f27;
ALTER TABLE agentic_human_enterprise_scim_sync_f27 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_enterprise_scim_sync_f27 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_enterprise_scim_sync_f27
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_graph_sync_entities_f28;
ALTER TABLE agentic_human_graph_sync_entities_f28 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_graph_sync_entities_f28 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_graph_sync_entities_f28
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_audio_media_sessions_f29;
ALTER TABLE agentic_human_audio_media_sessions_f29 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_audio_media_sessions_f29 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_audio_media_sessions_f29
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_ocr_extraction_jobs_f30;
ALTER TABLE agentic_human_ocr_extraction_jobs_f30 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_ocr_extraction_jobs_f30 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_ocr_extraction_jobs_f30
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch6_usage_ledger;
ALTER TABLE agentic_human_batch6_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch6_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch6_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_deployment_release_meta_f31;
ALTER TABLE agentic_human_deployment_release_meta_f31 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_deployment_release_meta_f31 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_deployment_release_meta_f31
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_installed_extensions_f32;
ALTER TABLE agentic_human_installed_extensions_f32 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_installed_extensions_f32 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_installed_extensions_f32
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_i18n_override_bundles_f33;
ALTER TABLE agentic_human_i18n_override_bundles_f33 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_i18n_override_bundles_f33 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_i18n_override_bundles_f33
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_mobile_sync_cursors_f34;
ALTER TABLE agentic_human_mobile_sync_cursors_f34 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_mobile_sync_cursors_f34 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_mobile_sync_cursors_f34
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_autonomous_agent_runs_f35;
ALTER TABLE agentic_human_autonomous_agent_runs_f35 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_autonomous_agent_runs_f35 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_autonomous_agent_runs_f35
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch7_usage_ledger;
ALTER TABLE agentic_human_batch7_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch7_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch7_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_regional_shard_directory_f36;
ALTER TABLE agentic_human_regional_shard_directory_f36 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_regional_shard_directory_f36 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_regional_shard_directory_f36
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_ecosystem_federation_links_f37;
ALTER TABLE agentic_human_ecosystem_federation_links_f37 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_ecosystem_federation_links_f37 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_ecosystem_federation_links_f37
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_standalone_web_profiles_f38;
ALTER TABLE agentic_human_standalone_web_profiles_f38 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_standalone_web_profiles_f38 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_standalone_web_profiles_f38
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_desktop_runtime_manifests_f39;
ALTER TABLE agentic_human_desktop_runtime_manifests_f39 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_desktop_runtime_manifests_f39 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_desktop_runtime_manifests_f39
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_platform_integration_waves_f40;
ALTER TABLE agentic_human_platform_integration_waves_f40 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_platform_integration_waves_f40 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_platform_integration_waves_f40
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch8_usage_ledger;
ALTER TABLE agentic_human_batch8_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch8_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch8_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_swarm_model_cascades_f41;
ALTER TABLE agentic_human_swarm_model_cascades_f41 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_swarm_model_cascades_f41 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_swarm_model_cascades_f41
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_speculative_patch_races_f42;
ALTER TABLE agentic_human_speculative_patch_races_f42 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_speculative_patch_races_f42 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_speculative_patch_races_f42
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_token_budget_breakers_f43;
ALTER TABLE agentic_human_token_budget_breakers_f43 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_token_budget_breakers_f43 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_token_budget_breakers_f43
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_firecracker_snapshot_pools_f44;
ALTER TABLE agentic_human_firecracker_snapshot_pools_f44 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_firecracker_snapshot_pools_f44 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_firecracker_snapshot_pools_f44
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_cow_git_worktrees_f45;
ALTER TABLE agentic_human_cow_git_worktrees_f45 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_cow_git_worktrees_f45 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_cow_git_worktrees_f45
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch9_usage_ledger;
ALTER TABLE agentic_human_batch9_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch9_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch9_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_dag_task_decomposers_f46;
ALTER TABLE agentic_human_dag_task_decomposers_f46 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_dag_task_decomposers_f46 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_dag_task_decomposers_f46
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_ephemeral_preview_envs_f47;
ALTER TABLE agentic_human_ephemeral_preview_envs_f47 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_ephemeral_preview_envs_f47 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_ephemeral_preview_envs_f47
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_hermetic_build_caches_f48;
ALTER TABLE agentic_human_hermetic_build_caches_f48 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_hermetic_build_caches_f48 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_hermetic_build_caches_f48
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_yjs_spec_canvases_f49;
ALTER TABLE agentic_human_yjs_spec_canvases_f49 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_yjs_spec_canvases_f49 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_yjs_spec_canvases_f49
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_inline_diff_hunks_f50;
ALTER TABLE agentic_human_inline_diff_hunks_f50 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_inline_diff_hunks_f50 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_inline_diff_hunks_f50
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch10_usage_ledger;
ALTER TABLE agentic_human_batch10_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch10_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch10_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_agent_terminal_panes_f51;
ALTER TABLE agentic_human_agent_terminal_panes_f51 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_agent_terminal_panes_f51 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_agent_terminal_panes_f51
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_midflight_steers_f52;
ALTER TABLE agentic_human_midflight_steers_f52 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_midflight_steers_f52 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_midflight_steers_f52
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_war_room_sessions_f53;
ALTER TABLE agentic_human_war_room_sessions_f53 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_war_room_sessions_f53 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_war_room_sessions_f53
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_hybrid_burst_daemons_f54;
ALTER TABLE agentic_human_hybrid_burst_daemons_f54 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_hybrid_burst_daemons_f54 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_hybrid_burst_daemons_f54
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_zero_trust_secret_brokers_f55;
ALTER TABLE agentic_human_zero_trust_secret_brokers_f55 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_zero_trust_secret_brokers_f55 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_zero_trust_secret_brokers_f55
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch11_usage_ledger;
ALTER TABLE agentic_human_batch11_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch11_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch11_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_sandbox_egress_firewalls_f56;
ALTER TABLE agentic_human_sandbox_egress_firewalls_f56 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_sandbox_egress_firewalls_f56 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_sandbox_egress_firewalls_f56
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_sovereign_k8s_runners_f57;
ALTER TABLE agentic_human_sovereign_k8s_runners_f57 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_sovereign_k8s_runners_f57 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_sovereign_k8s_runners_f57
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_ast_conflict_resolvers_f58;
ALTER TABLE agentic_human_ast_conflict_resolvers_f58 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_ast_conflict_resolvers_f58 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_ast_conflict_resolvers_f58
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_stacked_pr_queues_f59;
ALTER TABLE agentic_human_stacked_pr_queues_f59 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_stacked_pr_queues_f59 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_stacked_pr_queues_f59
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_cross_repo_refactors_f60;
ALTER TABLE agentic_human_cross_repo_refactors_f60 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_cross_repo_refactors_f60 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_cross_repo_refactors_f60
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch12_usage_ledger;
ALTER TABLE agentic_human_batch12_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch12_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch12_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_pr_review_remediations_f61;
ALTER TABLE agentic_human_pr_review_remediations_f61 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_pr_review_remediations_f61 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_pr_review_remediations_f61
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_codebase_arch_maps_f62;
ALTER TABLE agentic_human_codebase_arch_maps_f62 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_codebase_arch_maps_f62 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_codebase_arch_maps_f62
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_adversarial_critics_f63;
ALTER TABLE agentic_human_adversarial_critics_f63 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_adversarial_critics_f63 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_adversarial_critics_f63
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_mutation_gates_f64;
ALTER TABLE agentic_human_mutation_gates_f64 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_mutation_gates_f64 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_mutation_gates_f64
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_deterministic_replays_f65;
ALTER TABLE agentic_human_deterministic_replays_f65 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_deterministic_replays_f65 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_deterministic_replays_f65
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch13_usage_ledger;
ALTER TABLE agentic_human_batch13_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch13_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch13_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_formal_verifications_f66;
ALTER TABLE agentic_human_formal_verifications_f66 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_formal_verifications_f66 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_formal_verifications_f66
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_swebench_evals_f67;
ALTER TABLE agentic_human_swebench_evals_f67 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_swebench_evals_f67 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_swebench_evals_f67
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_git_fabrics_f68;
ALTER TABLE agentic_human_git_fabrics_f68 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_git_fabrics_f68 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_git_fabrics_f68
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_ai_provenances_f69;
ALTER TABLE agentic_human_ai_provenances_f69 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_ai_provenances_f69 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_ai_provenances_f69
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_rebac_path_policies_f70;
ALTER TABLE agentic_human_rebac_path_policies_f70 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_rebac_path_policies_f70 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_rebac_path_policies_f70
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch14_usage_ledger;
ALTER TABLE agentic_human_batch14_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch14_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch14_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_dep_migrations_f71;
ALTER TABLE agentic_human_dep_migrations_f71 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_dep_migrations_f71 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_dep_migrations_f71
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_chat_swarm_bridges_f72;
ALTER TABLE agentic_human_chat_swarm_bridges_f72 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_chat_swarm_bridges_f72 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_chat_swarm_bridges_f72
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_plane_epic_syncs_f73;
ALTER TABLE agentic_human_plane_epic_syncs_f73 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_plane_epic_syncs_f73 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_plane_epic_syncs_f73
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_oncall_triages_f74;
ALTER TABLE agentic_human_oncall_triages_f74 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_oncall_triages_f74 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_oncall_triages_f74
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_visual_e2es_f75;
ALTER TABLE agentic_human_visual_e2es_f75 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_visual_e2es_f75 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_visual_e2es_f75
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch15_usage_ledger;
ALTER TABLE agentic_human_batch15_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch15_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch15_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_finops_velocity_f76;
ALTER TABLE agentic_human_finops_velocity_f76 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_finops_velocity_f76 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_finops_velocity_f76
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_swarm_marketplace_f77;
ALTER TABLE agentic_human_swarm_marketplace_f77 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_swarm_marketplace_f77 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_swarm_marketplace_f77
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_oss_bounty_swarms_f78;
ALTER TABLE agentic_human_oss_bounty_swarms_f78 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_oss_bounty_swarms_f78 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_oss_bounty_swarms_f78
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_openweight_economics_f79;
ALTER TABLE agentic_human_openweight_economics_f79 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_openweight_economics_f79 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_openweight_economics_f79
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_autonomous_nl_exec_f80;
ALTER TABLE agentic_human_autonomous_nl_exec_f80 ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_autonomous_nl_exec_f80 FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_autonomous_nl_exec_f80
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
DROP POLICY IF EXISTS r11_workspace ON agentic_human_batch16_usage_ledger;
ALTER TABLE agentic_human_batch16_usage_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE agentic_human_batch16_usage_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY r11_workspace ON agentic_human_batch16_usage_ledger
  USING (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('r11.workspace_id', true), ''));
