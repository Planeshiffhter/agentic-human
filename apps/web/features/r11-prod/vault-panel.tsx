"use client";
import { useEffect, useState, useRef } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { workspaceRequest } from "./workspace-request";
import {
  newRecoveryKey,
  rotate,
  seal,
  unseal,
  type Envelope,
} from "../../lib/r11/batch4/vault-client";

type Row = {
  id: string;
  tenantId: string;
  status: string;
  version: number;
  payload: { objectId: string; envelope: Envelope | null };
};
export function VaultPanel({ endpoint }: { endpoint: string }) {
  const ws = useWorkspaceId();
  return ws ? (
    <Workspace key={ws} workspace={ws} endpoint={endpoint} />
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
  const [rows, show] = useState<Row[] | null>(null);
  const [secret, change] = useState("");
  const [current, enter] = useState("");
  const [next, generate] = useState("");
  const [saved, confirm] = useState(false);
  const [revealed, reveal] = useState("");
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const retry = useRef<Envelope | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  function clear() {
    change("");
    enter("");
    generate("");
    confirm(false);
    reveal("");
    retry.current = null;
  }
  async function run(
    action: "list" | "create" | "open" | "rotate" | "revoke",
    row?: Row,
  ) {
    if (busy || workspace !== getCurrentWsId()) return;
    const controller = new AbortController();
    active.current = controller;
    const valid = () =>
      !controller.signal.aborted && getCurrentWsId() === workspace;
    setBusy(true);
    fail("");
    reveal("");
    try {
      const headers = new Headers({ "content-type": "application/json" });
      let body: string | undefined,
        method = "GET";
      if (action === "create") {
        method = "POST";
        const envelope =
          retry.current ??
          (await seal(workspace, crypto.randomUUID(), 1, next, secret));
        if (!valid()) return;
        retry.current = envelope;
        headers.set("idempotency-key", envelope.objectId);
        body = JSON.stringify({ schemaVersion: 1, envelope });
      } else if (row && action !== "open") {
        method = action === "revoke" ? "DELETE" : "PATCH";
        const envelope =
          action === "rotate" && row.payload.envelope
            ? await rotate(workspace, row.payload.envelope, current, next)
            : undefined;
        body = JSON.stringify({
          schemaVersion: 1,
          action,
          id: row.id,
          expectedVersion: row.version,
          envelope,
        });
      }
      if (!valid()) return;
      const response = await workspaceRequest(endpoint, {
        method,
        body,
        headers,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        cache: "no-store",
        redirect: "error",
      });
      if (!valid()) return;
      if ([401, 403, 404].includes(response.status)) {
        clear();
        show(null);
        fail("Access denied. Check membership and vault permissions.");
        return;
      }
      if (response.status === 409) {
        show(null);
        fail("The object changed. Refresh history before retrying.");
        return;
      }
      if (!response.ok) {
        show(null);
        fail("Vault unavailable. Refresh history before retrying.");
        return;
      }
      const value = await response.json();
      if (!valid()) return;
      const list: Row[] = method === "GET" ? value.records : [value.record];
      if (
        value.tenantId !== workspace ||
        !Array.isArray(list) ||
        list.some((r) => r.tenantId !== workspace)
      )
        throw Error();
      show((previous) =>
        method === "GET"
          ? list
          : [...list, ...(previous ?? []).filter((r) => r.id !== list[0]!.id)],
      );
      if (action === "open") {
        const fresh = list.find((r) => r.id === row?.id)?.payload.envelope;
        if (!fresh) throw Error();
        const decoded = await unseal(workspace, fresh, current);
        if (valid()) reveal(decoded);
      } else if (method !== "GET") clear();
    } catch {
      if (valid())
        fail(
          "Cannot confirm the operation. Check the key and refresh history.",
        );
    } finally {
      if (valid()) setBusy(false);
    }
  }
  return (
    <section aria-label="Private vault" className="space-y-3">
      <h2>Private vault</h2>
      <p>
        Encryption and recovery happen in this browser. Save each new key in
        your password manager before use. Lost keys cannot be restored by an
        administrator.
      </p>
      <fieldset disabled={busy} className="space-y-2">
        <label>
          Secret{" "}
          <input
            className="rounded-md border"
            autoComplete="off"
            type="password"
            value={secret}
            onChange={(e) => {
              change(e.target.value);
              retry.current = null;
            }}
          />
        </label>
        <label>
          Current recovery key{" "}
          <input
            autoComplete="off"
            className="rounded-md border"
            type="password"
            value={current}
            onChange={(e) => {
              enter(e.target.value);
              reveal("");
            }}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            generate(newRecoveryKey());
            retry.current = null;
            confirm(false);
          }}
        >
          Generate new key
        </button>
        {next && (
          <div>
            <label>
              New recovery key{" "}
              <input
                autoComplete="off"
                type="password"
                value={next}
                readOnly
                onFocus={(e) => e.target.select()}
              />
            </label>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(next);
                } catch {
                  fail("Select the new key and copy it manually.");
                }
              }}
            >
              Copy new key
            </button>
            <label>
              <input
                type="checkbox"
                checked={saved}
                onChange={(e) => confirm(e.target.checked)}
              />
              I saved the new key
            </label>
          </div>
        )}
        <div className="flex gap-3">
          <button
            type="button"
            disabled={!secret || !next || !saved}
            onClick={() => void run("create")}
          >
            Seal value
          </button>
          <button type="button" onClick={() => void run("list")}>
            Refresh history
          </button>
          <button type="button" onClick={clear}>
            Clear sensitive fields
          </button>
        </div>
        {rows?.length === 0 && <p>No vault objects.</p>}
        {rows?.map((row) => (
          <article key={row.id} className="flex flex-wrap gap-3 border-t pt-2">
            <code>{row.payload.objectId}</code>
            <span>{row.status}</span>
            <span>Version {row.version}</span>
            {row.payload.envelope && (
              <>
                <button
                  type="button"
                  disabled={!current}
                  onClick={() => void run("open", row)}
                >
                  Decrypt locally
                </button>
                <button
                  type="button"
                  disabled={!current || !next || !saved}
                  onClick={() => void run("rotate", row)}
                >
                  Rotate key
                </button>
                <button type="button" onClick={() => void run("revoke", row)}>
                  Revoke object
                </button>
              </>
            )}
          </article>
        ))}
      </fieldset>
      {busy && (
        <button
          type="button"
          onClick={() => {
            active.current?.abort();
            setBusy(false);
            clear();
          }}
        >
          Cancel
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {revealed && (
        <div>
          <output>{revealed}</output>
          <button type="button" onClick={() => reveal("")}>
            Hide value
          </button>
        </div>
      )}
    </section>
  );
}
