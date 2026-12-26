"use client";

import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState } from "react";
import type { Batch8FeatureKey, Batch8Record } from "@/lib/r11/batch8/repository";

interface FeatureTabMeta {
  readonly key: Batch8FeatureKey;
  readonly featureId: string;
  readonly title: string;
  readonly endpoint: string;
  readonly aliasEndpoint: string;
  readonly defaultPayload: Record<string, unknown>;
}

const BATCH8_TABS: readonly FeatureTabMeta[] = [
  {
    key: "f36",
    featureId: "R11-F36",
    title: "Multi-Region Geo-Replication",
    endpoint: "/api/v2/r11/geo-replication",
    aliasEndpoint: "/api/v2/agentic_human/active-active-multi-region-geo-replication",
    defaultPayload: {
      homeRegion: "us-east-1",
      replicaRegions: ["eu-central-1", "ap-south-1"],
      geoDnsPolicy: "latency",
      p95TtfbMs: 42,
    },
  },
  {
    key: "f37",
    featureId: "R11-F37",
    title: "Cross-Org Federation & Marketplace",
    endpoint: "/api/v2/r11/federation-links",
    aliasEndpoint: "/api/v2/agentic_human/cross-org-federated-sharing-data-marketplace",
    defaultPayload: {
      partnerOrgId: "org-acme-enterprise",
      offeredCapabilities: ["crdt:share", "dataset:read", "audit:export"],
      acceptedCapabilities: ["crdt:share", "dataset:read"],
      negotiationMs: 18,
    },
  },
  {
    key: "f38",
    featureId: "R11-F38",
    title: "Standalone L1 Web Application",
    endpoint: "/api/v2/r11/standalone-web",
    aliasEndpoint: "/api/v2/agentic_human/standalone-web-application",
    defaultPayload: {
      appVersion: "1.0.0",
      enabledRoutes: ["/workspace", "/tasks", "/docs/:id", "/agents", "/audit"],
      wcagLevel: "AA",
      commandPaletteEnabled: true,
      onboardingSeconds: 68,
    },
  },
  {
    key: "f39",
    featureId: "R11-F39",
    title: "Standalone Native Desktop App",
    endpoint: "/api/v2/r11/standalone-desktop",
    aliasEndpoint: "/api/v2/agentic_human/standalone-desktop-application",
    defaultPayload: {
      targetOs: "macos",
      appVersion: "1.0.0",
      sqliteCrdtRevision: 4,
      keychainProvider: "keychain",
      airGappedEnabled: true,
    },
  },
  {
    key: "f40",
    featureId: "R11-F40",
    title: "Final Platform Integration (Wave 2)",
    endpoint: "/api/v2/r11/platform-integration",
    aliasEndpoint: "/api/v2/agentic_human/final-platform-integration",
    defaultPayload: {
      integrationWave: "Wave-2-Q8-28",
      participatingRepos: ["R03", "R08", "R11", "R15", "R38", "R40"],
      standaloneVerified: true,
      e2eLatencyMs: 280,
    },
  },
];

type LoadStatus = "loading" | "ready" | "error" | "degraded";

export function Batch8Workbench() {
  const { tabs, initial } = useInstalledTabs(BATCH8_TABS);
  if (!initial) return <UnavailableBatch />;
  return <InstalledWorkbench key={initial.endpoint} tabs={tabs} initial={initial} />;
}

function InstalledWorkbench({ tabs, initial }: {
  readonly tabs: typeof BATCH8_TABS;
  readonly initial: (typeof BATCH8_TABS)[number];
}) {
  const [activeKey, setActiveKey] = useState<Batch8FeatureKey>(initial.key);
  const [records, setRecords] = useState<readonly Batch8Record[]>([]);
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
      const data = (await res.json()) as { records?: Batch8Record[] };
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
        record?: Batch8Record;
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

  async function handleBumpStatus(record: Batch8Record) {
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

  async function handleDelete(record: Batch8Record) {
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
            Batch 8 Production Workbench (R11-F36–R11-F40)
          </h1>
          <span
            data-testid="batch8-health-badge"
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
          Authenticated PostgreSQL CRUD for Geo-Replication, Cross-Org Federation, Standalone Web,
          Standalone Desktop, and Final Platform Integration.
        </p>
      </header>

      <nav aria-label="Batch 8 Features" className="flex flex-wrap gap-2">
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
        <label htmlFor="batch8-payload" className="mb-1 block text-xs font-medium">
          Request JSON Payload
        </label>
        <textarea
          id="batch8-payload"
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
