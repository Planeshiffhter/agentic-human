"use client";
import { useEffect, useRef, useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { getCurrentWsId } from "@multica/core/platform";
import { z } from "zod";
import { workspaceRequest } from "./workspace-request";

const receipt = z.object({
  id: z.uuid(),
  tenantId: z.string(),
  version: z.int().positive(),
  status: z.enum(["rendered", "archived", "deleted"]),
  payload: z.object({ reportTitle: z.string(), brandName: z.string() }),
  artifact: z.string().optional(),
});
type Receipt = z.infer<typeof receipt>;
type Submission = { body: string; key: string };

export function PdfPanel({ endpoint }: { endpoint: string }) {
  const workspace = useWorkspaceId();
  return workspace ? (
    <Reports key={workspace} workspace={workspace} endpoint={endpoint} />
  ) : null;
}

function Reports({
  workspace,
  endpoint,
}: {
  workspace: string;
  endpoint: string;
}) {
  const [rows, update] = useState<Receipt[]>([]);
  const [retry, remember] = useState<Submission | null>(null);
  const [message, notify] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function send(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    submission?: Submission,
    download?: string,
  ) {
    if (active.current || getCurrentWsId() !== workspace) return;
    const controller = new AbortController();
    active.current = controller;
    const valid = () =>
      !controller.signal.aborted && getCurrentWsId() === workspace;
    setBusy(true);
    notify("");
    try {
      if (download && !download.startsWith(endpoint + "?artifact="))
        throw Error();
      const response = await workspaceRequest(download ?? endpoint, {
        method,
        cache: "no-store",
        signal: controller.signal,
        redirect: "error",
        headers: submission
          ? {
              "content-type": "application/json",
              "idempotency-key": submission.key,
            }
          : {},
        body: submission?.body,
      });
      if (!valid()) return;
      if (!response.ok) {
        if ([401, 403].includes(response.status)) {
          update([]);
          remember(null);
        }
        notify(
          response.status === 403
            ? "Access denied or link expired. Refresh reports."
            : response.status === 409
              ? "Report changed. Refresh reports."
              : "Request failed. Try again.",
        );
        return;
      }
      if (download) {
        if (response.headers.get("content-type") !== "application/pdf")
          throw Error();
        const blob = await response.blob();
        if (!valid()) return;
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "report.pdf";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        return;
      }
      const data: unknown = await response.json();
      if (!valid()) return;
      const received =
        method === "GET"
          ? z.object({ records: z.array(receipt) }).parse(data).records
          : [z.object({ record: receipt }).parse(data).record];
      if (received.some((row) => row.tenantId !== workspace)) {
        update([]);
        throw Error();
      }
      update((previous) =>
        method === "GET"
          ? received
          : [
              ...received.filter((row) => row.status !== "deleted"),
              ...previous.filter((row) => row.id !== received[0]?.id),
            ],
      );
      if (method === "POST") remember(null);
    } catch {
      if (valid())
        notify("No confirmation. Retry the same request or refresh reports.");
    } finally {
      active.current = null;
      if (valid()) setBusy(false);
    }
  }
  return (
    <section aria-label="PDF reports" className="space-y-3">
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const request = {
            key: crypto.randomUUID(),
            body: JSON.stringify({
              reportTitle: data.get("title"),
              brandName: data.get("brand"),
              sections: [
                { heading: data.get("heading"), body: data.get("body") },
              ],
            }),
          };
          remember(request);
          void send("POST", request);
        }}
      >
        <label>
          Report title <input name="title" required maxLength={200} />
        </label>
        <label>
          Brand{" "}
          <input
            name="brand"
            required
            maxLength={120}
            defaultValue="Kestrel R11"
          />
        </label>
        <label>
          Heading{" "}
          <input
            name="heading"
            required
            maxLength={160}
            defaultValue="Overview"
          />
        </label>
        <label>
          Report content <textarea required name="body" maxLength={4000} />
        </label>
        <button disabled={busy}>Create PDF</button>
      </form>
      {retry && (
        <button disabled={busy} onClick={() => void send("POST", retry)}>
          Retry original export
        </button>
      )}
      <button disabled={busy} onClick={() => void send("GET")}>
        Refresh reports
      </button>
      <p role="status">{message}</p>
      {rows.map((row) => {
        const archived = row.status === "archived";
        const change = (remove: boolean) =>
          void send(remove ? "DELETE" : "PATCH", {
            key: crypto.randomUUID(),
            body: JSON.stringify({
              id: row.id,
              expectedVersion: row.version,
              ...(remove ? {} : { status: archived ? "rendered" : "archived" }),
            }),
          });
        return (
          <article key={row.id} className="flex flex-wrap gap-3">
            <strong>{row.payload.reportTitle}</strong> {row.payload.brandName}
            {row.artifact && (
              <button
                disabled={busy}
                onClick={() => void send("GET", undefined, row.artifact)}
              >
                Download PDF
              </button>
            )}
            <button disabled={busy} onClick={() => change(false)}>
              {archived ? "Restore" : "Archive"}
            </button>
            <button disabled={busy} onClick={() => change(true)}>
              Delete report
            </button>
          </article>
        );
      })}
    </section>
  );
}
