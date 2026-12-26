import { canonicalChecksum } from "../crypto";
import { createNoStoreJsonResponse as json } from "../auth-guard";
import { F62CreateSchema } from "./domain";
import type { PgBatch13Repository } from "./repository";

export function graphKey(repoSlug: string) {
  return "graph:" + canonicalChecksum(repoSlug);
}

export async function readGraphBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const timeout = AbortSignal.timeout(4000);
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  timeout.addEventListener("abort", cancel);
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const chunk = await reader.read();
      if (timeout.aborted || request.signal.aborted) return json({ error: "UPLOAD_TIMEOUT" }, 408);
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > 1048576) {
        cancel();
        return json({ error: "SNAPSHOT_TOO_LARGE" }, 413);
      }
      chunks.push(chunk.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } finally {
    timeout.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export async function queryGraph(
  params: URLSearchParams, repo: PgBatch13Repository, tenantId: string, actorId: string,
) {
  const start = performance.now();
  const repoSlug = params.get("repoSlug");
  const commitSha = params.get("commitSha");
  const symbol = params.get("symbol");
  if (!repoSlug || !commitSha || !symbol || symbol.length > 320) return json({ error: "MISSING_LOCATOR" }, 400);
  const idempotencyKey = graphKey(repoSlug);
  const record = await repo.graph(tenantId, idempotencyKey);
  if (!record || record.payloadJson.commitSha !== commitSha) return json({ error: "UNKNOWN_REVISION" }, 404);
  const featureId = "R11-F62";
  const payloadJson = record.payloadJson;
  if (record.auditChecksum !== canonicalChecksum({ featureId, tenantId, idempotencyKey, payloadJson })) {
    return json({ error: "DAMAGED_INDEX" }, 409);
  }
  const { schemaVersion, expectedVersion, indexerEngine, symbols, symbolEdges } = payloadJson;
  const snapshot = F62CreateSchema.parse({ repoSlug, commitSha, schemaVersion, expectedVersion, indexerEngine, symbols, symbolEdges });
  const nodes = new Map(snapshot.symbols.map(node => [node.id, node]));
  const matches = nodes.has(symbol) ? [nodes.get(symbol)!] : snapshot.symbols.filter(node => node.name === symbol);
  if (!matches.length) return json({ error: "UNKNOWN_SYMBOL" }, 404);
  const ids = new Set(matches.map(node => node.id));
  const edges = snapshot.symbolEdges.filter(e => ids.has(e.fromSymbol) || ids.has(e.toSymbol));
  const neighbors = new Set(edges.flatMap(edge => [edge.fromSymbol, edge.toSymbol]));
  const hopLatencyMs = performance.now() - start;
  await repo.recordUsageLedger({ featureId, tenantId, actorId, operation: "hop", units: 0, latencyMs: hopLatencyMs,
    metadata: { version: record.version, count: matches.length } });
  return json({ repoSlug, commitSha, version: record.version, matches, edges,
    neighbors: [...neighbors].filter(id => !ids.has(id)).map(id => nodes.get(id)), hopLatencyMs }, 200);
}
