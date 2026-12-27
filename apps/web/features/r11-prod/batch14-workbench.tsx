"use client";

import { ReleaseReport } from "./release-report";
import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { FiniteContract } from "./finite-contract";
import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState } from "react";

interface Batch14Record {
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
  readonly id: "R11-F66" | "R11-F67" | "R11-F68" | "R11-F69" | "R11-F70";
  readonly title: string;
  readonly endpoint: string;
  readonly aliasEndpoint: string;
  readonly slaHint: string;
  readonly defaultPayload: string;
}

const FEATURE_TABS: readonly FeatureTabConfig[] = [
  {
    id: "R11-F66",
    title: "Formal Contract & Property Verification",
    endpoint: "/api/v2/r11/formal-verification",
    aliasEndpoint:
      "/api/v2/agentic_human/formal-contract-property-based-verification-node",
    slaHint: "0 invariant violations · bounded 60s solver budget + SHA-256 proof",
    defaultPayload: "",
  },
  {
    id: "R11-F67",
    title: "Continuous SWE-Bench Eval Harness",
    endpoint: "/api/v2/r11/swebench-eval",
    aliasEndpoint:
      "/api/v2/agentic_human/continuous-repo-specific-swe-bench-eval-harness",
    slaHint: "Weekly automated score · strict post-cutoff leakage guard",
    defaultPayload: "",
  },
  {
    id: "R11-F68",
    title: "Provider-Agnostic Git Fabric",
    endpoint: "/api/v2/r11/git-fabric",
    aliasEndpoint:
      "/api/v2/agentic_human/provider-agnostic-git-fabric-gh-gl-bitbucket-gitea",
    slaHint: "100% parity across GH/GL/Bitbucket/Gitea · AES-256-GCM token",
    defaultPayload: JSON.stringify(
      {
        provider: "gitlab",
        repoSlug: "acme/platform",
        r22ScopedToken: "glpat-example-scoped-token",
        supportedCapabilities: [
          "clone",
          "branch",
          "pull_request",
          "review_comment",
          "webhook",
          "status_check",
        ],
        contractTestsPassed: true,
      },
      null,
      2
    ),
  },
  {
    id: "R11-F69",
    title: "Cryptographic Provenance & AI-Code SBOM",
    endpoint: "/api/v2/r11/ai-provenance",
    aliasEndpoint:
      "/api/v2/agentic_human/cryptographic-provenance-ai-code-sbom-attestation",
    slaHint: "100% signed PRs · SLSA L3 in-toto + rebase-safe commit trailer",
    defaultPayload: "",
  },
  {
    id: "R11-F70",
    title: "Granular R22 ReBAC Path & Tool Policies",
    endpoint: "/api/v2/r11/rebac-path-policy",
    aliasEndpoint:
      "/api/v2/agentic_human/granular-r22-rebac-path-branch-tool-policies",
    slaHint: "<5ms policy check · zero-trust path ACL + traversal guard",
    defaultPayload: JSON.stringify(
      {
        repoSlug: "Planeshiffhter/agentic-human",
        branch: "main",
        requestedPath: "apps/web/lib/feature.ts",
        toolName: "write_file",
        deniedPathPrefixes: ["auth/", "prod.tf"],
        deniedTools: ["drop_database"],
        policyEvalLatencyMs: 1.2,
      },
      null,
      2
    ),
  },
];

export function Batch14Workbench() {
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
  const [records, setRecords] = useState<readonly Batch14Record[]>([]);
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
      const data = (await res.json()) as { records?: readonly Batch14Record[] };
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
    if (activeTab.id === "R11-F69") return;
    if (activeTab.id === "R11-F67") return;
    setPayloadText(activeTab.defaultPayload);
    setSuccessMessage(null);
    if (activeTab.id !== "R11-F66") void loadRecords(activeTab.endpoint);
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
        record?: Batch14Record;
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

  async function handleComplete(rec: Batch14Record) {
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

  async function handleDelete(rec: Batch14Record) {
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
            Batch 14 Production Workbench (R11-F66–R11-F70)
          </h1>
          {activeTab.id !== "R11-F66" && <span
            data-testid="batch14-health-badge"
            className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
              health === "healthy"
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
            }`}
          >
            {health === "healthy" ? "Healthy" : "Degraded"}
          </span>}
        </div>
        <p className="text-sm text-muted-foreground">
          Authenticated PostgreSQL CRUD for Formal Verification, Continuous SWE-Bench Eval Harness, Provider-Agnostic Git Fabric, Cryptographic AI-Code Provenance, and Granular R22 ReBAC Path Policies.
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

        {activeTab.id === "R11-F69" ? <ReleaseReport onHealth={setHealth} title="Artifact provenance" endpoint={activeTab.endpoint} instructions="Prepare a pinned source report with scripts/r11-ai-provenance.mjs. Check the signed receipt against an independently trusted public key before release." /> :
        activeTab.id === "R11-F67" ? <ReleaseReport onHealth={setHealth} title="Repository evaluation" endpoint={activeTab.endpoint} instructions="Create a pinned evaluation with scripts/r11-swebench-eval.mjs. Upload the same versioned corpus for each model comparison. Review the test counts and timeouts." /> :
        activeTab.id === "R11-F66" ? <FiniteContract endpoint={activeTab.endpoint} /> : <>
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
              htmlFor="batch14-payload-input"
              className="block text-xs font-medium"
            >
              JSON Payload ({activeTab.id})
            </label>
            <textarea
              id="batch14-payload-input"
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
        </div></>}
      </div>
    </section>
  );
}
