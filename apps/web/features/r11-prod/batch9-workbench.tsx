"use client";

import { ReleaseReport } from "./release-report";
import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState } from "react";
import type { Batch9FeatureKey, Batch9Record } from "@/lib/r11/batch9/repository";

interface FeatureTabMeta {
  readonly key: Batch9FeatureKey;
  readonly featureId: string;
  readonly title: string;
  readonly endpoint: string;
  readonly aliasEndpoint: string;
  readonly defaultPayload: Record<string, unknown>;
}

const BATCH9_TABS: readonly FeatureTabMeta[] = [
  {
    key: "f41",
    featureId: "R11-F41",
    title: "Swarm Model Cascade",
    endpoint: "/api/v2/r11/model-cascade",
    aliasEndpoint: "/api/v2/agentic_human/complexity-aware-swarm-model-cascade",
    defaultPayload: {
      taskKind: "unit_test",
      complexityScore: 0.25,
      priorTestFailed: false,
      baselineCostUsd: 1.0,
      cascadeCostUsd: 0.32,
    },
  },
  {
    key: "f42",
    featureId: "R11-F42",
    title: "Speculative Patch Racing",
    endpoint: "/api/v2/r11/patch-racing",
    aliasEndpoint: "/api/v2/agentic_human/speculative-parallel-patch-racing",
    defaultPayload: {},
  },
  {
    key: "f43",
    featureId: "R11-F43",
    title: "Token-Budget Breaker & Loop Killer",
    endpoint: "/api/v2/r11/budget-breaker",
    aliasEndpoint: "/api/v2/agentic_human/token-budget-circuit-breakers-loop-killer",
    defaultPayload: {
      runId: "swarm-run-901",
      spendUsd: 4.2,
      hardCapUsd: 10,
      consecutiveIdenticalCalls: 1,
      checkpointCursor: "ckpt-14",
    },
  },
  {
    key: "f44",
    featureId: "R11-F44",
    title: "Firecracker MicroVM Pool",
    endpoint: "/api/v2/r11/firecracker-pool",
    aliasEndpoint: "/api/v2/agentic_human/sub-second-firecracker-microvm-snapshot-pool",
    defaultPayload: {
      poolName: "prod-kvm-ts-pool",
      baseImageTag: "ubuntu-24.04-node22-v4",
      warmSnapshots: 12,
      targetWarmSnapshots: 10,
      restoreLatencyMs: 215,
      snapshotAgeHours: 5,
    },
  },
  {
    key: "f45",
    featureId: "R11-F45",
    title: "CoW Git Worktree Multiplexer",
    endpoint: "/api/v2/r11/worktree-mux",
    aliasEndpoint: "/api/v2/agentic_human/copy-on-write-git-worktree-swarm-multiplexer",
    defaultPayload: {
      repoSlug: "Planeshiffhter/agentic-human",
      agentId: "agent-worker-04",
      branchName: "swarm/fix-45",
      jailRootPath: "/srv/jails/agent-worker-04",
      cowFilesystem: "btrfs",
      spawnLatencyMs: 74,
    },
  },
];

type LoadStatus = "loading" | "ready" | "error" | "degraded";

export function Batch9Workbench() {
  const { tabs, initial } = useInstalledTabs(BATCH9_TABS);
  if (!initial) return <UnavailableBatch />;
  return <InstalledWorkbench key={initial.endpoint} tabs={tabs} initial={initial} />;
}

function InstalledWorkbench({ tabs, initial }: {
  readonly tabs: typeof BATCH9_TABS;
  readonly initial: (typeof BATCH9_TABS)[number];
}) {
  const [activeKey, setActiveKey] = useState<Batch9FeatureKey>(initial.key);
  const [records, setRecords] = useState<readonly Batch9Record[]>([]);
  const [loadStatus, setLoadStatus] = useState<LoadStatus>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [payloadText, setPayloadText] = useState<string>(() =>
    JSON.stringify(initial.defaultPayload ?? {}, null, 2)
  );
  const [submitting, setSubmitting] = useState(false);

  const activeTab = tabs.find((t) => t.key === activeKey) ?? initial;

  const fetchRecords = useCallback(async (endpoint: string) => {
    setLoadStatus("loading");
    setErrorMessage(null);
    try {
      const res = await workspaceRequest(endpoint, {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        setLoadStatus(res.status === 503 || res.status === 429 ? "degraded" : "error");
        setErrorMessage(body.message ?? `Request failed with status ${res.status}`);
        setRecords([]);
        return;
      }
      const data = (await res.json()) as { records?: Batch9Record[] };
      setRecords(Array.isArray(data.records) ? data.records : []);
      setLoadStatus("ready");
    } catch (err) {
      setLoadStatus("error");
      setErrorMessage(err instanceof Error ? err.message : "Network error loading records");
      setRecords([]);
    }
  }, []);

  useEffect(() => {
    if (activeTab.featureId === "R11-F42") return;
    setPayloadText(JSON.stringify(activeTab.defaultPayload, null, 2));
    setSuccessMessage(null);
    void fetchRecords(activeTab.endpoint);
  }, [activeTab, fetchRecords]);

  async function handleCreate() {
    setSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const parsed = JSON.parse(payloadText) as Record<string, unknown>;
      const res = await workspaceRequest(activeTab.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `${activeTab.key}-${Date.now()}`,
        },
        body: JSON.stringify(parsed),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        record?: Batch9Record;
      };
      if (!res.ok) {
        setErrorMessage(data.message ?? `Create failed (${res.status})`);
        return;
      }
      setSuccessMessage(`Created ${activeTab.featureId} record ${data.record?.id ?? ""}`.trim());
      await fetchRecords(activeTab.endpoint);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Invalid JSON payload");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBumpStatus(record: Batch9Record) {
    setErrorMessage(null);
    setSuccessMessage(null);
    const res = await workspaceRequest(activeTab.endpoint, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: record.id,
        expectedVersion: record.version,
        status: record.status === "verified" ? "active" : "verified",
        payloadPatch: { lastVerifiedAt: new Date().toISOString() },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      setErrorMessage(data.message ?? `Update failed (${res.status})`);
      return;
    }
    setSuccessMessage(`Updated ${record.id} to v${record.version + 1}`);
    await fetchRecords(activeTab.endpoint);
  }

  async function handleDelete(record: Batch9Record) {
    setErrorMessage(null);
    setSuccessMessage(null);
    const res = await workspaceRequest(activeTab.endpoint, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: record.id }),
    });
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) {
      setErrorMessage(data.message ?? `Delete failed (${res.status})`);
      return;
    }
    setSuccessMessage(`Deleted ${record.id}`);
    await fetchRecords(activeTab.endpoint);
  }

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 pb-10">
      <header className="flex flex-col gap-1 border-b pb-4">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">
            Batch 9 Production Workbench (R11-F41–R11-F45)
          </h1>
          <span
            data-testid="batch9-health-badge"
            className="rounded-full border px-2.5 py-0.5 text-xs font-medium"
          >
            {loadStatus === "ready"
              ? "Healthy"
              : loadStatus === "degraded"
                ? "Degraded"
                : loadStatus === "loading"
                  ? "Loading"
                  : "Error"}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          Authenticated PostgreSQL CRUD for Model Cascade, Speculative Patch Racing, Token-Budget
          Breakers, Firecracker Snapshot Pools, and CoW Git Worktree Multiplexer.
        </p>
      </header>

      <nav aria-label="Batch 9 Features" className="flex flex-wrap gap-2">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            aria-pressed={tab.key === activeTab.key}
            onClick={() => setActiveKey(tab.key)}
            className={
              tab.key === activeTab.key
                ? "rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                : "rounded-md border px-3 py-1.5 text-xs font-medium"
            }
          >
            {tab.featureId}: {tab.title}
          </button>
        ))}
      </nav>
      {activeTab.featureId === "R11-F42" ? <ReleaseReport title="Patch race" endpoint={activeTab.endpoint} instructions="Use scripts/r11-patch-racing.mjs to test three P0 fixes against the same failing baseline. The smallest passing patch wins. Commit order resolves ties." /> : <>

      <div className="rounded-lg border p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            {activeTab.featureId} — {activeTab.title}
          </h2>
          <code className="text-xs text-muted-foreground">{activeTab.endpoint}</code>
        </div>
        <label htmlFor="batch9-payload" className="mb-1 block text-xs font-medium">
          Request JSON Payload
        </label>
        <textarea
          id="batch9-payload"
          rows={6}
          value={payloadText}
          onChange={(e) => setPayloadText(e.target.value)}
          className="w-full rounded-md border bg-background p-2 font-mono text-xs"
        />
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleCreate()}
            className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
          >
            {submitting ? "Submitting..." : `Create ${activeTab.featureId} Record`}
          </button>
          <button
            type="button"
            onClick={() => void fetchRecords(activeTab.endpoint)}
            className="rounded-md border px-3 py-1.5 text-xs font-medium"
          >
            Refresh
          </button>
        </div>

        {errorMessage ? (
          <p role="alert" className="mt-3 rounded-md border border-destructive/40 p-2 text-xs text-destructive">
            {errorMessage}
          </p>
        ) : null}
        {successMessage ? (
          <p role="status" className="mt-3 rounded-md border p-2 text-xs">
            {successMessage}
          </p>
        ) : null}
      </div>

      <div className="rounded-lg border p-4">
        <h3 className="mb-3 text-sm font-semibold">
          Persisted Tenant Records ({records.length})
        </h3>
        {loadStatus === "loading" ? (
          <p className="text-xs text-muted-foreground">Loading records...</p>
        ) : records.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No {activeTab.featureId} records found for this workspace yet.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {records.map((rec) => (
              <li
                key={rec.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-xs"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="font-mono font-medium">
                    {rec.id} (v{rec.version})
                  </span>
                  <span className="text-muted-foreground">
                    Status: {rec.status} • Checksum: {rec.auditChecksum.slice(0, 12)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleBumpStatus(rec)}
                    className="rounded-md border px-2 py-1 text-xs"
                  >
                    Verify / Bump
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(rec)}
                    className="rounded-md border px-2 py-1 text-xs text-destructive"
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      </>}
    </section>
  );
}
