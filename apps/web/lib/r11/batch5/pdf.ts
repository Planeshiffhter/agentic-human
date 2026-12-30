import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  enforceR11AuthGuard,
  createNoStoreJsonResponse as json,
} from "../auth-guard";
import {
  canonicalChecksum,
  constantTimeEqualHex,
  hmacSha256Hex,
  sha256Hex,
} from "../crypto";
import {
  BATCH5_FEATURES,
  F24CreateSchema,
  buildBatch5CloudEvent,
  renderDeterministicReportAst,
} from "./domain";
import type { Batch5Record } from "./repository";
import type { Batch5HandlerDeps } from "./route-factory";

const maxBytes = 8 * 1024 * 1024;
const job = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  tenant_id: z.string(),
  idempotency_key: z.string(),
  status: z.literal("completed"),
  degraded_fallback_used: z.literal(false),
  pdf_profile: z.literal("PDF/A-2b"),
  pdf_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  pdf_bytes: z.int().positive().max(maxBytes),
  payload_json: z.object({ html: z.string(), source_type: z.literal("html") }),
});
const remove = z.strictObject({
  id: z.uuid(),
  expectedVersion: z.int().positive(),
});
const change = remove.extend({ status: z.enum(["archived", "rendered"]) });
const meta = BATCH5_FEATURES.f24;
const reject = (code: string, status: number) =>
  json({ error: { code, message: code } }, status);

async function bounded(response: Response, max: number) {
  const reader = response.body?.getReader();
  if (!reader) throw Error("Empty report response");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks);
      size += value.length;
      if (size > max) throw Error("Report too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
}

// OWN-01 supplies the rendering engine. The application supplies all routing
// and authorization headers and never forwards a caller-selected URL.
async function provider(
  req: Request,
  tenant: string,
  key: string,
  input: { html: string } | { job: string },
) {
  const origin = process.env.R11_R01_ORIGIN;
  const token = process.env.R11_R01_TOKEN;
  if (
    !origin ||
    !token ||
    URL.parse(origin)?.origin !== origin ||
    !origin.startsWith("https://")
  )
    throw Error("R01 unavailable");
  const path = "/api/v2/gootrjberg/chromium-pdf-a-2b";
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(7500)]);
  const render = "html" in input;
  const url = origin + path + (render ? "" : "/" + input.job + "/artifact");
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(url, {
      method: render ? "POST" : "GET",
      signal,
      cache: "no-store",
      redirect: "error",
      headers: {
        authorization: "Bearer " + token,
        "X-Tenant-ID": tenant,
        ...(render
          ? { "content-type": "application/json", "Idempotency-Key": key }
          : {}),
      },
      body: render
        ? JSON.stringify({
            schema_version: "2026-01-v2",
            source_type: "html",
            html: input.html,
            pdf_profile: "PDF/A-2b",
            async: false,
          })
        : undefined,
    });
    if (response.status === 200) return response;
    await response.body?.cancel();
    if (response.status === 409 && render) return null;
    if (
      attempt === 3 ||
      response.headers.has("retry-after") ||
      (response.status !== 429 && response.status < 500)
    )
      break;
    await delay((30 << attempt) * (0.5 + Math.random()), undefined, { signal });
  }
  throw Error("R01 did not complete the request");
}

function verify(row: Batch5Record) {
  const { tenantId, idempotencyKey, status, payload, version } = row;
  if (
    canonicalChecksum({
      tenantId,
      idempotencyKey,
      status,
      payload,
      version,
    }) !== row.auditChecksum
  )
    throw Error("Export manifest changed");
}

export function pdfHandlers(deps: () => Promise<Batch5HandlerDeps>) {
  async function run(
    req: Request,
    operation: "POST" | "GET" | "PATCH" | "DELETE",
  ) {
    const started = performance.now();
    const params = new URL(req.url).searchParams;
    const { authLookup, signingSecret, repo } = await deps();
    const auth = await enforceR11AuthGuard(req, {
      lookup: authLookup,
      signingSecret,
      targetTenantId: params.get("tenantId") ?? undefined,
      requiredRole: operation === "DELETE" ? "admin" : "member",
    });
    if (!auth.ok) return auth.response;
    const { actorId, tenantId } = auth.principal;
    const charge = (recordId: string | null) =>
      repo.appendUsageLedger({
        tenantId,
        actorId,
        featureId: meta.featureId,
        operation,
        recordId,
        unitsConsumed: operation === "POST" ? 1 : 0,
        latencyMs: Math.round(performance.now() - started),
      });
    const mac = (row: Batch5Record, expiry: number) =>
      hmacSha256Hex(
        JSON.stringify([
          "R11-F24",
          tenantId,
          actorId,
          row.id,
          row.version,
          row.auditChecksum,
          expiry,
        ]),
        signingSecret,
      );
    const view = (row: Batch5Record) => {
      verify(row);
      const { id, version, status, payload, auditChecksum } = row;
      const expiry = Date.now() + 300000;
      const artifact =
        status === "rendered"
          ? meta.routePath +
            "?artifact=" +
            id +
            "&expires=" +
            expiry +
            "&signature=" +
            mac(row, expiry)
          : undefined;
      return {
        id,
        tenantId,
        status,
        version,
        auditChecksum,
        artifact,
        payload: {
          reportTitle: payload.reportTitle,
          brandName: payload.brandName,
          renderDigest: payload.renderDigest,
          pdfSha256: payload.pdfSha256,
          pdfBytes: payload.pdfBytes,
        },
      };
    };
    if (operation === "GET") {
      const artifact = params.get("artifact");
      if (artifact === null) {
        const records = (await repo.exportJobs(tenantId, actorId)).map(view);
        await charge(null);
        return json({ tenantId, featureId: meta.featureId, records }, 200);
      }
      const expiry = Number(params.get("expires"));
      if (
        !z.uuid().safeParse(artifact).success ||
        !Number.isSafeInteger(expiry) ||
        expiry <= Date.now()
      )
        return reject("LINK_EXPIRED", 403);
      const [row] = await repo.exportJobs(tenantId, actorId, artifact);
      if (
        !row ||
        row.status !== "rendered" ||
        !constantTimeEqualHex(mac(row, expiry), params.get("signature") ?? "")
      )
        return reject("LINK_DENIED", 403);
      verify(row);
      const id = job.shape.id.parse(row.payload.job);
      const res = await provider(req, tenantId, row.idempotencyKey, {
        job: id,
      });
      if (
        !res ||
        res.headers.get("content-type")?.split(";")[0] !== "application/pdf"
      )
        throw Error("Invalid PDF response");
      const bytes = await bounded(res, maxBytes);
      if (
        bytes.length !== row.payload.pdfBytes ||
        sha256Hex(bytes) !== row.payload.pdfSha256 ||
        !bytes.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
        !bytes.subarray(-1024).includes("%%EOF")
      )
        throw Error("Artifact verification failed");
      if (Date.now() >= expiry) return reject("LINK_EXPIRED", 403);
      await charge(row.id);
      return new Response(new Uint8Array(bytes), {
        headers: {
          "cache-control": "no-store",
          "content-type": "application/pdf",
          "content-disposition": 'attachment; filename="report.pdf"',
          "x-content-type-options": "nosniff",
        },
      });
    }
    const raw = await req.json().catch(() => null);
    if (operation === "PATCH" || operation === "DELETE") {
      const parsed = (operation === "DELETE" ? remove : change).safeParse(raw);
      if (!parsed.success) return reject("INVALID_EXPORT_UPDATE", 400);
      const { id, expectedVersion } = parsed.data;
      const [row] = await repo.exportJobs(tenantId, actorId, id, true);
      if (!row) return reject("NOT_FOUND", 404);
      verify(row);
      const result = await repo.updateWithOptimisticLock("f24", {
        tenantId,
        id,
        expectedVersion,
        payloadPatch: {},
        status: operation === "DELETE" ? "deleted" : change.parse(raw).status,
      });
      if (!result.ok) return reject("VERSION_CONFLICT", 409);
      await charge(id);
      return json({ record: view(result.record) }, 200);
    }
    const input = F24CreateSchema.safeParse(raw);
    const key = req.headers.get("idempotency-key")?.trim();
    if (!input.success || !key) return reject("INVALID_EXPORT_REQUEST", 400);
    const { htmlMarkup, renderDigest } = renderDeterministicReportAst(
      input.data,
    );
    const idempotencyKey = canonicalChecksum([
      "R11-F24",
      tenantId,
      actorId,
      key,
    ]);
    const existing = await repo.findByIdempotencyKey(
      "f24",
      tenantId,
      idempotencyKey,
    );
    if (existing) {
      if (
        existing.payload.renderDigest !== renderDigest ||
        existing.status === "deleted"
      )
        return reject("IDEMPOTENCY_CONFLICT", 409);
      return json({ record: view(existing), replayed: true }, 200);
    }
    const res = await provider(req, tenantId, idempotencyKey, {
      html: htmlMarkup,
    });
    if (!res) return reject("IDEMPOTENCY_CONFLICT", 409);
    const result = job.parse(
      JSON.parse((await bounded(res, 16 * 1024 * 1024)).toString("utf8")),
    );
    if (
      result.tenant_id !== tenantId ||
      result.idempotency_key !== idempotencyKey ||
      result.payload_json.html !== htmlMarkup
    )
      throw Error("Render input mismatch");
    const created = await repo.create("f24", {
      tenantId,
      idempotencyKey,
      status: "rendered",
      payload: {
        actorId,
        htmlMarkup,
        renderDigest,
        job: result.id,
        pdfSha256: result.pdf_sha256,
        pdfBytes: result.pdf_bytes,
        reportTitle: input.data.reportTitle,
        brandName: input.data.brandName,
      },
    });
    if (created.replayed) return reject("IDEMPOTENCY_CONFLICT", 409);
    await charge(created.record.id);
    return json(
      {
        record: view(created.record),
        replayed: false,
        cloudEvent: buildBatch5CloudEvent("f24", tenantId, created.record.id, {
          renderDigest,
        }),
      },
      201,
    );
  }
  const handle =
    (method: "GET" | "POST" | "PATCH" | "DELETE") =>
    async (request: Request) => {
      try {
        return await run(request, method);
      } catch {
        return json(
          {
            error: {
              code: "OWN01_PROVIDER_UNAVAILABLE",
              retryable: true,
              degraded_fallback_used: false,
              correlation_id: randomUUID(),
            },
          },
          503,
        );
      }
    };
  return {
    GET: handle("GET"),
    POST: handle("POST"),
    PATCH: handle("PATCH"),
    DELETE: handle("DELETE"),
  };
}
