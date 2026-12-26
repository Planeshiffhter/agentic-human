"use client";

import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState } from "react";
import type { Batch7FeatureKey, Batch7Record } from "@/lib/r11/batch7/repository";

interface FeatureTabMeta {
  readonly key: Batch7FeatureKey;
  readonly featureId: string;
  readonly title: string;
  readonly endpoint: string;
  readonly aliasEndpoint: string;
  readonly defaultPayload: Record<string, unknown>;
}

const BATCH7_TABS: readonly FeatureTabMeta[] = [
  {
    key: "f31",
    featureId: "R11-F31",
    title: "Air-Gapped Sovereign Bundle",
    endpoint: "/api/v2/r11/sovereign-bundle",
    aliasEndpoint: "/api/v2/agentic_human/air-gapped-sovereign-docker-helm-bundle",
    defaultPayload: {
      releaseTag: "v1.4.0-sovereign",
      helmChartVersion: "1.4.0",
      airGappedRegistry: "registry.internal.corp/kestrel",
      imageDigests: ["sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
      coldBootSeconds: 42,
    },
  },
  {
    key: "f32",
    featureId: "R11-F32",
    title: "Sandboxed Plugin Runtime",
    endpoint: "/api/v2/r11/plugin-runtime",
    aliasEndpoint: "/api/v2/agentic_human/sandboxed-plugin-marketplace-hook-runtime",
    defaultPayload: {
      pluginId: "kestrel-triage-bot",
      hookEvent: "issue.created",
      requestedCapabilities: ["read:issues", "write:comments"],
      coldStartMs: 8,
    },
  },
  {
    key: "f33",
    featureId: "R11-F33",
    title: "i18n, RTL & Compliance Pack",
    endpoint: "/api/v2/r11/i18n-pack",
    aliasEndpoint: "/api/v2/agentic_human/full-i18n-rtl-regional-compliance-pack",
    defaultPayload: {
      locale: "ar-SA",
      regionCompliance: "GDPR",
      messages: { "nav.home": "الرئيسية", "nav.settings": "الإعدادات" },
      gzippedBytes: 6200,
    },
  },
  {
    key: "f34",
    featureId: "R11-F34",
    title: "Offline-First PWA & Push",
    endpoint: "/api/v2/r11/pwa-sync",
    aliasEndpoint: "/api/v2/agentic_human/offline-first-responsive-pwa-push-alerts",
    defaultPayload: {
      deviceId: "ios-pwa-001",
      lastSyncCursor: "cursor-00042",
      queuedMutations: 0,
      pushEndpoint: "https://fcm.googleapis.com/fcm/send/example-token",
      lighthousePwaScore: 99,
    },
  },
  {
    key: "f35",
    featureId: "R11-F35",
    title: "Autonomous Domain Agent v2",
    endpoint: "/api/v2/r11/autonomous-agent-v2",
    aliasEndpoint: "/api/v2/agentic_human/self-optimizing-autonomous-domain-agent-v2",
    defaultPayload: {
      objective: "Triage flaky CI tests and propose minimal fix",
      maxSteps: 8,
      tokenBudget: 24000,
      executedSteps: ["inspect-logs", "reproduce-locally", "patch-assertion"],
      spinUpMs: 520,
    },
  },
];

type LoadStatus = "loading" | "ready" | "error" | "degraded";

export function Batch7Workbench() {
  const { tabs, initial } = useInstalledTabs(BATCH7_TABS);
  if (!initial) return <UnavailableBatch />;
  return <InstalledWorkbench key={initial.endpoint} tabs={tabs} initial={initial} />;
}

function InstalledWorkbench({ tabs, initial }: {
  readonly tabs: typeof BATCH7_TABS;
  readonly initial: (typeof BATCH7_TABS)[number];
}) {
  const [activeKey, setActiveKey] = useState<Batch7FeatureKey>(initial.key);
  const [records, setRecords] = useState<readonly Batch7Record[]>([]);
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
      const data = (await res.json()) as { records?: Batch7Record[] };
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
        record?: Batch7Record;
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

  async function handleBumpStatus(record: Batch7Record) {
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

  async function handleDelete(record: Batch7Record) {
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
            Batch 7 Production Workbench (R11-F31–R11-F35)
          </h1>
          <span
            data-testid="batch7-health-badge"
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
          Authenticated PostgreSQL CRUD for Sovereign Bundles, Sandboxed Plugins, i18n/RTL Packs,
          Offline PWA Sync, and Autonomous Agent v2.
        </p>
      </header>

      <nav aria-label="Batch 7 Features" className="flex flex-wrap gap-2">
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
        <label htmlFor="batch7-payload" className="mb-1 block text-xs font-medium">
          Request JSON Payload
        </label>
        <textarea
          id="batch7-payload"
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
