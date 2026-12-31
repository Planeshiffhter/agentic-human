import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import { decryptAes256Gcm, sha256Hex } from "../crypto";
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

      if (trimmed.startsWith("WITH counter AS") && trimmed.includes("INSERT INTO issue(")) {
        return {rows:[{id:crypto.randomUUID()}] as unknown as T[],rowCount:1};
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
          id: (table.endsWith("_f16") || table.endsWith("_f17") || table.endsWith("_f19")) ? crypto.randomUUID() : `b4-rec-${seq}`,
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

  it("authenticates an SDK key once, enforces scopes and irreversibly revokes the grant",async()=>{
    const env=createTestEnv();
    const h=createBatch4RouteHandlers("f16",env);
    const url="https://app.example.test/api/v2/r11/sdk-v1";
    const headers={Authorization:"Bearer "+ADMIN_API_KEY,"idempotency-key":"one"};
    const body={sdkLanguage:"typescript",grantName:"docs",scopes:["issues:read"]};
    const submit=(data:unknown=body)=>h.POST(new Request(url,{method:"POST",headers,body:JSON.stringify(data)}));
    const {sdkKey,record}=await (await submit()).json();
    expect(sdkKey).toMatch(/^r11_v1_/);
    expect(record.payload.lookupHash).toBeUndefined();
    expect((await (await submit()).json()).sdkKey).toBeUndefined();
    expect((await submit({...body,grantName:"changed"})).status).toBe(409);
    expect((await submit({...body,scopes:["*"]})).status).toBe(400);
    const verify=(scope:string,key=sdkKey)=>h.GET(new Request(url+"?grant="+record.id+"&scope="+scope,{headers:{...headers,"x-sdk-key":key}}));
    expect((await verify("issues:read")).status).toBe(200);
    expect((await verify("issues:write")).status).toBe(403);
    expect((await verify("issues:read","invalid")).status).toBe(403);
    expect(await (await h.GET(new Request(url,{headers}))).text()).not.toContain(sdkKey);
    const revoke=()=>h.PATCH(new Request(url,{method:"PATCH",headers,body:JSON.stringify({schemaVersion:1,id:record.id,expectedVersion:1,action:"revoke"})}));
    expect((await revoke()).status).toBe(200);
    expect((await revoke()).status).toBe(409);
    expect((await verify("issues:read")).status).toBe(403);
    expect((await submit()).status).toBe(409);
    expect(env.ledger).toHaveLength(1);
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
    expect(grantBody.record.payload.lookupHash).toBeUndefined();
    expect(grantBody.record.payload.schemaChecksum).toHaveLength(64);
    expect(grantBody.cloudEvent.type).toBe(
      "com.kestrel.r11.frozen_v1_0_openapi_grpc_typed_client_sdks.v1"
    );

    const partRes = await f17.POST(
      new Request("https://app.example.com/api/v2/r11/storage-partitions", {
        method: "POST",
        headers: {
          "idempotency-key":"snapshot-one",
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
      record: { payload: { partitionName: string; physicalPartition: string } };
    };
    expect(partBody.record.payload.partitionName).toMatch(/^execution_logs_p\d{3}_2026_12$/);
    expect(partBody.record.payload.physicalPartition).toMatch(/^activity_p\d{3}_2026_12$/);
  });

  it("requires admin plans, validates the target and restricts cancellation to the locked version",async()=>{
 const env=createTestEnv();const h=createBatch4RouteHandlers("f17",env);
 const url="https://app.test/api/v2/r11/storage-partitions";
 const call=(body:unknown,method:"POST"|"PATCH"|"DELETE"="POST",apiKey=ADMIN_API_KEY,key="daily")=>h[method](new Request(url,{method,headers:{Authorization:"Bearer "+apiKey,"idempotency-key":key},body:JSON.stringify(body)}));
 const input={periodMonth:"2026-12"};
 expect((await call(input,"POST",VIEWER_API_KEY)).status).toBe(403);
 for(const extra of [{tableName:"user"},{retentionDays:1},{periodMonth:"2026-13"},{backupObjectPrefix:"s3://other"},{status:"backed_up"},{bucketCount:2}]){
  expect((await call({...input,...extra})).status).toBe(400);
 }
 const created=await call(input);
 expect(created.status).toBe(201);
 const {record,cloudEvent}=await created.json();
 expect(record.status).toBe("planned");
 expect(record.payload.source).toBe("activity_log");
 expect(record.payload.checksum).toBeUndefined();
 expect(cloudEvent.type).toBe("com.kestrel.r11.postgres_object_store_partitioning_backup.v1");
 expect((await call(input)).status).toBe(200);
 expect((await call({...input,retentionDays:14})).status).toBe(409);
 const cancel={schemaVersion:1,id:record.id,action:"cancel",expectedVersion:1};
 expect((await call({...cancel,action:"backed_up"},"PATCH")).status).toBe(400);
 expect((await call({...cancel,id:"ec085588-bd14-4857-a2f0-3d12a475a01f"},"PATCH")).status).toBe(404);
 expect((await call({...cancel,expectedVersion:2},"DELETE")).status).toBe(409);
 expect((await call(cancel,"PATCH")).status).toBe(200);
 expect((await call(cancel,"DELETE")).status).toBe(409);
 const get=(accept:string)=>h.GET(new Request(url,{headers:{Authorization:"Bearer "+ADMIN_API_KEY,accept}}));
 expect((await (await get("application/json")).json()).records[0].status).toBe("cancelled");
 expect(await (await get("text/event-stream")).text()).not.toContain("requestedBy");
 expect(env.ledger).toHaveLength(1);
});

  it("seals E2EE vault payloads with AES-256-GCM without storing plaintext for R11-F18", async () => {
    const env = createTestEnv();
    const f18 = createBatch4RouteHandlers("f18", env);
    const cookieVal = signSessionCookieValue(
      { actorId: "member-session-1", tenantId: "tenant-alpha", exp: Date.now() + 3600_000 },
      SIGNING_SECRET
    );

    const res = await f18.POST(
      new Request("https://app.example.com/api/v2/r11/e2ee-vault", {
        method: "POST",
        headers: {
          Cookie: `multica_session=${cookieVal}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          vaultLabel: "signing-seed",
          secretPayload: "ultra-sensitive-vault-secret-value",
          accessScope: "owner_only",
        }),
      })
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      record: { payload: { ciphertext: string; plaintextStored: boolean; integritySha256: string } };
    };
    expect(body.record.payload.plaintextStored).toBe(false);
    expect(body.record.payload.ciphertext).not.toContain("ultra-sensitive-vault-secret-value");
    expect(decryptAes256Gcm(body.record.payload.ciphertext, SIGNING_SECRET)).toBe(
      "ultra-sensitive-vault-secret-value"
    );
    expect(body.record.payload.integritySha256).toHaveLength(64);
  });

  it("previews imports without writing issues, and streams only the requester's progress", async () => {
    const env = createTestEnv();
    const h = createBatch4RouteHandlers("f19", env);
    const url = "https://app.test/api/v2/r11/onboarding-importer";
    const send = (body: unknown, token = ADMIN_API_KEY) =>
      h.POST(
        new Request(url, {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            "idempotency-key": "retry",
          },
          body: JSON.stringify(body),
        }),
      );
    const body = {
      templateName: "starter",
      sourceId: "tasks",
      sourceFormat: "json",
      content: JSON.stringify([{ id: "1", title: "hidden input" }, { id: "2" }]),
    };
    expect((await send(body, VIEWER_API_KEY)).status).toBe(403);
    expect((await send({ ...body, importedItemCount: 8 })).status).toBe(400);
    expect((await send({ ...body, content: "not JSON" })).status).toBe(400);
    const response = await send(body);
    expect(response.status).toBe(201);
    const { record } = await response.json();
    expect(record.payload).toMatchObject({
      total: 2,
      invalidRows: [2],
      importedItemCount: 0,
      progressPercent: 0,
      isComplete: false,
    });
    expect(record.status).toBe("preview");
    expect((await send(body)).status).toBe(200);
    expect((await send({ ...body, sourceId: "other" })).status).toBe(409);
    const sse = await h.GET(
      new Request(url, {
        headers: {
          Authorization: "Bearer " + ADMIN_API_KEY,
          Accept: "text/event-stream",
        },
      }),
    );
    const events = await sse.text();
    expect(events).toContain("event: record");
    expect(events).not.toContain("hidden input");
    expect(env.ledger).toHaveLength(0);
    const act = (args: unknown, method: "PATCH" | "DELETE" = "PATCH") =>
      h[method](
        new Request(url, {
          method,
          headers: { Authorization: "Bearer " + ADMIN_API_KEY },
          body: JSON.stringify(args),
        }),
      );
    const cancel = {
      schemaVersion: 1,
      id: record.id,
      expectedVersion: 1,
      action: "cancel",
    };
    expect((await act({ ...cancel, action: "resume" }, "DELETE")).status).toBe(
      400,
    );
    expect((await act({ ...cancel, expectedVersion: 2 })).status).toBe(409);
    expect((await act(cancel, "DELETE")).status).toBe(200);
    expect((await act(cancel)).status).toBe(409);
  });

  it("returns IDs for created issues, reports conflicts and bills only distinct rows", async () => {
    const env = createTestEnv();
    const h = createBatch4RouteHandlers("f19", env);
    const url = "https://app.test/api/v2/r11/onboarding-importer";
    const headers = {
      Authorization: "Bearer " + ADMIN_API_KEY,
      "idempotency-key": "map",
    };
    const a = { id: "A", title: "First" };
    const body = {
      sourceId: "project",
      templateName: "Triage",
      sourceFormat: "json",
      content: JSON.stringify([a, a, { ...a, title: "Different" }, null]),
    };
    const { record } = await (
      await h.POST(
        new Request(url, { method: "POST", headers, body: JSON.stringify(body) }),
      )
    ).json();
    const resume = () =>
      h.PATCH(
        new Request(url, {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            schemaVersion: 1,
            id: record.id,
            action: "resume",
            expectedVersion: 1,
          }),
        }),
      );
    const result = await (await resume()).json();
    expect(result.record.status).toBe("partial");
    const p = result.record.payload;
    expect(p).toMatchObject({
      importedItemCount: 1,
      duplicates: 1,
      failed: 2,
      progressPercent: 100,
    });
    expect(p.results[0].issueId).toBe(p.results[1].issueId);
    expect(p.results[2].outcome).toBe("SOURCE_CHANGED");
    expect(p.results[3].outcome).toBe("INVALID_ROW");
    expect((await resume()).status).toBe(409);
    expect(env.ledger).toMatchObject([{ units_consumed: 1 }]);
    const items = await (await h.GET(new Request(url, { headers }))).json();
    expect(items.records).toHaveLength(1);
    expect(JSON.stringify(items)).not.toContain("First");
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
