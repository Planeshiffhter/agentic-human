"use client";

import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState } from "react";

interface Batch16Record {
  readonly id: string;
  readonly tenantId: string;
  readonly idempotencyKey: string;
  readonly status: string;
  readonly payloadJson: Record<string, unknown>;
  readonly auditChecksum: string;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface FeatureTabConfig {
  readonly id: "R11-F76" | "R11-F77" | "R11-F78" | "R11-F79" | "R11-F80";
  readonly title: string;
  readonly endpoint: string;
  readonly aliasEndpoint: string;
  readonly slaHint: string;
  readonly defaultPayload: string;
}

const FEATURE_TABS: readonly FeatureTabConfig[] = [
  {
    id: "R11-F76",
    title: "Team Velocity & Cost-Per-Merged-PR FinOps",
    endpoint: "/api/v2/r11/finops-velocity",
    aliasEndpoint:
      "/api/v2/agentic_human/team-engineering-velocity-cost-per-merged-pr-finops",
    slaHint: "Exact $/merged PR · anti-LOC-gaming revert-rate guard (<=10%)",
    defaultPayload: JSON.stringify(
      {
        orgSlug: "acme-eng",
        periodLabel: "2026-W51",
        mergedPrCount: 120,
        revertedPrCount: 3,
        totalSpendUsd: 18.0,
        baselineProprietaryCostPerPrUsd: 2.5,
      },
      null,
      2
    ),
  },
  {
    id: "R11-F77",
    title: "Self-Hosted Swarm Marketplace & Agent SDK",
    endpoint: "/api/v2/r11/swarm-marketplace",
    aliasEndpoint:
      "/api/v2/agentic_human/self-hosted-swarm-marketplace-custom-agent-sdk",
    slaHint: ">50 typed agent packs · signed bundles + Firecracker-only exec",
    defaultPayload: JSON.stringify(
      {
        packSlug: "pg-dba-optimizer-pack",
        domain: "dba",
        sdkVersion: "1.4.0",
        executionRuntime: "firecracker",
        bundleSha256:
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        catalogPackCount: 54,
      },
      null,
      2
    ),
  },
  {
    id: "R11-F78",
    title: "Cross-Org Federated OSS Bounty Swarm",
    endpoint: "/api/v2/r11/oss-bounty-swarm",
    aliasEndpoint:
      "/api/v2/agentic_human/cross-org-federated-open-source-bounty-swarm",
    slaHint: "<24h upstream CVE PR · clean-room fork + strict repo guidelines",
    defaultPayload: JSON.stringify(
      {
        upstreamRepo: "oss-org/critical-parser",
        cveId: "CVE-2026-99001",
        federatedOrgs: ["acme-corp", "globex-labs"],
        cleanRoomForkIsolated: true,
        repoGuidelinesPassed: true,
        turnaroundMs: 14_400_000,
        bountyUsd: 5000,
      },
      null,
      2
    ),
  },
  {
    id: "R11-F79",
    title: "Open-Weight AI Model Research & Unit Economics",
    endpoint: "/api/v2/r11/openweight-economics",
    aliasEndpoint:
      "/api/v2/agentic_human/open-weight-ai-model-research-unit-economics",
    slaHint: "Apache-2.0/MIT only · blocks quarantined traps · 90%+ gross margin",
    defaultPayload: JSON.stringify(
      {
        modelName: "Qwen3-Coder-30B-A3B-Instruct",
        weightLicense: "Apache-2.0",
        gpuTier: "L40S",
        cachedInputTokens: 120000,
        outputTokens: 12000,
        blendedCostPerPrUsd: 0.15,
        proprietaryBaselineUsd: 2.5,
      },
      null,
      2
    ),
  },
  {
    id: "R11-F80",
    title: "Autonomous Natural-Language AI Execution",
    endpoint: "/api/v2/r11/autonomous-nl-exec",
    aliasEndpoint:
      "/api/v2/agentic_human/autonomous-natural-language-ai-execution",
    slaHint: "multica-mcp · max_concurrent_agents<=5 · daemon_sandbox + HITL",
    defaultPayload: JSON.stringify(
      {
        customerPersona: "staff_eng",
        naturalLanguagePrompt:
          "Co-edit this RFC with 2 engineers and a security agent; flag auth flaws inline.",
        mcpTools: [
          "spawn_crdt_room",
          "assign_agent_task",
          "propose_doc_patch",
        ],
        maxConcurrentAgents: 3,
        daemonSandbox: true,
        hitlApprovalRequired: true,
        roomTokenCapUsd: 5,
      },
      null,
      2
    ),
  },
];

export function Batch16Workbench() {
  const { tabs, initial } = useInstalledTabs(FEATURE_TABS);
  if (!initial) return <UnavailableBatch />;
  return <InstalledWorkbench key={initial.endpoint} tabs={tabs} initial={initial} />;
}

function InstalledWorkbench({ tabs, initial }: {
  readonly tabs: typeof FEATURE_TABS;
  readonly initial: (typeof FEATURE_TABS)[number];
}) {
  const [activeTab, setActiveTab] = useState<FeatureTabConfig>(initial);
  const [records, setRecords] = useState<readonly Batch16Record[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [payloadDraft, setPayloadDraft] = useState(
    initial.defaultPayload
  );
  const [healthState, setHealthState] = useState<"healthy" | "degraded">(
    "healthy"
  );

  const authHeaders = useCallback(
    () => ({
      "Content-Type": "application/json",
    }),
    []
  );

  const loadRecords = useCallback(
    async (tab: FeatureTabConfig) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await workspaceRequest(tab.endpoint, {
          method: "GET",
          headers: authHeaders(),
        });
        const data = (await res.json()) as {
          records?: Batch16Record[];
          error?: { message?: string };
        };
        if (!res.ok) {
          setHealthState("degraded");
          setErrorMsg(data.error?.message ?? `Failed to load ${tab.id}`);
          setRecords([]);
          return;
        }
        setHealthState("healthy");
        setRecords(data.records ?? []);
      } catch (err) {
        setHealthState("degraded");
        setErrorMsg(
          err instanceof Error ? err.message : "Network error loading records"
        );
        setRecords([]);
      } finally {
        setLoading(false);
      }
    },
    [authHeaders]
  );

  useEffect(() => {
    void loadRecords(activeTab);
  }, [activeTab, loadRecords]);

  const handleSelectTab = (tab: FeatureTabConfig) => {
    setActiveTab(tab);
    setPayloadDraft(tab.defaultPayload);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleCreate = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(payloadDraft);
    } catch {
      setErrorMsg("Payload must be valid JSON");
      return;
    }

    try {
      const res = await workspaceRequest(activeTab.endpoint, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify(parsed),
      });
      const data = (await res.json()) as {
        replayed?: boolean;
        record?: Batch16Record;
        error?: { message?: string };
      };
      if (!res.ok) {
        setErrorMsg(data.error?.message ?? `Create failed (${res.status})`);
        return;
      }
      setSuccessMsg(
        data.replayed
          ? `${activeTab.id} idempotent replay confirmed`
          : `${activeTab.id} record created (${data.record?.id ?? "ok"})`
      );
      await loadRecords(activeTab);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Create request failed");
    }
  };

  const handleToggleStatus = async (record: Batch16Record) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    const nextStatus = record.status === "paused" ? "active" : "paused";
    try {
      const res = await workspaceRequest(activeTab.endpoint, {
        method: "PATCH",
        headers: authHeaders(),
        body: JSON.stringify({
          id: record.id,
          expectedVersion: record.version,
          status: nextStatus,
          notes: `Transitioned to ${nextStatus} via Batch16Workbench`,
        }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setErrorMsg(data.error?.message ?? `Update failed (${res.status})`);
        return;
      }
      setSuccessMsg(`Updated ${record.id} to ${nextStatus}`);
      await loadRecords(activeTab);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Update request failed");
    }
  };

  const handleDelete = async (record: Batch16Record) => {
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await workspaceRequest(
        `${activeTab.endpoint}?id=${encodeURIComponent(record.id)}`,
        {
          method: "DELETE",
          headers: authHeaders(),
        }
      );
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setErrorMsg(data.error?.message ?? `Delete failed (${res.status})`);
        return;
      }
      setSuccessMsg(`Deleted ${record.id}`);
      await loadRecords(activeTab);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Delete request failed");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">
            Batch 16 Workbench (R11-F76–R11-F80)
          </h2>
          <p className="text-sm text-muted-foreground">
            FinOps Velocity, Swarm Marketplace SDK, OSS Bounty Swarm, Open-Weight
            Economics &amp; Autonomous NL Execution
          </p>
        </div>
        <span
          className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-medium ${
            healthState === "healthy"
              ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
              : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
          }`}
        >
          {healthState === "healthy" ? "Healthy" : "Degraded"}
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => handleSelectTab(tab)}
            className={`rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
              activeTab.id === tab.id
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background text-foreground hover:bg-muted"
            }`}
          >
            {tab.id}
          </button>
        ))}
      </div>

      <div className="rounded-lg border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-foreground">
              {activeTab.id}: {activeTab.title}
            </h3>
            <p className="text-xs text-muted-foreground">
              {activeTab.slaHint}
            </p>
          </div>
          <code className="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
            {activeTab.endpoint}
          </code>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="batch16-payload"
            className="block text-xs font-medium text-muted-foreground"
          >
            Create Payload (JSON)
          </label>
          <textarea
            id="batch16-payload"
            rows={8}
            value={payloadDraft}
            onChange={(e) => setPayloadDraft(e.target.value)}
            className="w-full rounded-md border border-input bg-background p-3 font-mono text-xs text-foreground"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCreate()}
              className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
            >
              Submit {activeTab.id}
            </button>
            <button
              type="button"
              onClick={() => void loadRecords(activeTab)}
              className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-foreground"
            >
              Refresh
            </button>
          </div>
        </div>

        {errorMsg ? (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {errorMsg}
          </div>
        ) : null}

        {successMsg ? (
          <div
            role="status"
            className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300"
          >
            {successMsg}
          </div>
        ) : null}

        {loading ? (
          <p className="text-sm text-muted-foreground">Loading records...</p>
        ) : records.length === 0 ? (
          <div className="rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            No {activeTab.id} records found for this workspace yet.
          </div>
        ) : (
          <div className="space-y-2">
            {records.map((rec) => (
              <div
                key={rec.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-background p-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-medium text-foreground">
                      {rec.id}
                    </span>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {rec.status}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      v{rec.version}
                    </span>
                  </div>
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    checksum: {rec.auditChecksum.slice(0, 16)}...
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggleStatus(rec)}
                    className="rounded-md border border-border px-2.5 py-1 text-xs font-medium text-foreground"
                  >
                    {rec.status === "paused" ? "Resume" : "Pause"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(rec)}
                    className="rounded-md border border-destructive/40 px-2.5 py-1 text-xs font-medium text-destructive"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
