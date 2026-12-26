"use client";

import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState } from "react";
import type { Batch11FeatureKey, Batch11Record } from "@/lib/r11/batch11/repository";

interface FeatureTabMeta {
  readonly key: Batch11FeatureKey;
  readonly featureId: string;
  readonly title: string;
  readonly endpoint: string;
  readonly aliasEndpoint: string;
  readonly defaultPayload: Record<string, unknown>;
}

const BATCH11_TABS: readonly FeatureTabMeta[] = [
  {
    key: "f51",
    featureId: "R11-F51",
    title: "Live Agent Terminal Multiplexer",
    endpoint: "/api/v2/r11/terminal-mux",
    aliasEndpoint: "/api/v2/agentic_human/live-agent-terminal-browser-multiplexer-pane",
    defaultPayload: {
      sessionId: "pty-session-51",
      agentId: "agent-debugger-01",
      paneMode: "split",
      stdoutSample: "Starting test suite with API_KEY=supersecretvalue12345...",
      ptyRttMs: 22,
      ringBufferBytes: 12288,
      maxRingBufferBytes: 65536,
    },
  },
  {
    key: "f52",
    featureId: "R11-F52",
    title: "Mid-Flight Steering & Interrupts",
    endpoint: "/api/v2/r11/midflight-steer",
    aliasEndpoint: "/api/v2/agentic_human/mid-flight-steering-live-assumption-interrupts",
    defaultPayload: {
      runId: "run-swarm-52",
      actorId: "dev-lead",
      stepBoundaryId: "step-04-refactor",
      steerInstruction: "Switch to PostgreSQL advisory locks instead of Redis SETNX.",
      toolCallInFlight: true,
      injectLatencyMs: 140,
    },
  },
  {
    key: "f53",
    featureId: "R11-F53",
    title: "Pair-Debugging War-Room Mode",
    endpoint: "/api/v2/r11/war-room",
    aliasEndpoint: "/api/v2/agentic_human/multiplayer-pair-debugging-war-room-mode",
    defaultPayload: {
      incidentId: "INC-2026-053",
      severity: "P0",
      engineerIds: ["eng-alice", "eng-bob", "eng-chen"],
      agentIds: ["agent-rca-1", "agent-patch-2"],
      driverActorId: "eng-alice",
      baselineMttrMinutes: 90,
      actualMttrMinutes: 42,
      timelineEntries: [
        "War-room created for checkout 502 spike",
        "Driver lock acquired by eng-alice",
      ],
    },
  },
  {
    key: "f54",
    featureId: "R11-F54",
    title: "Hybrid Local-to-Cloud Burst Daemon",
    endpoint: "/api/v2/r11/hybrid-burst",
    aliasEndpoint: "/api/v2/agentic_human/hybrid-local-to-cloud-burst-daemon",
    defaultPayload: {
      daemonId: "daemon-mbp-54",
      repoBranch: "feat/burst-handoff",
      commitSha: "a1b2c3d4e5f67890",
      dirtyFileCount: 3,
      dirtyPatchSummary: "3 modified files auto-stashed for Firecracker burst",
      targetCloudRegion: "us-east-1",
      handoffLatencyMs: 1280,
    },
  },
  {
    key: "f55",
    featureId: "R11-F55",
    title: "Zero-Trust Local Secret Broker",
    endpoint: "/api/v2/r11/secret-broker",
    aliasEndpoint: "/api/v2/agentic_human/zero-trust-local-secret-broker-no-host-env-exposure",
    defaultPayload: {
      sandboxId: "sbx-local-55",
      toolName: "mcp-github-pr-tool",
      requestedPaths: ["apps/web/package.json", "server/go.mod"],
      allowedSecretScopes: ["github:pull_requests:read", "ci:status:read"],
      ttlSeconds: 180,
    },
  },
];

type LoadStatus = "loading" | "ready" | "error" | "degraded";

export function Batch11Workbench() {
  const { tabs, initial } = useInstalledTabs(BATCH11_TABS);
  if (!initial) return <UnavailableBatch />;
  return <InstalledWorkbench key={initial.endpoint} tabs={tabs} initial={initial} />;
}

function InstalledWorkbench({ tabs, initial }: {
  readonly tabs: typeof BATCH11_TABS;
  readonly initial: (typeof BATCH11_TABS)[number];
}) {
  const [activeKey, setActiveKey] = useState<Batch11FeatureKey>(initial.key);
  const [records, setRecords] = useState<readonly Batch11Record[]>([]);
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
      const data = (await res.json()) as { records?: Batch11Record[] };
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
        record?: Batch11Record;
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

  async function handleBumpStatus(record: Batch11Record) {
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

  async function handleDelete(record: Batch11Record) {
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
            Batch 11 Production Workbench (R11-F51–R11-F55)
          </h1>
          <span
            data-testid="batch11-health-badge"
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
          Authenticated PostgreSQL CRUD for Live Agent Terminal Multiplexer, Mid-Flight Steering,
          Pair-Debugging War-Room, Hybrid Local-to-Cloud Burst Daemon, and Zero-Trust Secret Broker.
        </p>
      </header>

      <nav aria-label="Batch 11 Features" className="flex flex-wrap gap-2">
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
        <label htmlFor="batch11-payload" className="mb-1 block text-xs font-medium">
          Request JSON Payload
        </label>
        <textarea
          id="batch11-payload"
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
