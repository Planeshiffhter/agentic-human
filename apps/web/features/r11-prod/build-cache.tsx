"use client";

import { parseWithFallback } from "@multica/core/api/schema";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, type FormEvent } from "react";
import { z } from "zod";
import { workspaceRequest } from "./workspace-request";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const entry = z.object({
  id: z.string().uuid(), version: z.number().int().positive(),
  status: z.enum(["verified", "invalidated"]),
  payload: z.object({
    toolchain: z.enum(["bazel", "cargo", "pnpm"]), toolchainVersion: z.string(),
    target: z.string(), inputDigest: hash, expectedContentHash: hash,
    size: z.number().int().positive().max(4194304),
  }),
});
const listing = z.object({ records: z.array(entry) });
type Entry = z.infer<typeof entry>;
const control = "rounded-md border px-3 py-2 text-sm disabled:opacity-50";
const unavailable = "Cache unavailable. Check your connection and retry.";

async function digest(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function encode(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 16384) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  }
  return btoa(chunks.join(""));
}

async function checked(path: string, workspace: string, signal: AbortSignal, init: RequestInit = {}) {
  if (getCurrentWsId() !== workspace) throw new Error("Workspace changed. Reload the cache.");
  const response = await workspaceRequest(path, { ...init, signal, cache: "no-store" });
  if (response.status === 401 || response.status === 403) throw new Error("Access denied. Check your workspace role.");
  if (response.status === 404 || response.status === 409) throw new Error("Artifact missing, changed or damaged. Refresh before retrying.");
  if (response.status === 400 || response.status === 413) throw new Error("Check the input digest, target and artifact size.");
  if (!response.ok) throw new Error(unavailable);
  return response;
}

export function BuildCache({ endpoint }: { readonly endpoint: string }) {
  const workspace = useWorkspaceId();
  return <WorkspaceCache key={workspace} endpoint={endpoint} workspace={workspace} />;
}

type Operation = { action: "upload"; form: FormData } |
  { action: "download" | "toggle" | "delete"; record: Entry };

function WorkspaceCache({ endpoint, workspace }: { endpoint: string; workspace: string }) {
  const active = useRef<AbortController | null>(null);
  const token = useRef<string | null>(null);
  const retry = useRef<Operation | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  const list = useQuery({
    queryKey: ["r11", workspace, "build-cache"], retry: false, gcTime: 0,
    queryFn: async ({ signal }) => {
      const res = await checked(endpoint, workspace, AbortSignal.any([signal, AbortSignal.timeout(12000)]));
      const data = parseWithFallback<z.infer<typeof listing> | null>(await res.json(), listing, null, { endpoint });
      if (!data) throw new Error(unavailable);
      return data.records;
    },
  });

  const change = useMutation({
    retry: false, gcTime: 0,
    mutationFn: async (op: Operation) => {
      const controller = new AbortController();
      active.current = controller;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
      const request = (path: string, init?: RequestInit) => checked(path, workspace, signal, init);
      try {
        if (op.action === "download") {
          const { toolchain, toolchainVersion, target, inputDigest, expectedContentHash, size } = op.record.payload;
          const query = new URLSearchParams({ toolchain, toolchainVersion, target, inputDigest, expectedContentHash });
          const data = await (await request(endpoint + "?" + query)).arrayBuffer();
          if (data.byteLength !== size || await digest(data) !== expectedContentHash) {
            throw new Error("Download failed verification. No file was saved.");
          }
          signal.throwIfAborted();
          if (workspace !== getCurrentWsId()) throw new Error("Workspace changed.");
          const link = document.createElement("a");
          const url = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
          link.href = url;
          link.download = expectedContentHash + ".bin";
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          return "Download verified.";
        }
        const headers = new Headers({ "content-type": "application/json" });
        let body: string;
        let method: string;
        if (op.action === "upload") {
          const file = op.form.get("artifact");
          if (!(file instanceof File) || file.size === 0 || file.size > 4194304) {
            throw new Error("Choose a non-empty file up to 4 MiB.");
          }
          const buffer = await file.arrayBuffer();
          token.current ??= crypto.randomUUID();
          headers.set("idempotency-key", token.current);
          method = "POST";
          body = JSON.stringify({
            toolchain: op.form.get("toolchain"), toolchainVersion: op.form.get("version"),
            target: op.form.get("target"), inputDigest: op.form.get("input"),
            expectedContentHash: await digest(buffer), artifactBase64: encode(buffer),
          });
        } else {
          const { id, status, version } = op.record;
          method = op.action === "delete" ? "DELETE" : "PATCH";
          body = JSON.stringify({ id, expectedVersion: version,
            status: method === "DELETE" ? undefined : status === "verified" ? "invalidated" : "verified" });
        }
        const result = await request(endpoint, { method, headers, body });
        const schema = method === "DELETE" ? z.object({ deleted: z.literal(true) }) : z.object({ record: entry });
        if (!parseWithFallback<unknown>(await result.json(), schema, null, { endpoint })) throw new Error(unavailable);
        signal.throwIfAborted();
        if (op.action === "upload") token.current = null;
        return method === "DELETE" ? "Artifact removed." : method === "POST" ? "Artifact verified." : "Availability updated.";
      } finally {
        active.current = null;
      }
    },
    onSuccess: async () => { retry.current = null; await list.refetch(); },
  });

  function run(op: Operation) {
    retry.current = op;
    change.mutate(op);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    run({ action: "upload", form: new FormData(event.currentTarget) });
  }
  const pending = list.isFetching || change.isPending;
  const error = list.error ?? change.error;
  return (
    <section aria-label="Build artifacts" aria-busy={pending} className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Workspace build cache</h2>
        <button className={control} disabled={pending} onClick={() => {
          retry.current = null; change.reset(); void list.refetch();
        }}>Refresh cache</button>
      </div>
      {pending && <p role="status">Checking artifacts… {change.isPending &&
        <button className={control} onClick={() => active.current?.abort()}>Cancel</button>}</p>}
      {error && <p role="alert" className="text-sm text-destructive">
        {error.name === "AbortError" ? "Canceled. Refresh to check whether the write finished." :
          error.name === "TimeoutError" || error instanceof TypeError ? unavailable : error.message}{" "}
        <button disabled={pending} className={control} onClick={() => {
          if (change.error && retry.current && !list.error) run(retry.current);
          else { change.reset(); void list.refetch(); }
        }}>Retry</button>
      </p>}
      {!pending && !error && change.data && <p role="status">{change.data}</p>}
      <form onSubmit={submit} onChange={() => { token.current = null; retry.current = null; change.reset(); }}>
        <fieldset disabled={pending || !!list.error} className="grid gap-3 rounded-md border p-4 md:grid-cols-2">
          <legend className="px-1 text-sm">Upload a trusted build output as an administrator</legend>
          <label className="grid gap-1">Toolchain<select name="toolchain" className={control}>
            <option>pnpm</option><option>cargo</option><option>bazel</option>
          </select></label>
          <label className="grid gap-1">Version<input required maxLength={128} name="version" className={control} /></label>
          <label className="grid gap-1">Target<input required maxLength={128} name="target" className={control} /></label>
          <label className="grid gap-1">Input SHA-256<input required name="input" pattern="[a-f0-9]{64}" className={control} /></label>
          <label className="grid gap-1">Artifact (up to 4 MiB)<input name="artifact" type="file" required className={control} /></label>
          <button className={control + " self-end bg-primary text-primary-foreground"}>Verify and upload</button>
        </fieldset>
      </form>
      {!error && !list.isFetching && list.data?.length === 0 && <p>No artifacts yet.</p>}
      {!error && !list.isFetching && list.data?.map(record => (
        <article key={record.id} className="grid gap-2 rounded-md border p-4 text-sm">
          <h3 className="font-semibold">{record.payload.toolchain} {record.payload.toolchainVersion} · {record.payload.target}</h3>
          <p>{record.status} · {record.payload.size} bytes · revision {record.version}</p>
          <code className="break-all">Input {record.payload.inputDigest}</code>
          <code className="break-all">SHA-256 {record.payload.expectedContentHash}</code>
          <div className="flex flex-wrap gap-2">
            <button className={control} disabled={pending || record.status !== "verified"}
              onClick={() => run({ action: "download", record })}>Verify and download</button>
            <button className={control} disabled={pending}
              onClick={() => run({ action: "toggle", record })}>{record.status === "verified" ? "Invalidate" : "Restore"}</button>
            <button className={control + " text-destructive"} disabled={pending} onClick={() => {
              if (window.confirm("Remove this build artifact from this workspace?")) run({ action: "delete", record });
            }}>Remove</button>
          </div>
        </article>
      ))}
    </section>
  );
}
