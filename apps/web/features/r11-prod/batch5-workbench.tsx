"use client";

import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { EdgePanel } from "./edge-panel";
import { workspaceRequest } from "./workspace-request";

import { getCurrentWsId } from "@multica/core/platform";
import { useCallback, useEffect, useRef, useState } from "react";

type Batch5TabKey = "f21" | "f22" | "f23" | "f24" | "f25";

interface Batch5ApiRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly idempotencyKey: string;
  readonly status: string;
  readonly payload: Record<string, unknown>;
  readonly auditChecksum: string;
  readonly version: number;
  readonly updatedAt: string;
}

interface Batch5ListResponse {
  readonly featureId: string;
  readonly tenantId: string;
  readonly degradedMode?: boolean;
  readonly latencyMs?: number;
  readonly records?: readonly Batch5ApiRecord[];
  readonly error?: { readonly code: string; readonly message: string };
}

const TAB_CONFIG: readonly {
  readonly key: Batch5TabKey;
  readonly featureId: string;
  readonly label: string;
  readonly endpoint: string;
  readonly sampleLabel: string;
  readonly buildSampleBody?: (label: string) => Record<string, unknown>;
}[] = [
  {
    key: "f21",
    featureId: "R11-F21",
    label: "Edge Caching Perf",
    endpoint: "/api/v2/r11/edge-perf",
    sampleLabel: "edge-bench-01",

  },
  {
    key: "f22",
    featureId: "R11-F22",
    label: "CRDT Multiplayer",
    endpoint: "/api/v2/r11/crdt-multiplayer",
    sampleLabel: "spec-doc-01",
    buildSampleBody: (label) => ({
      documentId: label,
      localClock: { "node-a": 4, "node-b": 2 },
      remoteClock: { "node-a": 3, "node-b": 7 },
      activeEditors: 5,
    }),
  },
  {
    key: "f23",
    featureId: "R11-F23",
    label: "BI Embed Tokens",
    endpoint: "/api/v2/r11/bi-embed",
    sampleLabel: "exec-kpi-dash",
    buildSampleBody: (label) => ({
      dashboardId: label,
      viewerScope: "executive",
      ttlSeconds: 900,
    }),
  },
  {
    key: "f24",
    featureId: "R11-F24",
    label: "PDF Report Export",
    endpoint: "/api/v2/r11/pdf-export",
    sampleLabel: "Q4 Executive Summary",
    buildSampleBody: (label) => ({
      reportTitle: label,
      brandName: "Kestrel R11",
      sections: [{ heading: "Overview", body: "Verified metrics snapshot." }],
    }),
  },
  {
    key: "f25",
    featureId: "R11-F25",
    label: "Feature Flags",
    endpoint: "/api/v2/r11/feature-flags",
    sampleLabel: "new-swarm-ui",
    buildSampleBody: (label) => ({
      schemaVersion: 1,
      flagKey: label,
    }),
  },
];

export function Batch5Workbench() {
  const { tabs, initial } = useInstalledTabs(TAB_CONFIG);
  if (!initial) return <UnavailableBatch />;
  return <InstalledWorkbench key={initial.endpoint} tabs={tabs} initial={initial} />;
}

function InstalledWorkbench({ tabs, initial }: {
  readonly tabs: typeof TAB_CONFIG;
  readonly initial: (typeof TAB_CONFIG)[number];
}) {
  const [activeTab, setActiveTab] = useState<Batch5TabKey>(initial.key);
  const currentTab = tabs.find((t) => t.key === activeTab) ?? initial;
  return (
    <>
      <nav aria-label="Batch 5 features" className="flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            aria-pressed={tab.key === activeTab}
            onClick={() => {
              setActiveTab(tab.key);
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
      {currentTab.key === "f21" ? (
        <EdgePanel endpoint={currentTab.endpoint} />
      ) : (
        <RecordPanel key={currentTab.key} currentTab={currentTab} />
      )}
    </>
  );
}

function RecordPanel({ currentTab }: { currentTab: (typeof TAB_CONFIG)[number] }) {
  const [records, setRecords] = useState<readonly Batch5ApiRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [degradedMode, setDegradedMode] = useState<boolean>(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [inputLabel, setInputLabel] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);

  const pendingFlag = useRef<{ scope: string; key: string } | null>(null);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await workspaceRequest(currentTab.endpoint, {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const data = (await res.json()) as Batch5ListResponse;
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
  }, [currentTab.endpoint]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  const handleCreate = async () => {
    if (!currentTab.buildSampleBody) return;
    const label = inputLabel.trim() || currentTab.sampleLabel;
    setSubmitting(true);
    setError(null);
    setStatusMessage(null);
    try {
      const body = JSON.stringify(currentTab.buildSampleBody(label));
      const signedFlag = currentTab.key === "f25";
      let key = `ui-${currentTab.key}-${Date.now()}`;
      if (signedFlag) {
        const scope = JSON.stringify([getCurrentWsId(), body]);
        if (pendingFlag.current?.scope !== scope) {
          pendingFlag.current = { scope, key: `ui-f25-${crypto.randomUUID()}` };
        }
        key = pendingFlag.current.key;
      }
      const res = await workspaceRequest(currentTab.endpoint, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": key,
        },
        body,
      });
      // Keep the key if the response was lost. A definitive rejection ends this attempt.
      if (signedFlag && res.status >= 400 && res.status < 500) pendingFlag.current = null;
      const data = (await res.json()) as {
        readonly record?: Batch5ApiRecord;
        readonly error?: { readonly message: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? `Create failed (${res.status})`);
        return;
      }
      pendingFlag.current = null;
      setInputLabel("");
      setStatusMessage(`Created ${currentTab.featureId} record ${data.record?.id ?? ""}`);
      await loadRecords();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create record");
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransitionStatus = async (record: Batch5ApiRecord) => {
    setError(null);
    setStatusMessage(null);
    const nextStatus = record.status === "synced" ? "active" : "synced";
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

  const handleDelete = async (record: Batch5ApiRecord) => {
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
      aria-label="R11 Batch 5 Production Workbench"
      className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-6"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div>
          <h1 className="text-xl font-semibold">
            R11 Batch 5 — Perf, CRDT, BI Embed, PDF &amp; Flags Workbench
          </h1>
          <p className="text-sm text-muted-foreground">
            Live tenant-isolated CRUD controls for R11-F21 through R11-F25.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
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
        </div>
      </header>



      <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
        <label htmlFor="batch5-label-input" className="sr-only">
          Record name or flag key
        </label>
        <input
          id="batch5-label-input"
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
              {currentTab.key === "f25" && rec.idempotencyKey.startsWith("r16/") ? (
                <span>Signed revision {String(rec.payload.ruleRevision)} · {String(rec.payload.assignedVariant)}</span>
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
    </section>
  );
}
