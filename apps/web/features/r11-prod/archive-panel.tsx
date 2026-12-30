"use client";
import { useEffect, useRef, useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { workspaceRequest } from "./workspace-request";
type Row = {
  tenantId: string;
  id: string;
  version: number;
  status: string;
  payload: {
    periodMonth: string;
    physicalPartition: string;
    retentionDays: number;
    count?: number;
    checksum?: string;
    verifiedAt?: string;
    expiresAt?: string;
  };
};
export function ArchivePanel({ endpoint }: { endpoint: string }) {
  const id = useWorkspaceId();
  return id ? (
    <Workspace key={id} workspace={id} endpoint={endpoint} />
  ) : (
    <p role="status">Select a workspace.</p>
  );
}
function Workspace({
  endpoint,
  workspace,
}: {
  endpoint: string;
  workspace: string;
}) {
  const [name, change] = useState("");
  const [rows, show] = useState<Row[] | null>(null);
  const [error, fail] = useState("");
  const [busy, pending] = useState(false);
  const key = useRef<{ signature: string; id: string } | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  function cancel() {
    active.current?.abort();
    pending(false);
    fail("");
  }
  const [days, keep] = useState("90");
  async function run(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    row?: Row,
    action?: string,
  ) {
    if (busy || getCurrentWsId() !== workspace) return;
    const controller = new AbortController();
    active.current = controller;
    const valid = () =>
      !controller.signal.aborted && getCurrentWsId() === workspace;
    const headers = new Headers({ "content-type": "application/json" });
    let body: string | undefined;
    if (method === "POST") {
      const signature = JSON.stringify({
        periodMonth: name.trim(),
        tableName: "activity_log",
        retentionDays: Number(days),
      });
      if (key.current?.signature !== signature)
        key.current = { signature, id: crypto.randomUUID() };
      headers.set("idempotency-key", key.current.id);
      body = signature;
    } else if (row)
      body = JSON.stringify({
        schemaVersion: 1,
        id: row.id,
        expectedVersion: row.version,
        action,
      });
    pending(true);
    fail("");
    try {
      const response = await workspaceRequest(endpoint, {
        method,
        body,
        headers,
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      });
      if (!valid()) return;

      if (
        response.status === 403 ||
        response.status === 401 ||
        response.status === 404
      ) {
        show(null);
        fail("Access denied. Check permissions and refresh.");
        return;
      }
      if (response.status === 409) {
        show(null);
        fail("Record changed or expired. Refresh history.");
        return;
      }
      if (response.status === 400) {
        fail("Check the supplied value.");
        return;
      }
      if (!response.ok) {
        fail("Service unavailable. Retry the request.");
        return;
      }
      const data = await response.json();
      if (!valid()) return;
      const list: Row[] = method === "GET" ? data.records : [data.record];
      if (
        data.tenantId !== workspace ||
        !Array.isArray(list) ||
        list.some(
          (item) => item.tenantId !== workspace || (row && row.id !== item.id),
        )
      )
        throw Error();
      if (method === "POST") {
        key.current = null;
        change("");
      }
      show((current) =>
        method === "GET"
          ? list
          : [
              ...list,
              ...(current ?? []).filter((item) => item.id !== list[0]!.id),
            ].slice(0, 100),
      );
    } catch {
      if (valid()) fail("No confirmation. Refresh history before retrying.");
    } finally {
      if (valid()) pending(false);
    }
  }
  return (
    <section aria-label="Activity backups" className="space-y-3">
      <h2 className="font-medium">Activity backups</h2>
      <p>
        Administrators can request a private snapshot of the workspace activity
        log for one UTC month. An operator verifies the copy before local
        snapshot retention starts. Refresh to check progress.
      </p>
      <label>
        Month{" "}
        <input
          className="rounded-md border p-1"
          placeholder="YYYY-MM"
          disabled={busy}
          value={name}
          maxLength={7}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <label>
        Local retention in days{" "}
        <input
          type="number"
          className="rounded-md border p-1"
          min={7}
          max={3650}
          value={days}
          onChange={(e) => keep(e.target.value)}
          disabled={busy}
        />
      </label>
      <div className="flex gap-3">
        <button
          type="button"
          disabled={busy || !name.trim()}
          onClick={() => void run("POST")}
        >
          Request backup
        </button>
        <button type="button" disabled={busy} onClick={() => void run("GET")}>
          Refresh history
        </button>
        {busy && (
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
      {busy && <p role="status">Request pending…</p>}
      {error && <p role="alert">{error}</p>}

      {rows?.length === 0 && <p>No activity backups.</p>}
      {rows?.map((row) => (
        <article key={row.id} className="space-y-2 border-t pt-3">
          <h3>{row.payload.periodMonth}</h3>
          <p>
            <span>{row.status}</span> · {row.payload.retentionDays} days
          </p>
          <p>
            Snapshot <code>{row.id}</code>
          </p>
          <p>
            Partition <code>{row.payload.physicalPartition}</code>
          </p>
          {row.status === "planned" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run("PATCH", row, "cancel")}
            >
              Cancel backup
            </button>
          )}
          {row.payload.verifiedAt && (
            <div>
              <p>
                Verified {row.payload.verifiedAt} · {row.payload.count} rows
              </p>
              <p className="break-all">
                SHA-256 <code>{row.payload.checksum}</code>
              </p>
              <p>
                {row.status === "archived"
                  ? "Only the private backup remains."
                  : "Local snapshot expires " + row.payload.expiresAt}
              </p>
              <p>
                For recovery, give the snapshot ID to the storage operator. A
                separate empty database is required.
              </p>
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
