import { createNoStoreJsonResponse as json } from "../auth-guard";
import { canonicalChecksum, constantTimeEqualHex, sha256Hex } from "../crypto";
import { ARTIFACT_LIMIT, CacheAddress, cacheKey, evaluateHermeticBuildCache, F48CreateSchema } from "./domain";
import type { Batch10Record, PgBatch10Repository } from "./repository";

const requestLimit = 4 * Math.ceil(ARTIFACT_LIMIT / 3) + 4096;

// Reject chunked uploads as soon as they exceed the encoded limit. Content-Length alone
// is neither required nor trusted. Don't hold the workspace lock for a stalled stream.
export async function cacheBody(request: Request, limit = requestLimit) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const timeout = AbortSignal.timeout(7500);
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  timeout.addEventListener("abort", cancel);
  try {
    if (Number(request.headers.get("content-length")) > limit) throw new RangeError();
    for (;;) {
      const chunk = await reader.read();
      if (timeout.aborted || request.signal.aborted) throw new Error("Upload interrupted");
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > limit) throw new RangeError();
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch (e) {
    cancel();
    if (e instanceof RangeError) return json({ error: "ARTIFACT_TOO_LARGE" }, 413);
    if (timeout.aborted) return json({ error: "UPLOAD_TIMEOUT" }, 408);
    return json({ error: "INVALID_JSON" }, 400);
  } finally {
    timeout.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export function metadata(record: Batch10Record) {
  const payload = { ...record.payload };
  delete payload.artifactBase64;
  return { ...record, payload };
}

function verifiedBytes(record: Batch10Record, tenantId: string, key: string) {
  const { status, payload, version, auditChecksum } = record;
  if (record.tenantId !== tenantId || record.idempotencyKey !== key || payload.casKey !== key ||
      !constantTimeEqualHex(auditChecksum, canonicalChecksum({ tenantId, idempotencyKey: key, status, payload, version }))) return null;
  const { toolchain, toolchainVersion, target, inputDigest, expectedContentHash, artifactBase64 } = payload;
  const input = F48CreateSchema.safeParse({ toolchain, toolchainVersion, target, inputDigest, expectedContentHash, artifactBase64 });
  if (!input.success || cacheKey(tenantId, input.data) !== key) return null;
  const check = evaluateHermeticBuildCache(input.data, tenantId);
  return check.contentHashVerified && check.size === payload.size ? Buffer.from(input.data.artifactBase64, "base64") : null;
}

export async function downloadArtifact(
  params: URLSearchParams, repo: PgBatch10Repository,
  { tenantId, actorId }: { tenantId: string; actorId: string }, start: number
) {
  params.delete("tenantId");
  if (!params.size) return null;
  const address = CacheAddress.safeParse(Object.fromEntries(params));
  if (params.size !== 5 || !address.success) return json({ error: "INVALID_CACHE_ADDRESS" }, 400);
  const key = cacheKey(tenantId, address.data);
  const record = await repo.findByIdempotencyKey("f48", tenantId, key);
  if (!record || record.status !== "verified") return json({ error: "CACHE_MISS" }, 404);
  const bytes = verifiedBytes(record, tenantId, key);
  if (!bytes) return json({ error: "CACHE_INTEGRITY_FAILURE" }, 409);
  await repo.recordUsageLedger({
    tenantId, actorId, featureId: "R11-F48", recordId: record.id,
    operation: "cache_hit", unitsConsumed: 0, latencyMs: performance.now() - start,
  });
  return new Response(new Uint8Array(bytes), { headers: {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": 'attachment; filename="' + address.data.expectedContentHash + '.bin"',
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  } });
}

export async function validateCacheWrite(
  repo: PgBatch10Repository, record: Batch10Record,
  operation: string, actorId: string, key: string
) {
  const previous = await repo.cacheRetry(record.tenantId, actorId, operation);
  if (previous && previous !== record.id) return json({ error: "IDEMPOTENCY_CONFLICT" }, 409);
  if (record.status !== "verified" || !verifiedBytes(record, record.tenantId, key)) {
    return json({ error: "CACHE_UNAVAILABLE" }, 409);
  }
  return null;
}
