"use client";

import { TelemetryPanel } from "./telemetry-panel";
import { ReleaseReport } from "./release-report";
import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState } from "react";

type Batch3TabKey = "f11" | "f12" | "f13" | "f14" | "f15";

interface Batch3ApiRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly idempotencyKey: string;
  readonly status: string;
  readonly payload: Record<string, unknown>;
  readonly auditChecksum: string;
  readonly version: number;
  readonly updatedAt: string;
}

interface Batch3ListResponse {
  readonly featureId: string;
  readonly tenantId: string;
  readonly degradedMode?: boolean;
  readonly latencyMs?: number;
  readonly records?: readonly Batch3ApiRecord[];
  readonly error?: { readonly code: string; readonly message: string };
}

const TAB_CONFIG: readonly {
  readonly key: Batch3TabKey;
  readonly featureId: string;
  readonly label: string;
  readonly endpoint: string;
  readonly sampleLabel: string;
  readonly buildSampleBody: (label: string) => Record<string, unknown>;
}[] = [
  {
    key: "f11",
    featureId: "R11-F11",
    label: "Telemetry SLO",
    endpoint: "/api/v2/r11/telemetry-slo",
    sampleLabel: "trace-slo-001",
    buildSampleBody: (label) => ({
      traceId: label,
      serviceName: "agentic-human-api",
      latencyMs: 320,
      sloLatencyThresholdMs: 250,
      isError: false,
      costUsd: 0.12,
      headSampleRate: 0.1,
    }),
  },
  {
    key: "f12",
    featureId: "R11-F12",
    label: "MCP Gateway",
    endpoint: "/api/v2/r11/mcp-gateway",
    sampleLabel: "deploy_preview",
    buildSampleBody: (label) => ({
      toolName: label,
      requiredParams: ["env"],
      params: { env: "staging" },
      requiresHumanApproval: true,
      approvalDecision: "pending_approval",
    }),
  },
  {
    key: "f13",
    featureId: "R11-F13",
    label: "CloudEvents Outbox",
    endpoint: "/api/v2/r11/cloudevents-bridge",
    sampleLabel: "wf-sync-001",
    buildSampleBody: (label) => ({
      workflowId: label,
      eventType: "com.kestrel.r11.workflow.triggered.v1",
      eventData: { source: "ui" },
      partitionCount: 16,
      retryAttempt: 0,
    }),
  },
  {
    key: "f14",
    featureId: "R11-F14",
    label: "Hybrid Search",
    endpoint: "/api/v2/r11/hybrid-search",
    sampleLabel: "vector clock sync",
    buildSampleBody: (label) => ({
      queryText: label,
      queryVector: [0.9, 0.1, 0.4],
      documents: [
        { id: "doc-a", text: "vector clock sync hub", vector: [0.85, 0.15, 0.35] },
        { id: "doc-b", text: "billing ledger invoice", vector: [0.05, 0.9, 0.1] },
      ],
      topK: 5,
    }),
  },
  {
    key: "f15",
    featureId: "R11-F15",
    label: "CI Quality Gate",
    endpoint: "/api/v2/r11/ci-quality",
    sampleLabel: "", buildSampleBody: () => ({}),
  },
];

export function Batch3Workbench() {
  const { tabs, initial } = useInstalledTabs(TAB_CONFIG);
  if (!initial) return <UnavailableBatch />;
  return <InstalledWorkbench key={initial.endpoint} tabs={tabs} initial={initial} />;
}

function InstalledWorkbench({ tabs, initial }: {
  readonly tabs: typeof TAB_CONFIG;
  readonly initial: (typeof TAB_CONFIG)[number];
}) {
  const [activeTab, setActiveTab] = useState<Batch3TabKey>(initial.key);
  const [records, setRecords] = useState<readonly Batch3ApiRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [degradedMode, setDegradedMode] = useState<boolean>(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [inputLabel, setInputLabel] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);

  const currentTab = tabs.find((t) => t.key === activeTab) ?? initial;

  const loadRecords = useCallback(async () => {
    if (currentTab.key === "f11" || currentTab.key === "f15") return;
    setLoading(true);
    setError(null);
    try {
      const res = await workspaceRequest(currentTab.endpoint, {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const data = (await res.json()) as Batch3ListResponse;
      if (!res.ok) {
        setError(data.error?.message ?? `Request failed (${res.status})`);
        setRecords([]);
        return;
      }
      setRecords(data.records ?? []);
      setDegradedMode(Boolean(data.degradedMode));
      setLatencyMs(typeof data.latencyMs === "number" ? data.latencyMs : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load records");
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }, [currentTab.endpoint, currentTab.key]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  const handleCreate = async () => {
    const label = inputLabel.trim() || currentTab.sampleLabel;
    setSubmitting(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await workspaceRequest(currentTab.endpoint, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `ui-${currentTab.key}-${Date.now()}`,
        },
        body: JSON.stringify(currentTab.buildSampleBody(label)),
      });
      const data = (await res.json()) as {
        readonly record?: Batch3ApiRecord;
        readonly error?: { readonly message: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? `Create failed (${res.status})`);
        return;
      }
      setInputLabel("");
      setStatusMessage(`Created ${currentTab.featureId} record ${data.record?.id ?? ""}`);
      await loadRecords();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create record");
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransitionStatus = async (record: Batch3ApiRecord) => {
    setError(null);
    setStatusMessage(null);
    const nextStatus = record.status === "completed" ? "active" : "completed";
    try {
      const res = await workspaceRequest(currentTab.endpoint, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: record.id,
          expectedVersion: record.version,
          status: nextStatus,
          payloadPatch: { updatedViaUi: true },
        }),
      });
      const data = (await res.json()) as {
        readonly error?: { readonly message: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? `Update failed (${res.status})`);
        return;
      }
      setStatusMessage(`Updated ${record.id} to ${nextStatus}`);
      await loadRecords();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update record");
    }
  };

  const handleDelete = async (record: Batch3ApiRecord) => {
    setError(null);
    setStatusMessage(null);
    try {
      const res = await workspaceRequest(currentTab.endpoint, {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: record.id }),
      });
      const data = (await res.json()) as {
        readonly error?: { readonly message: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? `Delete failed (${res.status})`);
        return;
      }
      setStatusMessage(`Deleted ${record.id} (usage ledger preserved)`);
      await loadRecords();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete record");
    }
  };

  return (
    <section
      aria-label="R11 Batch 3 Production Workbench"
      className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-6"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div>
          <h1 className="text-xl font-semibold">
            R11 Batch 3 — Telemetry, MCP, CloudEvents &amp; CI Workbench
          </h1>
          <p className="text-sm text-muted-foreground">
            Workspace telemetry, integration checks and release reports.
          </p>
        </div>
        {currentTab.key !== "f11" && currentTab.key !== "f15" && <div className="flex items-center gap-2 text-xs">
          <span
            data-testid="health-badge"
            className={
              degradedMode
                ? "rounded-md bg-amber-100 px-2 py-1 font-medium text-amber-900"
                : "rounded-md bg-emerald-100 px-2 py-1 font-medium text-emerald-900"
            }
          >
            {degradedMode ? "Degraded Fallback Active" : "Healthy"}
          </span>
          {latencyMs !== null && (
            <span className="rounded-md bg-muted px-2 py-1 font-mono">{latencyMs}ms</span>
          )}
        </div>}
      </header>

      <nav aria-label="Batch 3 features" className="flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            aria-pressed={tab.key === activeTab}
            onClick={() => {
              setActiveTab(tab.key);
              setStatusMessage(null);
            }}
            className={
              tab.key === activeTab
                ? "rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
                : "rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted"
            }
          >
            {tab.featureId}: {tab.label}
          </button>
        ))}
      </nav>

      {currentTab.key === "f11" ? <TelemetryPanel endpoint={currentTab.endpoint} /> : currentTab.key === "f15" ? <ReleaseReport title="CI quality" endpoint={currentTab.endpoint}
        instructions="Use scripts/r11-quality.mjs with the Vitest, contract, isolation and load files. All tests must pass in under 8 minutes. p95 must be at most 250 ms and errors at most 1%." /> : <>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
        <label htmlFor="batch3-label-input" className="sr-only">
          Record label or query
        </label>
        <input
          id="batch3-label-input"
          type="text"
          value={inputLabel}
          onChange={(e) => setInputLabel(e.target.value)}
          placeholder={`Enter ${currentTab.featureId} input (${currentTab.sampleLabel})`}
          className="min-w-64 flex-1 rounded-md border px-3 py-1.5 text-sm"
        />
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleCreate()}
          className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {submitting ? "Saving..." : `Create ${currentTab.featureId}`}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900"
        >
          {error}
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900"
        >
          {statusMessage}
        </div>
      )}

      {loading ? (
        <div role="status" className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          Loading {currentTab.featureId} records...
        </div>
      ) : records.length === 0 ? (
        <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          No {currentTab.featureId} records found for this tenant yet.
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {records.map((rec) => (
            <li
              key={rec.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
            >
              <div className="flex flex-col gap-0.5">
                <span className="font-mono text-xs font-semibold">{rec.id}</span>
                <span className="text-xs text-muted-foreground">
                  Status: {rec.status} | v{rec.version} | Checksum: {rec.auditChecksum.slice(0, 12)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleTransitionStatus(rec)}
                  className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted"
                >
                  Toggle Status
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(rec)}
                  className="rounded-md border border-red-300 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      </>}
    </section>
  );
}
