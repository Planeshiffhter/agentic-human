"use client";

import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState } from "react";

interface Batch15Record {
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
  readonly id: "R11-F71" | "R11-F72" | "R11-F73" | "R11-F74" | "R11-F75";
  readonly title: string;
  readonly endpoint: string;
  readonly aliasEndpoint: string;
  readonly slaHint: string;
  readonly defaultPayload: string;
}

const FEATURE_TABS: readonly FeatureTabConfig[] = [
  {
    id: "R11-F71",
    title: "Dependency, CVE & Framework Migrations",
    endpoint: "/api/v2/r11/dep-migration",
    aliasEndpoint:
      "/api/v2/agentic_human/automated-dependency-cve-framework-migration-swarms",
    slaHint: ">85% green upgrade PRs · verified lockfile diff + staged canary PRs",
    defaultPayload: JSON.stringify(
      {
        repoSlug: "Planeshiffhter/agentic-human",
        ecosystem: "pnpm",
        packageName: "next",
        fromVersion: "16.4.0",
        toVersion: "16.4.5",
        cveIds: ["CVE-2026-12345"],
        breakingChange: false,
        stagedCanaryPr: true,
        lockfileDiffVerified: true,
        greenUpgradePrRatePct: 92,
      },
      null,
      2
    ),
  },
  {
    id: "R11-F72",
    title: "R08 Enterprise Chat Swarm Bridge",
    endpoint: "/api/v2/r11/chat-swarm-bridge",
    aliasEndpoint:
      "/api/v2/agentic_human/r08-enterprise-chat-live-swarm-dispatch-bridge",
    slaHint: "<1s R08->R11 spawn · inherited R22 ACL + auto-spec clarifier",
    defaultPayload: JSON.stringify(
      {
        channelId: "eng-prod-alerts",
        messageId: "msg-2026-12-19-001",
        promptText:
          "Investigate elevated latency on checkout API and open a scoped draft PR",
        inheritedAclRoles: ["member", "developer"],
        spawnLatencyMs: 420,
        autoSpecClarifierApplied: false,
      },
      null,
      2
    ),
  },
  {
    id: "R11-F73",
    title: "R40 Plane Bidirectional Epic Sync",
    endpoint: "/api/v2/r11/plane-epic-sync",
    aliasEndpoint:
      "/api/v2/agentic_human/r40-plane-bidirectional-epic-to-swarm-sync",
    slaHint: "<2s bidirectional sync · R22 project scope + reconcile cron",
    defaultPayload: JSON.stringify(
      {
        planeProjectId: "plane-proj-core",
        epicId: "EPIC-42",
        swarmRunId: "swarm-run-9001",
        direction: "bidirectional",
        syncLatencyMs: 650,
        webhookSequence: 12,
        lastReconciledSequence: 11,
        reconcileCronEnabled: true,
      },
      null,
      2
    ),
  },
  {
    id: "R11-F74",
    title: "R03 Event-Driven On-Call Triage",
    endpoint: "/api/v2/r11/oncall-triage",
    aliasEndpoint:
      "/api/v2/agentic_human/r03-event-driven-autonomous-on-call-triage",
    slaHint: "<8min alert->draft PR · draft-PR only + stack-hash dedupe",
    defaultPayload: JSON.stringify(
      {
        alertSource: "sentry",
        serviceName: "api-gateway",
        stackTrace:
          "TypeError: Cannot read properties of undefined at handler (server.ts:42:18)",
        draftPrOnly: true,
        autoDeployRequested: false,
        triageLatencyMs: 145000,
        duplicateAlertCount: 5,
      },
      null,
      2
    ),
  },
  {
    id: "R11-F75",
    title: "R15 Full-Stack E2E Visual Verification",
    endpoint: "/api/v2/r11/visual-e2e",
    aliasEndpoint:
      "/api/v2/agentic_human/r15-full-stack-e2e-browser-visual-verification",
    slaHint: ">90% UI bug catch · ephemeral creds + AXTree assertions",
    defaultPayload: JSON.stringify(
      {
        previewUrl: "https://preview.example.com/r11-prod/batch15",
        routePath: "/r11-prod/batch15",
        ephemeralTestCredsToken: "ephem-tok-sample-verify-01",
        selectorStrategy: "axtree",
        uiBugCatchRatePct: 95,
        assertionsPassed: 24,
        assertionsTotal: 25,
        visualDiffScorePct: 0.4,
      },
      null,
      2
    ),
  },
];

export function Batch15Workbench() {
  const { tabs, initial } = useInstalledTabs(FEATURE_TABS);
  if (!initial) return <UnavailableBatch />;
  return <InstalledWorkbench key={initial.endpoint} tabs={tabs} initial={initial} />;
}

function InstalledWorkbench({ tabs, initial }: {
  readonly tabs: typeof FEATURE_TABS;
  readonly initial: (typeof FEATURE_TABS)[number];
}) {
  const [activeTab, setActiveTab] = useState<FeatureTabConfig>(initial);
  const [records, setRecords] = useState<readonly Batch15Record[]>([]);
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
          records?: Batch15Record[];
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
        record?: Batch15Record;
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

  const handleToggleStatus = async (record: Batch15Record) => {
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
          notes: `Transitioned to ${nextStatus} via Batch15Workbench`,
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

  const handleDelete = async (record: Batch15Record) => {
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
            Batch 15 Workbench (R11-F71–R11-F75)
          </h2>
          <p className="text-sm text-muted-foreground">
            Migrations, R08 Chat Bridge, R40 Plane Sync, R03 On-Call Triage &amp;
            R15 Visual E2E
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
            htmlFor="batch15-payload"
            className="block text-xs font-medium text-muted-foreground"
          >
            Create Payload (JSON)
          </label>
          <textarea
            id="batch15-payload"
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
