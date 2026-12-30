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
    sourceId: string;
    templateName: string;
    cursor: number;
    total: number;
    invalidRows: number[];
    results: {
      row: number;
      externalId?: string;
      issueId?: string;
      outcome: string;
    }[];
    importedItemCount: number;
    duplicates: number;
    failed: number;
    progressPercent: number;
  };
};
export function ImportPanel({ endpoint }: { endpoint: string }) {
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
  const [format, setFormat] = useState("json");
  const [content, paste] = useState("");
  const [template, choose] = useState("Custom");
  function fill(name: string) {
    choose(name);
    setFormat("json");
    paste(
      JSON.stringify(
        (name === "Launch"
          ? [
              "Prepare the release",
              "Verify the deployment",
              "Publish release notes",
            ]
          : ["Reproduce the issue", "Add a regression test", "Verify the fix"]
        ).map((title, i) => ({
          id: name.toLowerCase() + "-" + (i + 1),
          title,
        })),
        null,
        2,
      ),
    );
  }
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
        templateName: template,
        sourceId: name.trim(),
        sourceFormat: format,
        content: content.trim(),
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
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(15000),
        ]),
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
      if (method === "POST") {
        paste("");
        choose("Custom");
        setFormat("json");
      }
    } catch {
      if (valid()) fail("No confirmation. Refresh history before retrying.");
    } finally {
      if (valid()) pending(false);
    }
  }
  return (
    <section aria-label="Import issues" className="space-y-3">
      <h2 className="font-medium">Import issues</h2>
      <p>
        Choose a template or paste an export. Reuse the source name for each
        retry so previously imported IDs are recognized. Previewing creates no
        issues.
      </p>
      <label>
        Source name{" "}
        <input
          className="rounded-md border p-1"
          placeholder="sprint-2026"
          disabled={busy}
          value={name}
          maxLength={80}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <div className="flex gap-3">
        <button type="button" disabled={busy} onClick={() => fill("Launch")}>
          Launch template
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => fill("Bug triage")}
        >
          Bug triage template
        </button>
      </div>
      <label>
        File format{" "}
        <select
          value={format}
          disabled={busy}
          onChange={(e) => {
            setFormat(e.target.value);
            choose("Custom");
          }}
        >
          <option value="json">JSON array</option>
          <option value="csv">CSV</option>
          <option value="markdown">Markdown</option>
          <option value="linear">Linear JSON</option>
        </select>
      </label>
      <p>
        {format === "markdown"
          ? "Paste one bullet per task. Matching titles share an ID."
          : format === "linear"
            ? "Paste the issues.nodes object or an array of exported issues."
            : "Include id and title. Optional fields are description and priority."}
      </p>
      <label>
        Issue data{" "}
        <textarea
          className="block w-full rounded-md border p-2 font-mono"
          disabled={busy}
          rows={7}
          maxLength={262144}
          value={content}
          onChange={(e) => paste(e.target.value)}
        />
      </label>
      <div className="flex gap-3">
        <button
          type="button"
          disabled={busy || !name.trim() || !content.trim()}
          onClick={() => void run("POST")}
        >
          Preview import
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

      {rows?.length === 0 && <p>No imports for this account.</p>}
      {rows?.map((row) => (
        <article key={row.id} className="space-y-2 border-t pt-3">
          <h3>{row.payload.sourceId}</h3>
          <p>
            {row.payload.templateName} · <span>{row.status}</span>
          </p>
          <progress
            value={row.payload.progressPercent}
            max={100}
            aria-label="Import progress"
          />
          <p>
            {row.payload.cursor} of {row.payload.total} processed ·{" "}
            {row.payload.importedItemCount} created · {row.payload.duplicates}{" "}
            {row.payload.duplicates === 1 ? "duplicate" : "duplicates"} ·{" "}
            {row.payload.failed} failed
          </p>
          {row.payload.invalidRows.length > 0 && (
            <p>
              Rows with invalid data will be skipped. Check rows{" "}
              {row.payload.invalidRows.join(", ")}.
            </p>
          )}
          {["preview", "in_progress"].includes(row.status) && (
            <div className="flex gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => void run("PATCH", row, "resume")}
              >
                {row.status === "preview"
                  ? "Import first batch"
                  : "Resume import"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run("DELETE", row, "cancel")}
              >
                Cancel remaining rows
              </button>
            </div>
          )}
          {row.payload.results.length > 0 && (
            <details>
              <summary>View source IDs and results</summary>
              <ol>
                {row.payload.results.map((r) => (
                  <li key={r.row}>
                    Row {r.row} · {r.externalId} · {r.outcome}{" "}
                    {r.issueId && <code>{r.issueId}</code>}
                  </li>
                ))}
              </ol>
            </details>
          )}
          {row.status === "partial" && (
            <p>
              Correct the failed rows and preview again using the same source.
              Existing issues will be left unchanged.
            </p>
          )}
        </article>
      ))}
    </section>
  );
}
