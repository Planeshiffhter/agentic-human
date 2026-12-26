"use client";

import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState } from "react";

interface Batch13Record {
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
  readonly id: "R11-F61" | "R11-F62" | "R11-F63" | "R11-F64" | "R11-F65";
  readonly title: string;
  readonly endpoint: string;
  readonly aliasEndpoint: string;
  readonly slaHint: string;
  readonly defaultPayload: string;
}

const FEATURE_TABS: readonly FeatureTabConfig[] = [
  {
    id: "R11-F61",
    title: "Automated PR Review-Comment Remediation",
    endpoint: "/api/v2/r11/pr-remediation",
    aliasEndpoint:
      "/api/v2/agentic_human/automated-pr-review-comment-remediation-loop",
    slaHint: "<3min comment→push · R22 reviewer verify + max 3 auto-rounds",
    defaultPayload: JSON.stringify(
      {
        repoSlug: "Planeshiffhter/agentic-human",
        prNumber: 42,
        reviewerId: "rev-lead-1",
        reviewerR22Verified: true,
        roundNumber: 1,
        commentToPushSec: 65,
        addressedCommentIds: ["rc-101", "rc-102"],
      },
      null,
      2
    ),
  },
  {
    id: "R11-F62",
    title: "Legacy Codebase Archaeological Map",
    endpoint: "/api/v2/r11/codebase-map",
    aliasEndpoint:
      "/api/v2/agentic_human/legacy-codebase-archaeological-map-r42-graph-sync",
    slaHint: "<50ms symbol/call hop · tenant-scoped SCIP/Tree-sitter + Git hook",
    defaultPayload: JSON.stringify(
      {
        repoSlug: "Planeshiffhter/agentic-human",
        commitSha: "abcdef1234567",
        indexerEngine: "hybrid",
        incrementalHookEnabled: true,
        hopLatencyMs: 14,
        symbolEdges: [
          {
            fromSymbol: "OrderController.checkout",
            toSymbol: "PaymentGateway.authorize",
            relation: "calls",
          },
          {
            fromSymbol: "PaymentGateway.authorize",
            toSymbol: "AuditLedger.append",
            relation: "calls",
          },
        ],
      },
      null,
      2
    ),
  },
  {
    id: "R11-F63",
    title: "Adversarial Critic & Security Red-Team",
    endpoint: "/api/v2/r11/adversarial-critic",
    aliasEndpoint:
      "/api/v2/agentic_human/adversarial-critic-security-red-team-agent",
    slaHint: ">95% vuln catch pre-PR · OWASP/CWE gate + PoC exploit verification",
    defaultPayload: JSON.stringify(
      {
        repoSlug: "Planeshiffhter/agentic-human",
        prNumber: 42,
        seededVulnCount: 2,
        findings: [
          {
            cweId: "CWE-89",
            owaspCategory: "A03:2021-Injection",
            severity: "critical",
            pocVerified: true,
            filePath: "apps/web/lib/query.ts",
          },
          {
            cweId: "CWE-79",
            owaspCategory: "A03:2021-Injection",
            severity: "high",
            pocVerified: true,
            filePath: "apps/web/components/render.tsx",
          },
        ],
      },
      null,
      2
    ),
  },
  {
    id: "R11-F64",
    title: "Mutation-Testing & Edge-Case Gate",
    endpoint: "/api/v2/r11/mutation-gate",
    aliasEndpoint:
      "/api/v2/agentic_human/mutation-testing-edge-case-synthesis-gate",
    slaHint: ">80% mutation score · diff-scoped mutants + SHA-256 CI report",
    defaultPayload: JSON.stringify(
      {
        repoSlug: "Planeshiffhter/agentic-human",
        runner: "stryker",
        diffScopedOnly: true,
        totalMutants: 120,
        killedMutants: 108,
        synthesizedEdgeTests: 9,
      },
      null,
      2
    ),
  },
  {
    id: "R11-F65",
    title: "Deterministic Replay & Flake Bisector",
    endpoint: "/api/v2/r11/deterministic-replay",
    aliasEndpoint:
      "/api/v2/agentic_human/deterministic-execution-replay-flake-bisector",
    slaHint: "100% deterministic rerun · VCR mock + AES-256-GCM + culprit bisect",
    defaultPayload: JSON.stringify(
      {
        repoSlug: "Planeshiffhter/agentic-human",
        snapshotId: "snap-ci-2026-12-19",
        vcrMockRecorded: true,
        vcrCassettePayload: "{\"interactions\":[{\"status\":200}]}",
        commitHistory: ["c1001", "c1002", "c1003", "c1004"],
        firstFailingIndex: 2,
        rerunTraceHashes: ["a".repeat(64), "a".repeat(64), "a".repeat(64)],
      },
      null,
      2
    ),
  },
];

export function Batch13Workbench() {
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
  const [records, setRecords] = useState<readonly Batch13Record[]>([]);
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
      const data = (await res.json()) as { records?: readonly Batch13Record[] };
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
        record?: Batch13Record;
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

  async function handleComplete(rec: Batch13Record) {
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

  async function handleDelete(rec: Batch13Record) {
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
            Batch 13 Production Workbench (R11-F61–R11-F65)
          </h1>
          <span
            data-testid="batch13-health-badge"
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
          Authenticated PostgreSQL CRUD for Automated PR Review Remediation, Legacy Codebase Archaeological Map, Adversarial Security Critic, Mutation-Testing Gate, and Deterministic Execution Replay.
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
              htmlFor="batch13-payload-input"
              className="block text-xs font-medium"
            >
              JSON Payload ({activeTab.id})
            </label>
            <textarea
              id="batch13-payload-input"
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
