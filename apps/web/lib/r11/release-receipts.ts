import { createNoStoreJsonResponse as json, createPgAuthLookup, enforceR11AuthGuard } from "./auth-guard";
import { canonicalChecksum, getValidatedSigningSecret } from "./crypto";
import { getR11PgExecutor } from "./db";
import { withR11Runtime } from "./runtime";
import { readArtifact } from "./release-artifact";

export type Decision = { status: string; payload: Record<string, unknown> & { revision: string } }
  | { error: string; code: 400 | 403 | 409 | 503 };
interface Spec {
  featureId: string; table: string; ledger: string; event: string; contract: string;
  evaluate: (raw: unknown, workspace: string) => Decision;
}
type Row = { id: string; tenantId: string; idempotencyKey: string; status: string; version: number;
  payload: Record<string, unknown>; auditChecksum: string; createdAt: Date };
const select = 'id, tenant_id AS "tenantId", idempotency_key AS "idempotencyKey", status, version, '
  + 'payload_json AS payload, audit_checksum AS "auditChecksum", created_at AS "createdAt"';
function checksum({ tenantId, idempotencyKey, status, payload, version }: Omit<Row, "id" | "createdAt" | "auditChecksum">) {
  return canonicalChecksum({ tenantId, idempotencyKey, status, payload, version });
}
function reject(code: string, status: number) {
  return json({ error: { code } }, status);
}

// Only feature-owned constants may supply table identifiers. Workspace and data always use parameters.
export function releaseReceipts({ featureId, table, ledger, contract, event, evaluate }: Spec): Record<
  "GET" | "POST" | "PATCH" | "DELETE", (request: Request) => Promise<Response>
> {
  if (![table, ledger].every(t => /^agentic_human_[a-z0-9_]+$/.test(t))) throw Error("Invalid R11 table");
  async function handle(req: Request) {
    const start = performance.now();
    const db = await getR11PgExecutor();
    const auth = await enforceR11AuthGuard(req, {
      requiredRole: req.method === "GET" ? "viewer" : "admin",
      lookup: createPgAuthLookup(db), signingSecret: getValidatedSigningSecret(),
    });
    if (!auth.ok) return auth.response;
    const { tenantId, actorId } = auth.principal;
    const meta = { featureId, tenantId, contract };
    if (req.method === "GET") {
      const { rows } = await db.query<Row>(`SELECT ${select} FROM ${table}
        WHERE tenant_id=$1 AND payload_json->>'reportVersion'='1'
        ORDER BY created_at DESC, id DESC LIMIT 20`, [tenantId]);
      if (rows.some(row => row.auditChecksum !== checksum(row))) return reject("DAMAGED_RECEIPT", 409);
      const records = rows.map(({ id, tenantId, status, version, payload, auditChecksum, createdAt }) =>
        ({ id, tenantId, status, version, payload, auditChecksum, createdAt }));
      if (req.headers.get("accept")?.includes("text/event-stream")) {
        return new Response("event: snapshot\ndata: " + JSON.stringify({ ...meta, records }) + "\n\n", {
          headers: { "content-type": "text/event-stream", "cache-control": "private, no-store" },
        });
      }
      return json({ ...meta, records }, 200);
    }
    if (req.method !== "POST") return reject("IMMUTABLE_RECEIPT", 409);
    const raw = await readArtifact(req);
    if (!raw) return reject("INVALID_REPORT", 400);
    const decision = evaluate(raw, tenantId);
    if ("error" in decision) return reject(decision.error, decision.code);
    const { status } = decision;
    // The evaluator only returns bounded, validated, normalized observations.
    const inputDigest = canonicalChecksum(decision.payload);
    const payload = { ...decision.payload, inputDigest, reportVersion: 1 };
    if (Buffer.byteLength(JSON.stringify(payload)) > 131072) return reject("REPORT_TOO_LARGE", 413);
    const idempotencyKey = req.headers.get("idempotency-key")?.trim() || inputDigest;
    const auditChecksum = checksum({ tenantId, idempotencyKey, status, payload, version: 1 });
    const inserted = await db.query<Row>(`INSERT INTO ${table}
      (tenant_id, idempotency_key, status, payload_json, audit_checksum, version)
      VALUES ($1,$2,$3,$4::jsonb,$5,1) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING RETURNING ${select}`,
      [tenantId, idempotencyKey, status, JSON.stringify(payload), auditChecksum]);
    const replayed = inserted.rows.length === 0;
    const record = inserted.rows[0] ?? (await db.query<Row>(`SELECT ${select} FROM ${table}
      WHERE tenant_id=$1 AND idempotency_key=$2`, [tenantId, idempotencyKey])).rows[0];
    if (!record || record.auditChecksum !== auditChecksum || checksum(record) !== auditChecksum) {
      return reject("RECEIPT_CONFLICT", 409);
    }
    if (!replayed) {
      const params = [tenantId, featureId, actorId, performance.now() - start, record.id, auditChecksum];
      const sql = ledger === "agentic_human_batch9_usage_ledger"
        ? `INSERT INTO ${ledger} (tenant_id,feature_id,actor_id,operation,latency_ms,record_id,audit_checksum)
           VALUES ($1,$2,$3,'POST',$4,$5,$6)`
        : `INSERT INTO ${ledger} (tenant_id,feature_id,actor_id,operation,latency_ms,metadata_json)
           VALUES ($1,$2,$3,'POST',$4,jsonb_build_object('id',$5::text,'checksum',$6::text))`;
      await db.query(sql, params);
    }
    const cloudEvent = { specversion: "1.0", id: record.id, source: "/workspaces/" + tenantId,
      type: event, time: record.createdAt, data: { id: record.id, revision: payload.revision, status, auditChecksum } };
    return json({ ...meta, record, replayed, cloudEvent }, replayed ? 200 : 201);
  }
  return withR11Runtime(featureId, { GET: handle, POST: handle, PATCH: handle, DELETE: handle });
}
