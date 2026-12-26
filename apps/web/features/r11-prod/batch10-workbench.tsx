"use client";

import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState } from "react";
import type { Batch10FeatureKey, Batch10Record } from "@/lib/r11/batch10/repository";

interface FeatureTabMeta {
  readonly key: Batch10FeatureKey;
  readonly featureId: string;
  readonly title: string;
  readonly endpoint: string;
  readonly aliasEndpoint: string;
  readonly defaultPayload: Record<string, unknown>;
}

const SAMPLE_SHA256 = "a".repeat(64);

const BATCH10_TABS: readonly FeatureTabMeta[] = [
  {
    key: "f46",
    featureId: "R11-F46",
    title: "DAG Task Decomposer",
    endpoint: "/api/v2/r11/dag-decomposer",
    aliasEndpoint: "/api/v2/agentic_human/dependency-graph-parallel-task-decomposer",
    defaultPayload: {
      epicId: "epic-kestrel-46",
      humanApproved: true,
      nodes: [
        { id: "n1", dependsOn: [], allowedPaths: ["apps/web/a.ts"], estimatedMinutes: 10 },
        { id: "n2", dependsOn: [], allowedPaths: ["apps/web/b.ts"], estimatedMinutes: 10 },
        { id: "n3", dependsOn: [], allowedPaths: ["apps/web/c.ts"], estimatedMinutes: 10 },
        { id: "n4", dependsOn: [], allowedPaths: ["apps/web/d.ts"], estimatedMinutes: 10 },
      ],
    },
  },
  {
    key: "f47",
    featureId: "R11-F47",
    title: "Ephemeral Preview-Env Mesh",
    endpoint: "/api/v2/r11/preview-mesh",
    aliasEndpoint: "/api/v2/agentic_human/ephemeral-preview-env-port-forward-mesh",
    defaultPayload: {
      prNumber: 470,
      sandboxId: "fc-sandbox-047",
      exposedPort: 3000,
      bootLatencyMs: 2100,
      idleHibernateMinutes: 15,
    },
  },
  {
    key: "f48",
    featureId: "R11-F48",
    title: "Hermetic Build-Cache CAS",
    endpoint: "/api/v2/r11/build-cache",
    aliasEndpoint: "/api/v2/agentic_human/polyglot-hermetic-build-cache-sharing-bazel-cargo-pnpm",
    defaultPayload: {
      toolchain: "pnpm",
      artifactDigest: SAMPLE_SHA256,
      expectedContentHash: SAMPLE_SHA256,
      coldBuildMs: 120000,
      cachedBuildMs: 16000,
    },
  },
  {
    key: "f49",
    featureId: "R11-F49",
    title: "Yjs Spec-to-Code Canvas",
    endpoint: "/api/v2/r11/spec-canvas",
    aliasEndpoint: "/api/v2/agentic_human/yjs-multiplayer-spec-to-code-live-canvas",
    defaultPayload: {
      canvasId: "canvas-spec-49",
      actorId: "actor-lead",
      opSeq: 12,
      nodeCount: 280,
      activeUsers: 18,
      syncLatencyMs: 19,
    },
  },
  {
    key: "f50",
    featureId: "R11-F50",
    title: "Inline CRDT Diff Hunks",
    endpoint: "/api/v2/r11/diff-hunks",
    aliasEndpoint: "/api/v2/agentic_human/inline-crdt-diff-hunk-co-editing-with-agents",
    defaultPayload: {
      prId: "pr-502",
      filePath: "apps/web/lib/r11/batch10/domain.ts",
      hunkRange: "@@ -12,6 +12,11 @@",
      humanAuthorId: "dev-alice",
      agentId: "agent-coder-01",
      hasAstConflict: false,
      polishReductionPercent: 78,
    },
  },
];

type LoadStatus = "loading" | "ready" | "error" | "degraded";

export function Batch10Workbench() {
  const { tabs, initial } = useInstalledTabs(BATCH10_TABS);
  if (!initial) return <UnavailableBatch />;
  return <InstalledWorkbench key={initial.endpoint} tabs={tabs} initial={initial} />;
}

function InstalledWorkbench({ tabs, initial }: {
  readonly tabs: typeof BATCH10_TABS;
  readonly initial: (typeof BATCH10_TABS)[number];
}) {
  const [activeKey, setActiveKey] = useState<Batch10FeatureKey>(initial.key);
  const [records, setRecords] = useState<readonly Batch10Record[]>([]);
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
      const data = (await res.json()) as { records?: Batch10Record[] };
      setRecords(Array.isArray(data.records) ? data.records : []);
      setLoadStatus("ready");
    } catch (err) {
      setLoadStatus("error");
      setErrorMessage(err instanceof Error ? err.message : "Network error loading records");
      setRecords([]);
    }
  }, []);

  useEffect(() => {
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
        record?: Batch10Record;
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

  async function handleBumpStatus(record: Batch10Record) {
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

  async function handleDelete(record: Batch10Record) {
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
            Batch 10 Production Workbench (R11-F46–R11-F50)
          </h1>
          <span
            data-testid="batch10-health-badge"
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
          Authenticated PostgreSQL CRUD for DAG Task Decomposer, Ephemeral Preview-Env Mesh,
          Hermetic Build-Cache CAS, Yjs Spec-to-Code Canvas, and Inline CRDT Diff Hunks.
        </p>
      </header>

      <nav aria-label="Batch 10 Features" className="flex flex-wrap gap-2">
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

      <div className="rounded-lg border p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            {activeTab.featureId} — {activeTab.title}
          </h2>
          <code className="text-xs text-muted-foreground">{activeTab.endpoint}</code>
        </div>
        <label htmlFor="batch10-payload" className="mb-1 block text-xs font-medium">
          Request JSON Payload
        </label>
        <textarea
          id="batch10-payload"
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
    </section>
  );
}
