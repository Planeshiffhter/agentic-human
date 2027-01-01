"use client";

import { RebacPanel } from "./rebac-panel";
import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { PairRoom } from "./pair-room";
import { IsolationPanel } from "./isolation-panel";
import { HandoffForm } from "./handoff-form";
import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState } from "react";

type Batch2TabKey = "f06" | "f07" | "f08" | "f09" | "f10";

interface Batch2ApiRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly idempotencyKey: string;
  readonly status: string;
  readonly payload: Record<string, unknown>;
  readonly auditChecksum: string;
  readonly version: number;
  readonly updatedAt: string;
}

interface Batch2ListResponse {
  readonly featureId: string;
  readonly tenantId: string;
  readonly contract?: string;
  readonly degradedMode?: boolean;
  readonly latencyMs?: number;
  readonly records?: readonly Batch2ApiRecord[];
  readonly error?: { readonly code: string; readonly message: string };
}

const TAB_CONFIG: readonly {
  readonly key: Batch2TabKey;
  readonly featureId: string;
  readonly label: string;
  readonly endpoint: string;
  readonly sampleLabel: string;
  readonly buildSampleBody: (label: string) => Record<string, unknown>;
}[] = [
  {
    key: "f06",
    featureId: "R11-F06",
    label: "Cross-Repo Handoff",
    endpoint: "/api/v2/r11/cross-repo-handoff",
    sampleLabel: "handoff-query",
    buildSampleBody: (label) => ({
      sourceRepo: "Planeshiffhter/agentic-human",
      targetRepo: "Planeshiffhter/multica-core",
      queryText: label,
      rankedLists: [
        ["doc-1", "doc-2", "doc-3"],
        ["doc-2", "doc-1", "doc-4"],
      ],
      preFilterBitmaps: [["doc-1", "doc-2", "doc-4"]],
      memoryBudgetMb: 128,
      status: "active",
    }),
  },
  {
    key: "f07",
    featureId: "R11-F07",
    label: "Voice & Screen Pair",
    endpoint: "/api/v2/r11/voice-pair-mode",
    sampleLabel: "pair-session",
    buildSampleBody: () => { throw new Error("Use the consent-based call controls"); },
  },
  {
    key: "f08",
    featureId: "R11-F08",
    label: "Workspace Isolation",
    endpoint: "/api/v2/r11/workspace-isolation",
    sampleLabel: "wasm-sandbox",
    buildSampleBody: (label) => ({
      isolateName: label,
      runtimeKind: "wasm",
      abiVersion: "v2",
      capabilities: ["tenant:kv:read", "tenant:events:emit"],
      cpuQuotaMs: 1000,
      memoryLimitMb: 256,
      lifecycleStage: "execute",
      status: "isolated",
    }),
  },
  {
    key: "f09",
    featureId: "R11-F09",
    label: "R22 ReBAC Isolation",
    endpoint: "/api/v2/r11/rebac-isolation",
    sampleLabel: "doc:prod-spec",
    buildSampleBody: (label) => ({ schemaVersion: 1, object: label, relation: "edit" }),
  },
  {
    key: "f10",
    featureId: "R11-F10",
    label: "R38 AI Router & DLP",
    endpoint: "/api/v2/r11/ai-router-dlp",
    sampleLabel: "Summarize architecture for team@example.com",
    buildSampleBody: (label) => ({
      promptText: label,
      dlpMode: "redact",
      candidates: [
        { modelId: "fast-mini", costPer1kTokensUsd: 0.0005, expectedLatencyMs: 120, qualityScore: 0.78 },
        { modelId: "balanced-pro", costPer1kTokensUsd: 0.003, expectedLatencyMs: 260, qualityScore: 0.94 },
      ],
      weights: { cost: 0.3, latency: 0.3, quality: 0.4 },
      status: "routed",
    }),
  },
];

export function Batch2Workbench() {
  const { tabs, initial } = useInstalledTabs(TAB_CONFIG);
  if (!initial) return <UnavailableBatch />;
  return <InstalledWorkbench key={initial.endpoint} tabs={tabs} initial={initial} />;
}

function InstalledWorkbench({ tabs, initial }: {
  readonly tabs: typeof TAB_CONFIG;
  readonly initial: (typeof TAB_CONFIG)[number];
}) {
  const [activeTab, setActiveTab] = useState<Batch2TabKey>(initial.key);
  const [records, setRecords] = useState<readonly Batch2ApiRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [degradedMode, setDegradedMode] = useState<boolean>(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [inputLabel, setInputLabel] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);

  const currentTab = tabs.find((t) => t.key === activeTab) ?? initial;

  const loadRecords = useCallback(async () => {
    if (currentTab.key === "f08" || currentTab.key === "f09") return;
    setLoading(true);
    setError(null);
    try {
      const res = await workspaceRequest(currentTab.endpoint, {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const data = (await res.json()) as Batch2ListResponse;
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
    if (activeTab !== "f07") void loadRecords();
  }, [activeTab, loadRecords]);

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
        readonly record?: Batch2ApiRecord;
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

  const handleTransitionStatus = async (record: Batch2ApiRecord) => {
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

  const handleDelete = async (record: Batch2ApiRecord) => {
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
      aria-label="R11 Batch 2 Production Workbench"
      className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-6"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div>
          <h1 className="text-xl font-semibold">
            R11 Batch 2 — Isolation, ReBAC &amp; AI Router Workbench
          </h1>
          <p className="text-sm text-muted-foreground">
            Live tenant-isolated CRUD controls for R11-F06 through R11-F10.
          </p>
        </div>
        {activeTab !== "f07" && currentTab.key !== "f08" && currentTab.key !== "f09" && <div className="flex items-center gap-2 text-xs">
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
            <span className="rounded-md bg-muted px-2 py-1 font-mono">
              {latencyMs}ms
            </span>
          )}
        </div>}
      </header>

      <nav aria-label="Batch 2 features" className="flex flex-wrap gap-2">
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

      {activeTab === "f07" ? <PairRoom endpoint={currentTab.endpoint} /> : currentTab.key === "f08" ? <IsolationPanel endpoint={currentTab.endpoint} /> : currentTab.key === "f09" ? <RebacPanel endpoint={currentTab.endpoint} /> : <>
      {activeTab === "f06" && <HandoffForm endpoint={currentTab.endpoint} refresh={loadRecords} />}

      <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
        <label htmlFor="batch2-label-input" className="sr-only">
          Record label or prompt
        </label>
        <input
          id="batch2-label-input"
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
              {activeTab === "f06" && rec.idempotencyKey.startsWith("handoff/") ? (
                <span>{rec.status === "delivered" ? "Verified delivery" : "Retry with the same input to resume"}</span>
              ) : <div className="flex items-center gap-2">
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
              </div>}
            </li>
          ))}
        </ul>
      )}
      </>}
    </section>
  );
}
