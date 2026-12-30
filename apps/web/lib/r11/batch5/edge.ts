import { z } from "zod";
import type { edgeSummaryStore } from "../admission";
import { constantTimeEqualHex, hmacSha256Hex } from "../crypto";
import type { PgExecutor } from "../db";

const summary = z.strictObject({
  samples: z.number().int().nonnegative(),
  p95Ms: z.number().nonnegative().nullable(),
});
const envelope = z.strictObject({
  tenant: z.string(),
  expires: z.number().int(),
  metrics: summary,
});

export function edgeKey(tenant: string) {
  return `r11:{${tenant}:f21}:summary:v1`;
}

export function edgePolicy(request: Request) {
  const control = request.headers.get("cache-control") ?? "";
  if (request.headers.get("accept")?.includes("text/event-stream")) return "stream";
  if (/\b(?:no-cache|no-store|max-age\s*=\s*0)\b/i.test(control)) return "bypass";
  return "summary";
}

// This is a rollup of previous requests, never a cached authorization decision,
// row, idempotency key, browser response or event stream.
export class EdgeSummaries {
  constructor(
    private readonly db: PgExecutor,
    private readonly store: typeof edgeSummaryStore,
    private readonly secret: string,
  ) {}

  private async compute(tenant: string) {
    const { rows } = await this.db.query(
      `SELECT count(*)::int AS samples,
              percentile_disc(0.95) WITHIN GROUP (ORDER BY latency_ms) AS "p95Ms"
         FROM (SELECT latency_ms FROM agentic_human_batch5_usage_ledger
                WHERE tenant_id = $1 AND feature_id = 'R11-F21' AND operation = 'GET'
                  AND created_at >= now() - interval '24 hours'
                ORDER BY created_at DESC LIMIT 50000) recent`,
      [tenant],
    );
    return summary.parse(rows[0]);
  }

  private async cached(tenant: string) {
    const value = await this.store.read(edgeKey(tenant));
    if (!value || value.length > 1024 || value[64] !== ".") return null;
    const payload = value.slice(65);
    if (!constantTimeEqualHex(value.slice(0, 64), hmacSha256Hex(payload, this.secret))) return null;
    const result = envelope.safeParse(JSON.parse(payload));
    if (!result.success || result.data.tenant !== tenant || result.data.expires <= Date.now()) return null;
    return result.data.metrics;
  }

  // All replicas use the same transaction lock on a miss or mutation. Holding
  // it until commit prevents a concurrent miss repopulating an invalidated key.
  private async lock(tenant: string) {
    await this.db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [edgeKey(tenant)]);
  }

  async invalidate(tenant: string) {
    await this.lock(tenant);
    await this.store.remove(edgeKey(tenant));
  }

  async read(tenant: string, policy: ReturnType<typeof edgePolicy>) {
    if (policy === "stream") return undefined;
    if (policy === "bypass") return { cache: "bypass", metrics: await this.compute(tenant) };
    let metrics;
    try {
      metrics = await this.cached(tenant);
    } catch {
      return { cache: "fallback", metrics: await this.compute(tenant) };
    }
    if (metrics) return { cache: "hit", metrics };
    await this.lock(tenant);
    try {
      metrics = await this.cached(tenant);
    } catch {
      return { cache: "fallback", metrics: await this.compute(tenant) };
    }
    if (metrics) return { cache: "hit", metrics };
    metrics = await this.compute(tenant);
    const seconds = metrics.samples < 100 ? 5 : 30;
    const payload = JSON.stringify({ tenant, metrics, expires: Date.now() + seconds * 1000 });
    try {
      await this.store.write(edgeKey(tenant), hmacSha256Hex(payload, this.secret) + "." + payload, seconds);
      return { cache: "miss", metrics };
    } catch {
      return { cache: "fallback", metrics };
    }
  }
}
