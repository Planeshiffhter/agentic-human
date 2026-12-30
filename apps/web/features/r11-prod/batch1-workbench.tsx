"use client";

import { UnavailableBatch, useInstalledTabs } from "./installed-tabs";

import { Checkpoints } from "./checkpoints";
import { TaskBoard } from "./task-board";
import { PresenceRoom } from "./presence-room";
import { ExecutionReplay } from "./execution-replay";
import { workspaceRequest } from "./workspace-request";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { Batch1FeatureKey } from "@/lib/r11/batch1/repository";

interface WorkbenchItem {
  id: string;
  tenantId: string;
  status: string;
  version: number;
  auditChecksum: string;
  payloadJson: Record<string, unknown>;
  updatedAt: string;
}

interface FeatureTab {
  key: Batch1FeatureKey;
  code: string;
  label: string;
  endpoint: string;
}

const TABS: readonly FeatureTab[] = [
  { key: "f01", code: "R11-F01", label: "CRDT Sync Hub", endpoint: "/api/v2/r11/sync-hub" },
  { key: "f02", code: "R11-F02", label: "Daemon Task Board", endpoint: "/api/v2/r11/task-board" },
  { key: "f03", code: "R11-F03", label: "Co-Editing Presence", endpoint: "/api/v2/r11/co-editing-presence" },
  { key: "f04", code: "R11-F04", label: "Execution Replay", endpoint: "/api/v2/r11/execution-replay" },
  { key: "f05", code: "R11-F05", label: "Tool Approval Queues", endpoint: "/api/v2/r11/approval-queues" },
];

function buildCreateBody(tab: Batch1FeatureKey, title: string): Record<string, unknown> {
  switch (tab) {
    case "f01":
      return {
        roomId: "room-main",
        documentTitle: title,
        nodes: ["init", "sync"],
        edges: [{ from: "init", to: "sync" }],
      };
    case "f02":
      return {
        taskTitle: title,
        agentPool: "default-daemon",
        priority: "high",
        maxConcurrency: 4,
        estimatedUnits: 120,
      };
    case "f03":
      return {
        roomId: "room-main",
        sessionId: title,
        cursorOffset: 0,
        vectorClock: { human: 1 },
        statusLabel: "co-editing",
      };
    case "f04":
      throw new Error("Use the append-only replay form");
    case "f05":
      return {
        toolName: title,
        requestedScope: "repo:read",
        rationale: "Routine scoped execution",
        policyNodes: ["auth", "allow"],
        policyEdges: [{ from: "auth", to: "allow" }],
        decision: "pending",
      };
  }
}

export function Batch1Workbench() {
  const { tabs, initial } = useInstalledTabs(TABS);
  if (!initial) return <UnavailableBatch />;
  return <InstalledWorkbench key={initial.endpoint} tabs={tabs} initial={initial} />;
}

function InstalledWorkbench({ tabs, initial }: {
  readonly tabs: typeof TABS;
  readonly initial: (typeof TABS)[number];
}) {
  const [activeTab, setActiveTab] = useState<Batch1FeatureKey>(initial.key);
  const [items, setItems] = useState<WorkbenchItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [degradedMode, setDegradedMode] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [titleInput, setTitleInput] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);

  const currentTab = tabs.find((t) => t.key === activeTab) ?? initial;

  const fetchItems = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const response = await workspaceRequest(currentTab.endpoint, {
        method: "GET",
        credentials: "include",
        headers: { accept: "application/json" },
      });
      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(errBody.error?.message ?? `Request failed (${response.status})`);
      }
      const data = (await response.json()) as {
        items?: WorkbenchItem[];
        degradedMode?: boolean;
      };
      setItems(data.items ?? []);
      setDegradedMode(Boolean(data.degradedMode));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Unable to load records");
    } finally {
      setLoading(false);
    }
  }, [currentTab.endpoint]);

  useEffect(() => {
    if (activeTab !== "f04" && activeTab !== "f02" && activeTab !== "f03") void fetchItems();
  }, [activeTab, fetchItems]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!titleInput.trim()) return;
    setSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const response = await workspaceRequest(currentTab.endpoint, {
        method: "POST",
        credentials: "include",
        headers: {
          "content-type": "application/json",
          "idempotency-key": `${activeTab}-${Date.now()}`,
        },
        body: JSON.stringify(buildCreateBody(activeTab, titleInput.trim())),
      });
      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(errBody.error?.message ?? `Create failed (${response.status})`);
      }
      setTitleInput("");
      setSuccessMessage(`Created ${currentTab.code} record.`);
      await fetchItems();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Create failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAdvanceStatus(item: WorkbenchItem) {
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const nextStatus = activeTab === "f05" ? "approved" : "completed";
      const response = await workspaceRequest(currentTab.endpoint, {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: item.id,
          expectedVersion: item.version,
          status: nextStatus,
        }),
      });
      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(errBody.error?.message ?? `Update failed (${response.status})`);
      }
      setSuccessMessage(`Updated ${item.id} to ${nextStatus}.`);
      await fetchItems();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Update failed");
    }
  }

  async function handleDelete(item: WorkbenchItem) {
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const response = await workspaceRequest(currentTab.endpoint, {
        method: "DELETE",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: item.id }),
      });
      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        throw new Error(errBody.error?.message ?? `Delete failed (${response.status})`);
      }
      setSuccessMessage(`Soft-deleted ${item.id} (usage ledger preserved).`);
      await fetchItems();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Delete failed");
    }
  }

  return (
    <section className="mx-auto max-w-5xl space-y-6 p-6" aria-label="R11 Production Workbench">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div>
          <h1 className="text-2xl font-semibold">R11 Core Operations Workbench</h1>
          <p className="text-sm text-muted-foreground">
            Batch 1 (R11-F01 to R11-F05) — Authenticated PostgreSQL-backed control plane
          </p>
        </div>
        {activeTab !== "f04" && activeTab !== "f02" && activeTab !== "f03" && <span
          role="status"
          className={`rounded-md px-3 py-1 text-xs font-medium ${
            degradedMode
              ? "bg-amber-100 text-amber-900"
              : "bg-emerald-100 text-emerald-900"
          }`}
        >
          {degradedMode ? "Degraded Fallback Active" : "System Healthy"}
        </span>}
      </header>

      <nav className="flex flex-wrap gap-2" aria-label="Batch 1 Features">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            aria-pressed={activeTab === tab.key}
            className={`rounded-md border px-3 py-1.5 text-sm font-medium ${
              activeTab === tab.key
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background"
            }`}
          >
            {tab.code}: {tab.label}
          </button>
        ))}
      </nav>

      {activeTab === "f01" && <Checkpoints endpoint={currentTab.endpoint} />}
      {activeTab === "f02" ? <TaskBoard endpoint={currentTab.endpoint} /> : activeTab === "f03" ? <PresenceRoom endpoint={currentTab.endpoint} /> : activeTab === "f04" ? <ExecutionReplay endpoint={currentTab.endpoint} /> : <>
      <form onSubmit={handleCreate} className="flex flex-wrap gap-2">
        <label htmlFor="r11-create-input" className="sr-only">
          New {currentTab.code} entry label
        </label>
        <input
          id="r11-create-input"
          type="text"
          value={titleInput}
          onChange={(e) => setTitleInput(e.target.value)}
          placeholder={`Enter ${currentTab.label} name or summary...`}
          className="min-w-[260px] flex-1 rounded-md border px-3 py-2 text-sm"
          required
        />
        <button
          type="submit"
          disabled={submitting}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {submitting ? "Creating..." : `Create ${currentTab.code}`}
        </button>
      </form>

      {errorMessage && (
        <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">
          {errorMessage}
        </div>
      )}

      {successMessage && (
        <div role="status" className="rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">
          {successMessage}
        </div>
      )}

      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          Loading {currentTab.code} records...
        </p>
      ) : items.length === 0 ? (
        <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          No {currentTab.code} records found for this workspace yet.
        </p>
      ) : (
        <ul className="space-y-3">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-4"
            >
              <div className="space-y-1">
                <div className="font-mono text-xs text-muted-foreground">
                  {item.id} · v{item.version} · {item.status}
                </div>
                <div className="font-mono text-xs text-muted-foreground">
                  SHA-256: {item.auditChecksum.slice(0, 16)}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleAdvanceStatus(item)}
                  className="rounded-md border px-3 py-1 text-xs font-medium"
                >
                  {activeTab === "f05" ? "Approve" : "Complete"}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(item)}
                  className="rounded-md border border-red-300 px-3 py-1 text-xs font-medium text-red-700"
                >
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      </>}
    </section>
  );
}
