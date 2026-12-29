import { describe, expect, it, vi } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import { sha256Hex } from "../crypto";
import type { PgExecutor, PgQueryResult } from "../db";
import { Batch4ResilienceController } from "./domain";
import { PgBatch4Repository } from "./repository";
import { createBatch4RouteHandlers } from "./route-factory";

const SIGNING_SECRET = "test-r11-batch4-signing-secret-at-least-32-chars!!";
const ADMIN_API_KEY = "r11_live_batch4_admin_key_999";
const VIEWER_API_KEY = "r11_live_batch4_viewer_key_111";

function createTestEnv() {
  const tables = new Map<string, Record<string, unknown>[]>();
  const ledger: Record<string, unknown>[] = [];
  let seq = 0;

  const db: PgExecutor = {
    async query<T extends Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = []
    ): Promise<PgQueryResult<T>> {
      const trimmed = sql.trim();
      if (trimmed.startsWith("INSERT INTO agentic_human_batch4_usage_ledger")) {
        ledger.push({
          tenant_id: params[0],
          feature_id: params[1],
          actor_id: params[2],
          operation: params[3],
          units_consumed: params[4],
        });
        return { rows: [], rowCount: 1 };
      }

      const tableMatch = /(?:FROM|INTO|UPDATE)\s+(agentic_human_[a-z0-9_]+)/i.exec(trimmed);
      const table = tableMatch?.[1] ?? "unknown";
      const rows = tables.get(table) ?? [];
      tables.set(table, rows);

      if (trimmed.startsWith("SELECT") && trimmed.includes("idempotency_key = $2")) {
        const matched = rows.filter(
          (r) => r.tenant_id === params[0] && r.idempotency_key === params[1]
        );
        return { rows: matched as T[], rowCount: matched.length };
      }
      if (trimmed.startsWith("SELECT") && trimmed.includes("AND id = $2")) {
        const matched = rows.filter((r) => r.tenant_id === params[0] && r.id === params[1]);
        return { rows: matched as T[], rowCount: matched.length };
      }
      if (trimmed.startsWith("SELECT")) {
        const matched = rows.filter((r) => r.tenant_id === params[0]);
        return { rows: matched as T[], rowCount: matched.length };
      }
      if (trimmed.startsWith("INSERT INTO")) {
        seq += 1;
        const now = new Date().toISOString();
        const created = {
          id: table.endsWith("_f18") ? crypto.randomUUID() : `b4-rec-${seq}`,
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          status: String(params[2]),
          payload_json: JSON.parse(String(params[3])) as Record<string, unknown>,
          audit_checksum: String(params[4]),
          version: 1,
          created_at: now,
          updated_at: now,
        };
        rows.push(created);
        return { rows: [created] as unknown as T[], rowCount: 1 };
      }
      if (trimmed.startsWith("UPDATE")) {
        const target = rows.find(
          (r) =>
            r.tenant_id === params[4] &&
            r.id === params[5] &&
            Number(r.version) === Number(params[6])
        );
        if (!target) return { rows: [], rowCount: 0 };
        target.status = String(params[0]);
        target.payload_json = JSON.parse(String(params[1])) as Record<string, unknown>;
        target.audit_checksum = String(params[2]);
        target.version = Number(params[3]);
        target.updated_at = new Date().toISOString();
        return { rows: [target] as unknown as T[], rowCount: 1 };
      }
      if (trimmed.startsWith("DELETE FROM")) {
        const idx = rows.findIndex((r) => r.tenant_id === params[0] && r.id === params[1]);
        if (idx === -1) return { rows: [], rowCount: 0 };
        const [removed] = rows.splice(idx, 1);
        return { rows: [{ id: removed?.id }] as unknown as T[], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const adminHash = sha256Hex(ADMIN_API_KEY);
  const viewerHash = sha256Hex(VIEWER_API_KEY);

  const authLookup: AuthLookupPort = {
    async findApiKeyByLookupHash(lookupHash: string) {
      if (lookupHash === adminHash) {
        return { actorId: "admin-1", tenantId: "tenant-alpha", roles: ["admin"], revoked: false };
      }
      if (lookupHash === viewerHash) {
        return { actorId: "viewer-1", tenantId: "tenant-alpha", roles: ["viewer"], revoked: false };
      }
      return null;
    },
    async findWorkspaceMembership(tenantId: string, actorId: string) {
      if (actorId === "member-session-1" && tenantId === "tenant-alpha") {
        return { roles: ["member"], active: true };
      }
      return null;
    },
  };

  return {
    repo: new PgBatch4Repository(db),
    authLookup,
    signingSecret: SIGNING_SECRET,
    resilience: new Batch4ResilienceController({ maxTokens: 50, refillPerSec: 1 }),
    ledger,
  };
}

describe("Batch 4 Production Routes (R11-F16 through R11-F20)", () => {
  it("fails closed with 401 when unauthenticated and rejects IDOR / viewer POST (403)", async () => {
    const env = createTestEnv();
    const handlers = createBatch4RouteHandlers("f16", env);

    const unauth = await handlers.GET(
      new Request("https://app.example.com/api/v2/r11/sdk-v1", {
        headers: { "x-tenant-id": "tenant-alpha", "x-actor-roles": "admin" },
      })
    );
    expect(unauth.status).toBe(401);

    const idor = await handlers.GET(
      new Request("https://app.example.com/api/v2/r11/sdk-v1?tenantId=tenant-beta", {
        headers: { Authorization: `Bearer ${ADMIN_API_KEY}` },
      })
    );
    expect(idor.status).toBe(403);

    const viewerPost = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/sdk-v1", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${VIEWER_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ grantName: "g1", scopes: ["read"] }),
      })
    );
    expect(viewerPost.status).toBe(403);
  });

  it("issues hashed frozen v1.0 SDK grants for R11-F16 and plans deterministic partitions for R11-F17", async () => {
    const env = createTestEnv();
    const f16 = createBatch4RouteHandlers("f16", env);
    const f17 = createBatch4RouteHandlers("f17", env);

    const grantRes = await f16.POST(
      new Request("https://app.example.com/api/v2/r11/sdk-v1", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": "f16-idem-1",
        },
        body: JSON.stringify({
          grantName: "ci-sdk",
          sdkLanguage: "go",
          contractVersion: "v1.0",
          scopes: ["read", "write"],
        }),
      })
    );
    expect(grantRes.status).toBe(201);
    const grantBody = (await grantRes.json()) as {
      record: { payload: { lookupHash: string; schemaChecksum: string } };
      cloudEvent: { type: string };
    };
    expect(grantBody.record.payload.lookupHash).toHaveLength(64);
    expect(grantBody.record.payload.schemaChecksum).toHaveLength(64);
    expect(grantBody.cloudEvent.type).toBe(
      "com.kestrel.r11.frozen_v1_0_openapi_grpc_typed_client_sdks.v1"
    );

    const partRes = await f17.POST(
      new Request("https://app.example.com/api/v2/r11/storage-partitions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          tableName: "execution_logs",
          bucketCount: 16,
          periodMonth: "2026-12",
          retentionDays: 180,
        }),
      })
    );
    expect(partRes.status).toBe(201);
    const partBody = (await partRes.json()) as {
      record: { payload: { partitionName: string; backupManifestUri: string } };
    };
    expect(partBody.record.payload.partitionName).toMatch(/^execution_logs_p\d{3}_2026_12$/);
    expect(partBody.record.payload.backupManifestUri).toContain("manifest.json");
  });

  it("rejects plaintext and requires a fresh key and version for each rotation", async () => {
    const env = createTestEnv();
    const h = createBatch4RouteHandlers("f18", env);
    const cookie = signSessionCookieValue(
      {
        actorId: "member-session-1",
        tenantId: "tenant-alpha",
        exp: Date.now() + 3600000,
      },
      SIGNING_SECRET,
    );
    const objectId = crypto.randomUUID();
    const envelope = {
      algorithm: "A256GCM",
      objectId,
      epoch: 1,
      iv: "a".repeat(16),
      keyId: Buffer.alloc(32, 7).toString("base64url"),
      ciphertext: Buffer.alloc(48, 8).toString("base64url"),
    };
    const url = "https://app.test/api/v2/r11/e2ee-vault";
    const send = (
      body?: unknown,
      method: "POST" | "GET" | "PATCH" | "DELETE" = "POST",
    ) =>
      h[method](
        new Request(url, {
          method,
          headers: {
            Cookie: "multica_session=" + cookie,
            "idempotency-key": objectId,
          },
          body: JSON.stringify(body),
        }),
      );
    const value = { schemaVersion: 1, envelope };
    vi.stubEnv("R11_R08_ORIGIN", "");
    vi.stubEnv("R11_R08_TOKEN", "");
    try {
      expect((await send(value)).status).toBe(503);
      vi.stubEnv("R11_R08_ORIGIN", "https://authz.invalid");
      vi.stubEnv("R11_R08_TOKEN", "fixture");
      const check = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async () =>
          Response.json({
            permissionship: "PERMISSIONSHIP_HAS_PERMISSION",
            checkedAt: { token: "revision" },
          }),
        );
      expect((await send({ secretPayload: "plaintext" })).status).toBe(400);
      expect((await send({ ...value, secretPayload: "plaintext" })).status).toBe(
        400,
      );
      const response = await send(value);
      expect(response.status).toBe(201);
      const { record } = await response.json();
      expect((await send(value)).status).toBe(200);
      expect(
        (await send({ ...value, envelope: { ...envelope, iv: "b".repeat(16) } }))
          .status,
      ).toBe(409);
      const update = {
        schemaVersion: 1,
        id: record.id,
        expectedVersion: 1,
        action: "rotate",
      };
      expect(
        (await send({ ...update, envelope: { ...envelope, epoch: 2 } }, "PATCH"))
          .status,
      ).toBe(409);
      const rotated = {
        ...update,
        envelope: {
          ...envelope,
          keyId: Buffer.alloc(32, 2).toString("base64url"),
          epoch: 2,
        },
      };
      expect((await send(rotated, "PATCH")).status).toBe(200);
      expect((await send(rotated, "PATCH")).status).toBe(409);
      expect(
        (await (await send(undefined, "GET")).json()).records[0].payload.envelope
          .epoch,
      ).toBe(2);
      expect(
        (
          await send(
            { ...update, action: "revoke", expectedVersion: 2 },
            "DELETE",
          )
        ).status,
      ).toBe(200);
      expect(await (await send(undefined, "GET")).text()).not.toContain(
        envelope.ciphertext,
      );
      expect((await send(value)).status).toBe(409);
      check.mockRejectedValueOnce(Error("timeout"));
      expect((await send(undefined, "GET")).status).toBe(503);
      check.mockResolvedValueOnce(
        Response.json({
          permissionship: "PERMISSIONSHIP_NO_PERMISSION",
          checkedAt: { token: "new" },
        }),
      );
      expect((await send(undefined, "GET")).status).toBe(403);
      const count = check.mock.calls.length;
      expect((await send(undefined, "GET")).status).toBe(403);
      expect(check.mock.calls).toHaveLength(count);
      expect(JSON.stringify(check.mock.calls)).not.toContain(envelope.ciphertext);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllEnvs();
    }
  });

  it("tracks onboarding progress for R11-F19 and streams SSE", async () => {
    const env = createTestEnv();
    const f19 = createBatch4RouteHandlers("f19", env);

    const res = await f19.POST(
      new Request("https://app.example.com/api/v2/r11/onboarding-importer", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          templateName: "starter-kanban",
          sourceFormat: "json",
          completedSteps: ["a", "b", "c", "d"],
          totalSteps: 4,
          importedItemCount: 15,
        }),
      })
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      record: { status: string; payload: { progressPercent: number; isComplete: boolean } };
    };
    expect(body.record.status).toBe("completed");
    expect(body.record.payload.progressPercent).toBe(100);
    expect(body.record.payload.isComplete).toBe(true);

    const sse = await f19.GET(
      new Request("https://app.example.com/api/v2/r11/onboarding-importer", {
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          Accept: "text/event-stream",
        },
      })
    );
    expect(sse.status).toBe(200);
    expect(await sse.text()).toContain("event: record");
  });

  it("calculates billing overage, enforces 409 lock, 429 rate limit, and immutable ledger for R11-F20", async () => {
    const env = createTestEnv();
    const f20 = createBatch4RouteHandlers("f20", env);

    const res = await f20.POST(
      new Request("https://app.example.com/api/v2/r11/billing-metering", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          planTier: "pro",
          billingPeriod: "2026-12",
          usageUnits: 120_000,
          seatCount: 4,
        }),
      })
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      record: {
        id: string;
        status: string;
        payload: { overageUnits: number; estimatedOverageUsd: number };
      };
    };
    expect(body.record.status).toBe("overage");
    expect(body.record.payload.overageUnits).toBe(20_000);
    expect(body.record.payload.estimatedOverageUsd).toBe(50);

    const conflict = await f20.PATCH(
      new Request("https://app.example.com/api/v2/r11/billing-metering", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: body.record.id,
          expectedVersion: 9,
          status: "within_quota",
        }),
      })
    );
    expect(conflict.status).toBe(409);

    const deleted = await f20.DELETE(
      new Request("https://app.example.com/api/v2/r11/billing-metering", {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id: body.record.id }),
      })
    );
    expect(deleted.status).toBe(200);
    expect(env.ledger.length).toBeGreaterThanOrEqual(2);

    const tightHandlers = createBatch4RouteHandlers("f20", {
      ...env,
      resilience: new Batch4ResilienceController({ maxTokens: 1, refillPerSec: 0 }),
    });
    expect(
      (
        await tightHandlers.GET(
          new Request("https://app.example.com/api/v2/r11/billing-metering", {
            headers: { Authorization: `Bearer ${ADMIN_API_KEY}` },
          })
        )
      ).status
    ).toBe(200);
    expect(
      (
        await tightHandlers.GET(
          new Request("https://app.example.com/api/v2/r11/billing-metering", {
            headers: { Authorization: `Bearer ${ADMIN_API_KEY}` },
          })
        )
      ).status
    ).toBe(429);
  });
});
