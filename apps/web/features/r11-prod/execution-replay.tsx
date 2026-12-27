"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { workspaceRequest } from "./workspace-request";

const receipt = z.object({
  id: z.string(), version: z.number().int().positive(),
  auditChecksum: z.string().regex(/^[a-f0-9]{64}$/),
  prevChecksum: z.string().regex(/^(?:GENESIS|[a-f0-9]{64})$/),
  createdAt: z.string(),
  payloadJson: z.object({
    kind: z.enum(["daemon", "annotation"]), runId: z.string(), stepSummary: z.string(),
    sequence: z.number().optional(), sourceDigest: z.string().optional(),
    createdBy: z.string().optional(),
  }),
});
const historySchema = z.object({
  schemaVersion: z.literal(1), items: z.array(receipt), next: z.number().int().positive().nullable(),
});
type Page = z.infer<typeof historySchema>;

function problem(status: number) {
  if (status === 401 || status === 403) return "You need operator access to view this workspace’s execution history.";
  if (status === 409) return "The history changed or failed verification. Refresh before continuing.";
  if (status === 429) return "Too many requests. Wait a moment and retry.";
  return "Execution history is unavailable. Retry when the service recovers.";
}

export function ExecutionReplay({ endpoint }: { readonly endpoint: string }) {
  const [page, setPage] = useState<Page | null>(null);
  const [runId, setRunId] = useState("");
  const [summary, setSummary] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState(false);
  const [latest, setLatest] = useState(true);
  const active = useRef<AbortController | null>(null);
  const retry = useRef<{ key: string; body: string } | null>(null);

  const perform = useCallback(async (before?: number, note?: { key: string; body: string }) => {
    active.current?.abort();
    const operation = new AbortController();
    active.current = operation;
    const { signal } = operation;
    setPending(true);
    setError("");
    setNotice("");
    try {
      if (note) {
        const result = await workspaceRequest(endpoint, {
          method: "POST", body: note.body, signal,
          headers: { "Content-Type": "application/json", "Idempotency-Key": note.key },
        });
        if (signal.aborted) return;
        if (!result.ok) {
          if (result.status === 401 || result.status === 403) setPage(null);
          if (result.status === 409) retry.current = null;
          setError(problem(result.status));
          return;
        }
        receipt.parse((await result.json()).item);
        if (signal.aborted) return;
        retry.current = null;
        setSummary("");
        setNotice("Annotation recorded.");
      }
      const response = await workspaceRequest(before ? endpoint + "?before=" + before : endpoint, {
        method: "GET", cache: "no-store", signal,
      });
      if (signal.aborted) return;
      if (!response.ok) {
        setPage(null);
        setError(problem(response.status));
        return;
      }
      const data = historySchema.parse(await response.json());
      if (!signal.aborted) {
        setLatest(!before);
        setPage(data);
      }
    } catch {
      if (!signal.aborted) {
        setPage(null);
        setError(problem(503));
      }
    } finally {
      if (active.current === operation) setPending(false);
    }
  }, [endpoint]);

  useEffect(() => {
    void perform();
    return () => active.current?.abort();
  }, [perform]);

  function annotate(event: FormEvent) {
    event.preventDefault();
    if (!latest || !page || pending || !runId.trim() || !summary.trim()) return;
    const body = JSON.stringify({
      schemaVersion: 1, runId: runId.trim(), stepSummary: summary.trim(),
      expectedVersion: page.items[0]?.version ?? 0,
    });
    const note = retry.current ?? { key: crypto.randomUUID(), body };
    retry.current = note;
    void perform(undefined, note);
  }

  return (
    <section aria-label="Execution history" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">Execution history</h2>
        {pending ? (
          <button type="button" onClick={() => active.current?.abort()}>Cancel request</button>
        ) : (
          <button type="button" onClick={() => void perform()}>{error ? "Retry" : "Refresh history"}</button>
        )}
      </div>
      {pending && <p role="status">Checking history…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      {page && latest && (
        <form onSubmit={annotate} className="flex flex-wrap items-end gap-3 rounded-md border p-4">
          <label className="grid gap-1 text-sm">Run ID
            <input required maxLength={128} disabled={pending} className="rounded-md border p-2" value={runId}
              onChange={(e) => { retry.current = null; setRunId(e.target.value); }} />
          </label>
          <label className="grid min-w-52 flex-1 gap-1 text-sm">Annotation
            <input required maxLength={500} disabled={pending} className="rounded-md border p-2" value={summary}
              onChange={(e) => { retry.current = null; setSummary(e.target.value); }} />
          </label>
          <button disabled={pending || !summary.trim() || !runId.trim()} type="submit"
            className="rounded-md bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50">
            Append annotation
          </button>
          <p className="w-full text-xs text-muted-foreground">History is permanent. Use a new annotation to correct an earlier one.</p>
        </form>
      )}
      {page && !page.items.length && <p>No execution events yet.</p>}
      <ol className="space-y-3">
        {page?.items.map(({ id, version, auditChecksum, prevChecksum, payloadJson: item, createdAt }) => (
          <li key={id} className="space-y-1 break-words rounded-md border p-4 text-sm">
            <div className="font-medium">#{version} · {item.kind === "daemon" ? `Daemon step ${item.sequence}` : "Human annotation"} · {item.runId}</div>
            <p>{item.stepSummary}</p>
            <details>
              <summary className="cursor-pointer text-xs">Verify receipt</summary>
              <div className="space-y-1 break-all font-mono text-xs">
                <p>{createdAt}</p>
                <p>SHA-256 {auditChecksum}</p>
                <p>Previous {prevChecksum}</p>
                {item.sourceDigest && <p>Source {item.sourceDigest}</p>}
                {item.createdBy && <p>Author {item.createdBy}</p>}
              </div>
            </details>
          </li>
        ))}
      </ol>
      {page?.next && <button disabled={pending} type="button" onClick={() => void perform(page.next ?? undefined)}>Older events</button>}
    </section>
  );
}
