import { describe, expect, it, vi } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import { sha256Hex } from "../crypto";
import type { PgExecutor, PgQueryResult } from "../db";
import { Batch3ResilienceController } from "./domain";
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
          id: table.endsWith("_f12")?crypto.randomUUID():`b3-rec-${seq}`,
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
      if(actorId==="reviewer"&&tenantId==="tenant-alpha")return {roles:["admin"],active:true};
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

  it("only grants execution to an independently approved and scoped request",async()=>{
   const env=createTestEnv();
   const api=createBatch3RouteHandlers("f12",env);
   const url="https://app.example.com/api/v2/r11/mcp-gateway";
   const member=signSessionCookieValue({actorId:"member-session-1",tenantId:"tenant-alpha",exp:Date.now()+60000},SIGNING_SECRET);
   const submit=(body:unknown)=>api.POST(new Request(url,{method:"POST",headers:{cookie:"multica_session="+member,"idempotency-key":"tool"} ,body:JSON.stringify(body)}));
   const data={toolName:"document.summary",schemaVersion:1,params:{documentId:crypto.randomUUID(),maxWords:100}};
   for(const invalid of [{...data,approvalDecision:"approved"},{...data,capabilityToken:"forged"},{...data,params:{...data.params,extra:true}},{...data,params:{}},{...data,toolName:"unknown"}]){
    expect((await submit(invalid)).status).toBe(400);
   }
   const {record}=await (await submit(data)).json();
   expect(record.status).toBe("pending_approval");
   expect((await submit(data)).status).toBe(200);
   expect((await submit({...data,params:{...data.params,maxWords:12}})).status).toBe(409);
   const change=(action:string,expectedVersion=1,headers:HeadersInit={cookie:"multica_session="+member})=>api.PATCH(new Request(url,{method:"PATCH",headers,body:JSON.stringify({schemaVersion:1,id:record.id,expectedVersion,action})}));
   expect((await change("approve")).status).toBe(403);
   expect((await change("execute")).status).toBe(403);
   expect((await change("approve",1,{authorization:"Bearer "+ADMIN_API_KEY})).status).toBe(404);
   expect((await change("cancel")).status).toBe(200);
   expect((await change("approve")).status).toBe(409);
   expect((await api.DELETE(new Request(url,{method:"DELETE",headers:{cookie:"multica_session="+member}}))).status).toBe(409);
   expect(env.ledger).toHaveLength(0);
  });

  it("only exposes pending tools to the requesting member and a separate reviewer session",async()=>{
   const env=createTestEnv();
   const h=createBatch3RouteHandlers("f12",env);
   const url="https://app.example.com/api/v2/r11/mcp-gateway";
   const asUser=(actorId:string)=>({cookie:"multica_session="+signSessionCookieValue({actorId,tenantId:"tenant-alpha",exp:Date.now()+60000},SIGNING_SECRET)});
   const headers=asUser("member-session-1");
   const review=asUser("reviewer");
   const data={schemaVersion:1,toolName:"document.summary",params:{documentId:crypto.randomUUID(),maxWords:100}};
   const post=()=>h.POST(new Request(url,{method:"POST",headers:{...headers,"idempotency-key":"proposal"},body:JSON.stringify(data)}));
   const {record}=await (await post()).json();
   const inbox=await h.GET(new Request(url,{headers:review}));
   expect((await inbox.json()).records[0].payload.canReview).toBe(true);
   const patch=(step:string,version:number,user:HeadersInit)=>h.PATCH(new Request(url,{method:"PATCH",headers:user,body:JSON.stringify({schemaVersion:1,id:record.id,expectedVersion:version,action:step})}));
   expect((await patch("approve",1,review)).status).toBe(200);
   expect((await patch("execute",2,review)).status).toBe(403);
   expect((await patch("deny",2,review)).status).toBe(409);
   expect((await (await h.GET(new Request(url,{headers:review}))).json()).records).toEqual([]);
   vi.stubEnv("R11_MCP_ORIGIN","");
   try{expect((await patch("execute",2,headers)).status).toBe(503)}finally{vi.unstubAllEnvs()}
   expect(env.ledger).toHaveLength(0);
   expect((await patch("cancel",2,headers)).status).toBe(200);
  });

  it("signs CloudEvents outbox payloads and streams SSE for R11-F13", async () => {
    const env = createTestEnv();
    const handlers = createBatch3RouteHandlers("f13", env);

    const created = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/cloudevents-bridge", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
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
