import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { z } from "zod";
import { canonicalChecksum } from "../crypto";
import { createNoStoreJsonResponse as json, enforceR11AuthGuard } from "../auth-guard";
import { BATCH5_FEATURES, buildBatch5CloudEvent, F23CreateSchema } from "./domain";
import type { Batch5HandlerDeps } from "./route-factory";
import type { Batch5Record } from "./repository";

const header = z.strictObject({ alg: z.literal("RS256"), typ: z.literal("JWT"), kid: z.string().min(1) });
const claims = z.strictObject({
  iss: z.literal("R11"), aud: z.literal("R37"), sub: z.string().min(1), tid: z.string().min(1),
  did: F23CreateSchema.shape.dashboardId, scope: F23CreateSchema.shape.viewerScope.removeDefault(),
  jti: z.string().min(1), iat: z.int(), exp: z.int(),
});
type Claims = z.infer<typeof claims>;
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const decode = (value: string) => JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
const now = () => Math.floor(Date.now() / 1000);

export function embedSigner(pem: string, kid: string) {
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048)
    throw Error("Expected a dedicated RSA signing key");
  const pub = createPublicKey(key);
  const prefix = encode(header.parse({ alg: "RS256", typ: "JWT", kid }));
  return {
    sign(input: Claims) {
      const data = prefix + "." + encode(claims.parse(input));
      return data + "." + sign("RSA-SHA256", Buffer.from(data), key).toString("base64url");
    },
    read(token: string) {
      if (token.length > 4096) return null;
      const [first, second, third, ...rest] = token.split(".");
      if (first !== prefix || !second || !third || rest.length) return null;
      const signature = Buffer.from(third, "base64url");
      if (signature.toString("base64url") !== third ||
        !verify("RSA-SHA256", Buffer.from(first + "." + second), pub, signature)) return null;
      const parsed = claims.safeParse(decode(second));
      if (!parsed.success) return null;
      const value = parsed.data;
      return value.iat <= now() && now() < value.exp && value.exp - value.iat <= 300 ? value : null;
    },
  };
}

const { featureId, contract } = BATCH5_FEATURES.f23;
const reject = (code: string, status: number) => json({ error: { code } }, status);
const mutation = z.strictObject({ id: z.uuid(), expectedVersion: z.int().positive() });
const revoke = mutation.extend({ status: z.literal("expired") });
function metadata(row: Batch5Record) {
  const { id, tenantId, version, status, payload } = row;
  return { id, tenantId, version, status, dashboardId: payload.dashboardId,
    viewerScope: payload.viewerScope, expiresAt: payload.exp };
}

// The browser receives its own credential only when creating a session.
// Recheck both the active membership and persisted revocation on every query.
export function embedHandlers(deps: () => Promise<Batch5HandlerDeps>) {
  async function run(req: Request, operation: "GET" | "POST" | "PATCH" | "DELETE") {
    const start = performance.now();
    const { repo, authLookup, signingSecret } = await deps();
    const params = new URL(req.url).searchParams;
    const auth = await enforceR11AuthGuard(req, {
      requiredRole: operation === "DELETE" ? "admin" : "member", lookup: authLookup,
      targetTenantId: params.get("tenantId") ?? undefined, signingSecret,
    });
    if (!auth.ok) return auth.response;
    const { actorId, tenantId, roles } = auth.principal;
    const admin = roles.includes("admin") || roles.includes("owner");
    const meta = { tenantId, featureId, contract };
    const charge = (recordId: string | null) => repo.appendUsageLedger({
      actorId, tenantId, featureId, recordId, operation, unitsConsumed: operation === "POST" ? 1 : 0,
      latencyMs: Math.round(performance.now() - start),
    });
    const session = req.headers.get("x-r37-session");
    const raw = operation === "GET" ? null : await req.json().catch(() => null);
    if (operation === "PATCH" || operation === "DELETE") {
      const body = (operation === "PATCH" ? revoke : mutation).safeParse(raw);
      if (!body.success) return reject("INVALID_REVOCATION", 400);
      const { id, expectedVersion } = body.data;
      const [current] = await repo.embedSessions(tenantId, actorId, id, true);
      if (!current) return reject("NOT_FOUND", 404);
      const result = await repo.updateWithOptimisticLock("f23", {
        tenantId, id, expectedVersion, status: operation === "DELETE" ? "deleted" : "expired", payloadPatch: {},
      });
      if (!result.ok) return reject("VERSION_CONFLICT", 409);
      await charge(id);
      return json({ ...meta, record: metadata(result.record) }, 200);
    }
    if (operation === "GET" && !session) {
      if (params.has("export") || params.has("query")) return reject("SESSION_REQUIRED", 403);
      const rows = await repo.embedSessions(tenantId, actorId);
      await charge(null);
      return json({ ...meta, records: rows.map(metadata) }, 200);
    }
    const command = operation === "POST" ? F23CreateSchema.safeParse(raw) : null;
    if (command && !command.success) return reject("INVALID_SESSION", 400);
    if (command?.data?.viewerScope === "executive" && !admin) return reject("EXECUTIVE_REQUIRED", 403);
    const key = req.headers.get("idempotency-key")?.trim();
    if (operation === "POST" && !key) return reject("MISSING_IDEMPOTENCY_KEY", 400);
    let signer;
    try {
      signer = embedSigner(process.env.R11_R37_PRIVATE_KEY ?? "", process.env.R11_R37_KEY_ID ?? "");
    } catch {
      return reject("OWN15_PROVIDER_UNAVAILABLE", 503);
    }
    if (command?.data) {
      const { dashboardId, viewerScope, ttlSeconds } = command.data;
      const idempotencyKey = canonicalChecksum(["R11-F23", actorId, key]);
      const iat = now();
      const { record, replayed } = await repo.create("f23", {
        tenantId, idempotencyKey, status: "minted",
        payload: { actorId, dashboardId, viewerScope, iat, exp: iat + ttlSeconds, input: canonicalChecksum(command.data) },
      });
      if (record.payload.input !== canonicalChecksum(command.data) || record.payload.actorId !== actorId)
        return reject("IDEMPOTENCY_CONFLICT", 409);
      if (record.status !== "minted" || Number(record.payload.exp) <= now()) return reject("SESSION_EXPIRED", 409);
      const embedToken = signer.sign({ iss: "R11", aud: "R37", sub: actorId, tid: tenantId, did: dashboardId,
        scope: viewerScope, jti: record.id, iat: Number(record.payload.iat), exp: Number(record.payload.exp) });
      if (!replayed) await charge(record.id);
      return json({ ...meta, record: metadata(record), embedToken, replayed,
        cloudEvent: replayed ? undefined : buildBatch5CloudEvent("f23", tenantId, record.id, { dashboardId, viewerScope }),
      }, replayed ? 200 : 201);
    }
    const token = signer.read(session ?? "");
    const exporting = params.get("export") === "1";
    if (params.has("export") && !exporting) return reject("INVALID_EXPORT", 400);
    if (!token || token.tid !== tenantId || token.sub !== actorId ||
      (token.scope === "executive" && !admin) || (exporting && (!admin || token.scope !== "executive")))
      return reject("SESSION_DENIED", 403);
    const [row] = await repo.embedSessions(tenantId, actorId, token.jti);
    if (!row || row.status !== "minted" || row.payload.dashboardId !== token.did ||
        row.payload.viewerScope !== token.scope || row.payload.exp !== token.exp) return reject("SESSION_DENIED", 403);
    const metrics = await repo.workspaceUsage(tenantId);
    if (token.exp <= now()) return reject("SESSION_EXPIRED", 403);
    await charge(row.id);
    return json({ ...meta, dashboardId: token.did, metrics }, 200,
      exporting ? { "content-disposition": 'attachment; filename="workspace-usage.json"' } : {});
  }
  return {
    GET: (req: Request) => run(req, "GET"), POST: (req: Request) => run(req, "POST"),
    PATCH: (req: Request) => run(req, "PATCH"), DELETE: (req: Request) => run(req, "DELETE"),
  };
}
