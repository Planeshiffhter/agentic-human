import { describe, expect, it, vi } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import { sha256Hex } from "../crypto";
import type { PgExecutor, PgQueryResult } from "../db";
import { Batch3ResilienceController, signMcpCapabilityToken } from "./domain";
import { PgBatch3Repository } from "./repository";
import { createBatch3RouteHandlers } from "./route-factory";

const SIGNING_SECRET = "test-r11-batch3-signing-secret-at-least-32-chars!!";
const ADMIN_API_KEY = "r11_live_batch3_admin_key_999";
const VIEWER_API_KEY = "r11_live_batch3_viewer_key_111";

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
      if (trimmed.startsWith("INSERT INTO agentic_human_batch3_usage_ledger")) {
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
          id: table.endsWith("_f13")?crypto.randomUUID():`b3-rec-${seq}`,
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
    repo: new PgBatch3Repository(db),
    authLookup,
    signingSecret: SIGNING_SECRET,
    resilience: new Batch3ResilienceController({ maxTokens: 50, refillPerSec: 1 }),
    ledger,
  };
}

describe("Batch 3 Production Routes (R11-F11 through R11-F15)", () => {
  it("fails closed with 401 when unauthenticated and rejects spoofed headers / IDOR (403)", async () => {
    const env = createTestEnv();
    const handlers = createBatch3RouteHandlers("f11", env);

    const unauth = await handlers.GET(
      new Request("https://app.example.com/api/v2/r11/telemetry-slo", {
        headers: { "x-tenant-id": "tenant-alpha", "x-actor-roles": "admin" },
      })
    );
    expect(unauth.status).toBe(401);

    const idor = await handlers.GET(
      new Request("https://app.example.com/api/v2/r11/telemetry-slo?tenantId=tenant-beta", {
        headers: { Authorization: `Bearer ${ADMIN_API_KEY}` },
      })
    );
    expect(idor.status).toBe(403);
  });

  it("tail-samples 100% of error and high-latency traces for R11-F11 and denies viewer POST (403)", async () => {
    const env = createTestEnv();
    const handlers = createBatch3RouteHandlers("f11", env);

    const viewerPost = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/telemetry-slo", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${VIEWER_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          traceId: "tr-err-1",
          serviceName: "api",
          latencyMs: 50,
          isError: true,
        }),
      })
    );
    expect(viewerPost.status).toBe(403);

    const created = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/telemetry-slo", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": "f11-idem-1",
        },
        body: JSON.stringify({
          traceId: "tr-lat-999",
          serviceName: "agentic-api",
          latencyMs: 420,
          sloLatencyThresholdMs: 250,
          isError: false,
          headSampleRate: 0,
        }),
      })
    );
    expect(created.status).toBe(201);
    const body = (await created.json()) as {
      record: { status: string; payload: { sampled: boolean; sampleReason: string; sloBreached: boolean } };
      cloudEvent: { specversion: string; type: string };
    };
    expect(body.record.status).toBe("alerting");
    expect(body.record.payload.sampled).toBe(true);
    expect(body.record.payload.sampleReason).toBe("tail_latency");
    expect(body.record.payload.sloBreached).toBe(true);
    expect(body.cloudEvent.type).toBe("com.kestrel.r11.r07_telemetry_error_usage_metering_hook.v1");
  });

  it("validates MCP required params (400), rejects bad capability tokens (403), and accepts signed tokens for R11-F12", async () => {
    const env = createTestEnv();
    const handlers = createBatch3RouteHandlers("f12", env);

    const missingParam = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/mcp-gateway", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          toolName: "deploy_prod",
          requiredParams: ["env", "sha"],
          params: { env: "prod" },
        }),
      })
    );
    expect(missingParam.status).toBe(400);

    const badToken = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/mcp-gateway", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          toolName: "deploy_prod",
          requiredParams: ["env"],
          params: { env: "prod" },
          capabilityToken: "deadbeefdeadbeefdeadbeef",
        }),
      })
    );
    expect(badToken.status).toBe(403);

    const validToken = signMcpCapabilityToken("tenant-alpha", "deploy_prod", SIGNING_SECRET);
    const cookieVal = signSessionCookieValue(
      { actorId: "member-session-1", tenantId: "tenant-alpha", exp: Date.now() + 3600_000 },
      SIGNING_SECRET
    );
    const ok = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/mcp-gateway", {
        method: "POST",
        headers: {
          Cookie: `multica_session=${cookieVal}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          toolName: "deploy_prod",
          requiredParams: ["env"],
          params: { env: "prod" },
          capabilityToken: validToken,
          requiresHumanApproval: true,
        }),
      })
    );
    expect(ok.status).toBe(201);
    const body = (await ok.json()) as {
      record: { status: string; payload: { capabilityVerified: boolean } };
    };
    expect(body.record.status).toBe("pending_approval");
    expect(body.record.payload.capabilityVerified).toBe(true);
  });

  it("signs CloudEvents outbox payloads and streams SSE for R11-F13", async () => {
    const env = createTestEnv();
    const handlers = createBatch3RouteHandlers("f13", env);
    const headers={Authorization:"Bearer "+ADMIN_API_KEY,"Content-Type":"application/json","Idempotency-Key":"outbox-unit"};
    const url="https://app.example.com/api/v2/r11/cloudevents-bridge";
    const data={schemaVersion:1,workflowId:"wf-123",eventType:"com.kestrel.r11.workflow.done.v1"};
    const send=(body:unknown)=>handlers.POST(new Request(url,{method:"POST",headers,body:JSON.stringify(body)}));
    expect((await send({...data,status:"delivered"})).status).toBe(400);
    expect((await send({...data,eventType:"com.kestrel.r11.access.v1"})).status).toBe(400);
    expect((await handlers.POST(new Request(url,{method:"POST",headers:{...headers,Authorization:"Bearer "+VIEWER_API_KEY},body:JSON.stringify(data)}))).status).toBe(403);
    const created = await handlers.POST(
      new Request(url, {
        method:"POST",headers,
        body: JSON.stringify({
          schemaVersion:1,
          workflowId: "wf-123",
          eventType: "com.kestrel.r11.workflow.done.v1",
          eventData: { ok: true },
          partitionCount: 8,
        }),
      })
    );
    expect(created.status).toBe(201);
    const body = (await created.json()) as {
      record: { payload: { partition: number; deliverySignature: string } };
    };
    expect(body.record.payload.partition).toBeGreaterThanOrEqual(0);
    expect(body.record.payload.partition).toBeLessThan(8);
    expect(body.record.payload.deliverySignature).toHaveLength(64);
    expect((await send(data)).status).toBe(409);
    expect((await send({...data,eventData:{ok:true},partitionCount:8})).status).toBe(200);
    expect(env.ledger).toHaveLength(1);

    const sse = await handlers.GET(
      new Request("https://app.example.com/api/v2/r11/cloudevents-bridge", {
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          Accept: "text/event-stream",
        },
      })
    );
    expect(sse.status).toBe(200);
    expect(await sse.text()).toContain("event: record");
  });

  it("leases an event and accepts only the pinned receiver receipt",async()=>{
   const env=createTestEnv();
   const handlers=createBatch3RouteHandlers("f13",env);
   const url="https://app.example.com/api/v2/r11/cloudevents-bridge";
   const headers={Authorization:"Bearer "+ADMIN_API_KEY,"Content-Type":"application/json","Idempotency-Key":"f13-lease"};
   const post=await handlers.POST(new Request(url,{method:"POST",headers,body:JSON.stringify({schemaVersion:1,workflowId:"wf",eventType:"com.kestrel.r11.workflow.done.v1"})}));
   const {record}=await post.json();
   const patch=(action:string,expectedVersion:number)=>handlers.PATCH(new Request(url,{method:"PATCH",headers,body:JSON.stringify({schemaVersion:1,id:record.id,action,expectedVersion})}));
   expect((await patch("deliver",1)).status).toBe(409);
   expect((await patch("redrive",1)).status).toBe(409);
   expect((await patch("claim",1)).status).toBe(200);
   expect((await patch("claim",2)).status).toBe(409);
   expect((await patch("claim",1)).status).toBe(409);
   vi.stubEnv("R11_R03_ORIGIN","https://receiver.example.test");
   vi.stubEnv("R11_R03_WEBHOOK_KEY","test".repeat(10));
   const outbound=vi.spyOn(globalThis,"fetch").mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(Response.json({acknowledged:true,receiptId:"receipt",eventId:record.payload.outboxEventId,source:"urn:kestrel:r11:workspace:tenant-alpha"}));
   try{
    expect((await patch("deliver",2)).status).toBe(503);
    const result=await patch("deliver",2);
    expect((await result.json()).record.payload.receiptId).toBe("receipt");
    expect((await patch("deliver",3)).status).toBe(200);
    expect(outbound).toHaveBeenCalledTimes(2);
    expect((await handlers.DELETE(new Request(url,{method:"DELETE",headers}))).status).toBe(409);
   }finally{outbound.mockRestore();vi.unstubAllEnvs()}
  });

  it("computes hybrid BM25 + vector RRF search ranking for R11-F14", async () => {
    const env = createTestEnv();
    const handlers = createBatch3RouteHandlers("f14", env);

    const res = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/hybrid-search", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          queryText: "crdt sync hub",
          queryVector: [1, 0, 0],
          documents: [
            { id: "match-both", text: "crdt sync hub architecture", vector: [0.95, 0.05, 0] },
            { id: "unrelated", text: "invoice billing tax pdf", vector: [0, 1, 0] },
          ],
          topK: 2,
        }),
      })
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      record: { payload: { results: { id: string; rrfScore: number }[] } };
    };
    expect(body.record.payload.results[0]?.id).toBe("match-both");
  });

  it("rejects stale files and denies insufficient authority before writing any evidence", async () => {
    const env = createTestEnv();
    const h = createBatch3RouteHandlers("f15", env);
    const post = (report: unknown, token = ADMIN_API_KEY) => h.POST(new Request("https://example.org", {
      method: "POST", body: JSON.stringify(report), headers: { authorization: "Bearer " + token },
    }));
    const report = {
  schemaVersion: 1, revision: "a".repeat(40), suiteName: "ci",
  baselineSchema: { id: "string" }, candidateSchema: { id: "string" },
  ci: { revision: "a".repeat(40), durationMs: 500, timedOut: false, tests: ["passed"], foreignReads: Array(10).fill(403) },
  load: { revision: "a".repeat(40), samples: Array.from({length: 20}, () => ({ ms: 250, status: 200 })) }
};
    expect((await post(report, VIEWER_API_KEY)).status).toBe(403);
    expect((await post({ ...report, revision: "c".repeat(40) })).status).toBe(409);
    expect((await post({ ...report, gatePassed: true })).status).toBe(400);
    expect((await post({ ...report, load: undefined })).status).toBe(400);
    expect(env.ledger).toHaveLength(0);
    const saved = await post(report);
    expect((await saved.json()).record.payload).toMatchObject({ gatePassed: true, p95Ms: 250, errorRate: 0 });
    report.load.samples[0]!.ms = 251;
    report.load.samples[1]!.ms = 252;
    report.load.samples[2]!.status = 500;
    report.ci.foreignReads[0] = 200;
    report.ci.durationMs = 480000;
    report.ci.tests.push("failed");
    const rejected = await post(report);
    expect((await rejected.json()).record.payload).toMatchObject({ gatePassed: false, p95Ms: 251, errorRate: 0.05,
      reasons: ["workspace isolation", "tests", "duration", "p95", "error rate"] });
    report.ci.timedOut = true;
    expect((await (await post(report)).json()).record.status).toBe("timeout");
  });

  it("detects breaking OpenAPI schema drift, enforces 409 lock, 429 rate limit, and immutable ledger for R11-F15", async () => {
    const env = createTestEnv();
    const handlers = createBatch3RouteHandlers("f15", env);

    const drifted = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/ci-quality", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ...{
  schemaVersion: 1, revision: "a".repeat(40), suiteName: "ci",
  baselineSchema: { id: "string" }, candidateSchema: { id: "string" },
  ci: { revision: "a".repeat(40), durationMs: 500, timedOut: false, tests: ["passed"], foreignReads: Array(10).fill(403) },
  load: { revision: "a".repeat(40), samples: Array.from({length: 20}, () => ({ ms: 250, status: 200 })) }
},
          suiteName: "pr-contract-check",
          baselineSchema: { id: "string", tenantId: "string" },
          candidateSchema: { id: "number" },
        }),
      })
    );
    expect(drifted.status).toBe(201);
    const body = (await drifted.json()) as {
      record: {
        id: string;
        status: string;
        payload: { gatePassed: boolean; breakingChanges: string[] };
      };
    };
    expect(body.record.status).toBe("failed");
    expect(body.record.payload.gatePassed).toBe(false);
    expect(body.record.payload.breakingChanges).toContain("removed:tenantId");
    expect(body.record.payload.breakingChanges).toContain("type_changed:id:string->number");

    const conflict = await handlers.PATCH(
      new Request("https://app.example.com/api/v2/r11/ci-quality", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: body.record.id,
          expectedVersion: 99,
          status: "passed",
        }),
      })
    );
    expect(conflict.status).toBe(409);

    const deleted = await handlers.DELETE(
      new Request("https://app.example.com/api/v2/r11/ci-quality", {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id: body.record.id }),
      })
    );
    expect(deleted.status).toBe(409);
    expect(env.ledger).toHaveLength(1);

    const tightHandlers = createBatch3RouteHandlers("f15", {
      ...env,
      resilience: new Batch3ResilienceController({ maxTokens: 1, refillPerSec: 0 }),
    });
    expect(
      (
        await tightHandlers.GET(
          new Request("https://app.example.com/api/v2/r11/ci-quality", {
            headers: { Authorization: `Bearer ${ADMIN_API_KEY}` },
          })
        )
      ).status
    ).toBe(200);
    expect(
      (
        await tightHandlers.GET(
          new Request("https://app.example.com/api/v2/r11/ci-quality", {
            headers: { Authorization: `Bearer ${ADMIN_API_KEY}` },
          })
        )
      ).status
    ).toBe(429);
  });
});
