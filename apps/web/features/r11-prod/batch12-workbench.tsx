"use client";

import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState } from "react";

interface Batch12Record {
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
  readonly id: "R11-F56" | "R11-F57" | "R11-F58" | "R11-F59" | "R11-F60";
  readonly title: string;
  readonly endpoint: string;
  readonly aliasEndpoint: string;
  readonly slaHint: string;
  readonly defaultPayload: string;
}

const FEATURE_TABS: readonly FeatureTabConfig[] = [
  {
    id: "R11-F56",
    title: "Hardware-Isolated Egress Firewall",
    endpoint: "/api/v2/r11/egress-firewall",
    aliasEndpoint:
      "/api/v2/agentic_human/hardware-isolated-egress-firewall-per-sandbox",
    slaHint: "100% unapproved block · mTLS + R38 DLP + curated mirror",
    defaultPayload: JSON.stringify(
      {
        sandboxId: "sbx-prod-01",
        allowedDomains: ["api.github.com"],
        requestedDestinations: [
          "api.github.com",
          "registry.npmjs.org",
          "unapproved.exfil.example",
        ],
        mtlsCertPemFingerprint: "a".repeat(64),
        outboundPayloadSample: "clean build status",
        enableCuratedMirror: true,
      },
      null,
      2
    ),
  },
  {
    id: "R11-F57",
    title: "Air-Gapped Sovereign K8s Runner",
    endpoint: "/api/v2/r11/sovereign-k8s",
    aliasEndpoint:
      "/api/v2/agentic_human/air-gapped-on-prem-sovereign-k8s-swarm-runner",
    slaHint: "100% air-gap pass · 0 external egress + Kata/gVisor fallback",
    defaultPayload: JSON.stringify(
      {
        clusterName: "sovereign-eu-central-1",
        helmChartVersion: "1.4.0",
        modelRuntime: "vllm",
        localModelEndpoint: "http://vllm.ai.svc.cluster.local:8000",
        nestedVirtAvailable: false,
        fallbackIsolation: "kata",
        externalEgressRules: [],
      },
      null,
      2
    ),
  },
  {
    id: "R11-F58",
    title: "AST-Aware Semantic Conflict Resolver",
    endpoint: "/api/v2/r11/ast-merge",
    aliasEndpoint:
      "/api/v2/agentic_human/ast-aware-semantic-conflict-resolver",
    slaHint: ">=85% auto-resolved · deterministic AST diff + mandatory test rerun",
    defaultPayload: JSON.stringify(
      {
        repoSlug: "Planeshiffhter/agentic-human",
        filePath: "apps/web/lib/r11/catalog.ts",
        language: "typescript",
        conflicts: [
          {
            symbolName: "importCrypto",
            kind: "import",
            oursHash: "1111aaaa",
            theirsHash: "2222bbbb",
          },
          {
            symbolName: "mergeAstNodes",
            kind: "disjoint_function",
            oursHash: "3333cccc",
            theirsHash: "4444dddd",
          },
        ],
        testsReRunPassed: true,
      },
      null,
      2
    ),
  },
  {
    id: "R11-F59",
    title: "Autonomous Stacked-PR & Merge Queue",
    endpoint: "/api/v2/r11/stacked-pr",
    aliasEndpoint:
      "/api/v2/agentic_human/autonomous-stacked-pr-merge-queue-orchestrator",
    slaHint: "<250 LOC/stacked PR · GPG/SSH signed + atomic stack rebase",
    defaultPayload: JSON.stringify(
      {
        repoSlug: "Planeshiffhter/agentic-human",
        baseBranch: "main",
        signedCommitsRequired: true,
        commits: [
          {
            commitId: "c101",
            parentCommitId: null,
            title: "Add migration 767",
            locChanged: 95,
            signatureType: "ssh",
          },
          {
            commitId: "c102",
            parentCommitId: "c101",
            title: "Add Batch 12 routes",
            locChanged: 140,
            signatureType: "gpg",
          },
        ],
      },
      null,
      2
    ),
  },
  {
    id: "R11-F60",
    title: "Cross-Repo Monolith-to-Microservice Refactorer",
    endpoint: "/api/v2/r11/cross-repo-refactor",
    aliasEndpoint:
      "/api/v2/agentic_human/automated-cross-repo-monolith-to-microservice-refactorer",
    slaHint: "100% synced multi-PR · R22 check + R16 feature-flag + AES-256-GCM",
    defaultPayload: JSON.stringify(
      {
        refactorPlanName: "extract-billing-microservice",
        contractVersion: "v2.0.0",
        featureFlagKey: "ff_billing_v2_cutover",
        breakingChange: true,
        repositories: [
          {
            repoSlug: "acme/monolith",
            r22Authorized: true,
            prTitle: "Add billing service adapter",
            waveOrder: 1,
          },
          {
            repoSlug: "acme/billing-svc",
            r22Authorized: true,
            prTitle: "Expose billing v2 contract",
            waveOrder: 2,
          },
        ],
        migrationContractPayload: "service BillingV2 { rpc Charge(Req) returns (Res); }",
      },
      null,
      2
    ),
  },
];

export function Batch12Workbench() {
  const { tabs, initial } = useInstalledTabs(FEATURE_TABS);
  if (!initial) return <UnavailableBatch />;
  return <InstalledWorkbench key={initial.endpoint} tabs={tabs} initial={initial} />;
}

function InstalledWorkbench({ tabs, initial }: {
  readonly tabs: typeof FEATURE_TABS;
  readonly initial: (typeof FEATURE_TABS)[number];
}) {
  const [activeTabId, setActiveTabId] = useState<FeatureTabConfig["id"]>(initial.id);
  const activeTab =
    tabs.find((t) => t.id === activeTabId) ?? initial;

  const [payloadText, setPayloadText] = useState<string>(activeTab.defaultPayload);
  const [records, setRecords] = useState<readonly Batch12Record[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [health, setHealth] = useState<"healthy" | "degraded">("healthy");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const loadRecords = useCallback(async (endpoint: string) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await workspaceRequest(endpoint, {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        setHealth("degraded");
        setErrorMessage(
          errBody.error?.message ?? `Request failed with status ${res.status}`
        );
        setRecords([]);
        return;
      }
      const data = (await res.json()) as { records?: readonly Batch12Record[] };
      setHealth("healthy");
      setRecords(data.records ?? []);
    } catch (err) {
      setHealth("degraded");
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to load records"
      );
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setPayloadText(activeTab.defaultPayload);
    setSuccessMessage(null);
    void loadRecords(activeTab.endpoint);
  }, [activeTab, loadRecords]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const parsed = JSON.parse(payloadText) as Record<string, unknown>;
      const res = await workspaceRequest(activeTab.endpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed),
      });
      const body = (await res.json().catch(() => ({}))) as {
        record?: Batch12Record;
        error?: { message?: string };
      };
      if (!res.ok) {
        setHealth("degraded");
        setErrorMessage(
          body.error?.message ?? `Create failed with status ${res.status}`
        );
        return;
      }
      setHealth("healthy");
      setSuccessMessage(
        `Saved ${activeTab.id} record ${body.record?.id ?? ""}`.trim()
      );
      await loadRecords(activeTab.endpoint);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Invalid JSON payload"
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleComplete(rec: Batch12Record) {
    setErrorMessage(null);
    setSuccessMessage(null);
    const res = await workspaceRequest(activeTab.endpoint, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: rec.id,
        expectedVersion: rec.version,
        status: "completed",
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      setHealth("degraded");
      setErrorMessage(
        body.error?.message ?? `Update failed with status ${res.status}`
      );
      return;
    }
    setSuccessMessage(`Marked ${rec.id} completed (v${rec.version + 1})`);
    await loadRecords(activeTab.endpoint);
  }

  async function handleDelete(rec: Batch12Record) {
    setErrorMessage(null);
    setSuccessMessage(null);
    const res = await workspaceRequest(
      `${activeTab.endpoint}?id=${encodeURIComponent(rec.id)}`,
      {
        method: "DELETE",
        credentials: "include",
      }
    );
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      setHealth("degraded");
      setErrorMessage(
        body.error?.message ?? `Delete failed with status ${res.status}`
      );
      return;
    }
    setSuccessMessage(`Deleted ${rec.id}`);
    await loadRecords(activeTab.endpoint);
  }

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 pb-10">
      <header className="flex flex-col gap-1 border-b pb-4">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">
            Batch 12 Production Workbench (R11-F56–R11-F60)
          </h1>
          <span
            data-testid="batch12-health-badge"
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
              health === "healthy"
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
            }`}
          >
            {health === "healthy" ? "Healthy" : "Degraded"}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          Authenticated PostgreSQL CRUD for Hardware-Isolated Egress Firewall, Air-Gapped Sovereign K8s Runner, AST Semantic Conflict Resolver, Autonomous Stacked-PR Queue, and Cross-Repo Refactorer.
        </p>
      </header>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2" role="tablist">
            {tabs.map((tab) => {
              const selected = tab.id === activeTab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTabId(tab.id)}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-foreground hover:bg-muted"
                  }`}
                >
                  {tab.id}: {tab.title}
                </button>
              );
            })}
          </div>

        </div>

        <div className="rounded-lg border border-border bg-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">
                {activeTab.id} — {activeTab.title}
              </h2>
              <p className="text-xs text-muted-foreground">{activeTab.slaHint}</p>
              <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                {activeTab.endpoint} · Alias: {activeTab.aliasEndpoint}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadRecords(activeTab.endpoint)}
              className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-muted"
            >
              Refresh
            </button>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="mb-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {errorMessage}
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              className="mb-3 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300"
            >
              {successMessage}
            </div>
          )}

          <form onSubmit={handleCreate} className="space-y-2">
            <label
              htmlFor="batch12-payload-input"
              className="block text-xs font-medium"
            >
              JSON Payload ({activeTab.id})
            </label>
            <textarea
              id="batch12-payload-input"
              value={payloadText}
              onChange={(e) => setPayloadText(e.target.value)}
              rows={8}
              className="w-full rounded-md border border-border bg-background p-2 font-mono text-xs"
            />
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
            >
              {submitting ? "Submitting..." : `Create ${activeTab.id} Record`}
            </button>
          </form>
        </div>

        <div className="rounded-lg border border-border bg-card p-4">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Persisted Records ({records.length})
          </h3>
          {loading ? (
            <p className="text-xs text-muted-foreground">Loading records...</p>
          ) : records.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No records persisted yet for {activeTab.id}.
            </p>
          ) : (
            <ul className="space-y-2">
              {records.map((rec) => (
                <li
                  key={rec.id}
                  className="rounded-md border border-border bg-background p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-medium">
                      {rec.id} · v{rec.version} · {rec.status}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void handleComplete(rec)}
                        className="rounded-md border border-border px-2 py-0.5 text-xs hover:bg-muted"
                      >
                        Complete
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(rec)}
                        className="rounded-md border border-destructive/40 px-2 py-0.5 text-xs text-destructive hover:bg-destructive/10"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-2 font-mono text-[11px]">
                    {JSON.stringify(rec.payloadJson, null, 2)}
                  </pre>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
