import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import { decryptAes256Gcm, sha256Hex } from "../crypto";
import type { PgExecutor, PgQueryResult } from "../db";
import { Batch2ResilienceController } from "./domain";
import { PgBatch2Repository } from "./repository";
import { createBatch2RouteHandlers } from "./route-factory";

const SIGNING_SECRET = "test-r11-batch2-signing-secret-at-least-32-chars!!";
const ADMIN_API_KEY = "r11_live_batch2_admin_key_999";
const VIEWER_API_KEY = "r11_live_batch2_viewer_key_111";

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
      if (trimmed.startsWith("INSERT INTO agentic_human_batch2_usage_ledger")) {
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
          id: `b2-rec-${seq}`,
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
        return {
          actorId: "admin-1",
          tenantId: "tenant-alpha",
          roles: ["admin"],
          revoked: false,
        };
      }
      if (lookupHash === viewerHash) {
        return {
          actorId: "viewer-1",
          tenantId: "tenant-alpha",
          roles: ["viewer"],
          revoked: false,
        };
      }
      return null;
    },
    async findWorkspaceMembership(tenantId: string, actorId: string) {
      if (actorId === "member-session-1" && tenantId === "tenant-alpha") {
        return {
          roles: ["member"],
          active: true,
        };
      }
      return null;
    },
  };

  return {
    repo: new PgBatch2Repository(db),
    authLookup,
    signingSecret: SIGNING_SECRET,
    resilience: new Batch2ResilienceController({ maxTokens: 50, refillPerSec: 1 }),
    ledger,
  };
}

describe("Batch 2 Production Routes (R11-F06 through R11-F10)", () => {
  it("fails closed with 401 when unauthenticated and rejects spoofed tenant headers (403 IDOR)", async () => {
    const env = createTestEnv();
    const handlers = createBatch2RouteHandlers("f06", env);

    const unauth = await handlers.GET(
      new Request("https://app.example.com/api/v2/r11/cross-repo-handoff", {
        headers: {
          "x-tenant-id": "tenant-alpha",
          "x-actor-id": "spoofed",
          "x-actor-roles": "admin",
        },
      })
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("cache-control")).toBe("no-store");

    const idor = await handlers.GET(
      new Request("https://app.example.com/api/v2/r11/cross-repo-handoff?tenantId=tenant-beta", {
        headers: { Authorization: `Bearer ${ADMIN_API_KEY}` },
      })
    );
    expect(idor.status).toBe(403);
  });

  it("enforces RBAC (viewer denied POST 403) and computes RRF + bitmap pre-filter for R11-F06", async () => {
    const env = createTestEnv();
    const handlers = createBatch2RouteHandlers("f06", env);

    const viewerPost = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/cross-repo-handoff", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${VIEWER_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sourceRepo: "org/a",
          targetRepo: "org/b",
          queryText: "find auth guard",
          rankedLists: [["doc-1", "doc-2"]],
        }),
      })
    );
    expect(viewerPost.status).toBe(403);

    const created = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/cross-repo-handoff", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": "f06-idem-1",
        },
        body: JSON.stringify({
          sourceRepo: "Planeshiffhter/agentic-human",
          targetRepo: "Planeshiffhter/multica-core",
          queryText: "vector clock merge",
          rankedLists: [
            ["doc-1", "doc-2", "doc-3"],
            ["doc-2", "doc-1"],
          ],
          preFilterBitmaps: [["doc-1", "doc-2"]],
          memoryBudgetMb: 384,
        }),
      })
    );
    expect(created.status).toBe(201);
    const body = (await created.json()) as {
      featureId: string;
      latencyMs: number;
      record: { payload: { spillToDiskEnabled: boolean; rrfResults: { id: string }[] } };
      cloudEvent: { type: string; specversion: string };
    };
    expect(body.featureId).toBe("R11-F06");
    expect(body.latencyMs).toBeGreaterThanOrEqual(0);
    expect(body.record.payload.spillToDiskEnabled).toBe(true);
    expect(body.record.payload.rrfResults.map((r) => r.id)).toEqual(["doc-1", "doc-2"]);
    expect(body.cloudEvent.specversion).toBe("1.0");
    expect(body.cloudEvent.type).toBe("com.kestrel.r11.cross_repo_context_handoff_bus.v1");

    // Idempotency replay returns 200 without duplicating
    const replay = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/cross-repo-handoff", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": "f06-idem-1",
        },
        body: JSON.stringify({
          sourceRepo: "Planeshiffhter/agentic-human",
          targetRepo: "Planeshiffhter/multica-core",
          queryText: "vector clock merge",
          rankedLists: [["doc-1"]],
        }),
      })
    );
    expect(replay.status).toBe(200);
  });

  it("encrypts WebRTC token via AES-256-GCM and isolates circuit breaker per downstream target for R11-F07", async () => {
    const env = createTestEnv();
    const handlers = createBatch2RouteHandlers("f07", env);
    for (let i = 0; i < 5; i += 1) {
      env.resilience.recordFailure("tenant-alpha:sfu-degraded");
    }

    const res = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/voice-pair-mode", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sessionName: "war-room-1",
          downstreamTarget: "sfu-degraded",
          mediaMode: "voice+screen",
          rtcSessionToken: "super-secret-rtc-token-xyz",
          retryAttempt: 2,
        }),
      })
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      degradedMode: boolean;
      record: {
        status: string;
        payload: { encryptedRtcSessionToken: string; nextBackoffMs: number };
      };
    };
    expect(body.degradedMode).toBe(true);
    expect(body.record.status).toBe("degraded");
    expect(body.record.payload.nextBackoffMs).toBeGreaterThan(0);
    expect(
      decryptAes256Gcm(body.record.payload.encryptedRtcSessionToken, SIGNING_SECRET)
    ).toBe("super-secret-rtc-token-xyz");
  });

  it("blocks forbidden host isolate capabilities (400) and supports signed session cookies for R11-F08", async () => {
    const env = createTestEnv();
    const handlers = createBatch2RouteHandlers("f08", env);
    const cookieVal = signSessionCookieValue({ actorId: "member-session-1", tenantId: "tenant-alpha", exp: Date.now() + 3600_000 }, SIGNING_SECRET);

    const rejected = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/workspace-isolation", {
        method: "POST",
        headers: {
          Cookie: `multica_session=${cookieVal}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          isolateName: "escape-attempt",
          runtimeKind: "wasm",
          abiVersion: "v2",
          capabilities: ["host:fs:root"],
        }),
      })
    );
    expect(rejected.status).toBe(400);

    const accepted = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/workspace-isolation", {
        method: "POST",
        headers: {
          Cookie: `multica_session=${cookieVal}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          isolateName: "plugin-sandbox",
          runtimeKind: "microvm",
          abiVersion: "v2",
          capabilities: ["tenant:kv:read"],
          cpuQuotaMs: 500,
          memoryLimitMb: 128,
        }),
      })
    );
    expect(accepted.status).toBe(201);
  });

  it("evaluates transitive Zanzibar ReBAC graph + HMAC outbox proof and streams SSE for R11-F09", async () => {
    const env = createTestEnv();
    const handlers = createBatch2RouteHandlers("f09", env);

    const res = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/rebac-isolation", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          subject: "user:alice",
          relation: "edit",
          object: "repo:agentic-human",
          tuples: [
            { subject: "user:alice", relation: "member", object: "group:core" },
            { subject: "group:core", relation: "edit", object: "repo:agentic-human" },
          ],
        }),
      })
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      record: { status: string; payload: { allowed: boolean; hops: number; outboxSignature: string } };
    };
    expect(body.record.status).toBe("verified");
    expect(body.record.payload.allowed).toBe(true);
    expect(body.record.payload.hops).toBe(2);
    expect(body.record.payload.outboxSignature).toHaveLength(64);

    const sse = await handlers.GET(
      new Request("https://app.example.com/api/v2/r11/rebac-isolation", {
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          Accept: "text/event-stream",
        },
      })
    );
    expect(sse.status).toBe(200);
    expect(sse.headers.get("content-type")).toContain("text/event-stream");
    const sseText = await sse.text();
    expect(sseText).toContain("event: connected");
    expect(sseText).toContain("event: record");
  });

  it("redacts/blocks DLP secrets, picks Pareto AI model, enforces 409 lock, 429 rate limit, and immutable ledger on DELETE for R11-F10", async () => {
    const env = createTestEnv();
    const handlers = createBatch2RouteHandlers("f10", {...env,router:{
      origin:"https://router.example.test",token:"local-token",models:[
        { modelId:"dominated-slow",costPer1kTokensUsd:0.02,expectedLatencyMs:900,qualityScore:0.7 },
        { modelId:"pareto-best",costPer1kTokensUsd:0.002,expectedLatencyMs:150,qualityScore:0.95 },
      ],
      fetcher:async()=>Response.json({model:"pareto-best",choices:[{message:{content:"Done"},finish_reason:"stop"}],usage:{prompt_tokens:7,completion_tokens:2,total_tokens:9}})
    }});

    const blocked = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/ai-router-dlp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key":"r38-key",
        },
        body: JSON.stringify({
          promptText: "Use key sk-abcdefghijklmnop123456 to deploy",
          dlpMode: "block",
          schemaVersion: 1,
        }),
      })
    );
    expect(blocked.status).toBe(400);

    const routed = await handlers.POST(
      new Request("https://app.example.com/api/v2/r11/ai-router-dlp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key":"r38-key",
        },
        body: JSON.stringify({
          promptText: "Email report to alice@example.com with SSN 123-45-6789",
          dlpMode: "redact",
          schemaVersion: 1,
        }),
      })
    );
    expect(routed.status).toBe(201);
    const routedBody = (await routed.json()) as {
      record: {
        id: string;
        version: number;
        payload: { redactedPrompt: string; selectedModelId: string; paretoFrontier: string[] };
      };
    };
    expect(routedBody.record.payload.redactedPrompt).toContain("[REDACTED:EMAIL]");
    expect(routedBody.record.payload.redactedPrompt).toContain("[REDACTED:SSN]");
    expect(routedBody.record.payload.selectedModelId).toBe("pareto-best");
    expect(routedBody.record.payload.paretoFrontier).toEqual(["pareto-best"]);

    const conflict = await handlers.PATCH(
      new Request("https://app.example.com/api/v2/r11/ai-router-dlp", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key":"r38-key",
        },
        body: JSON.stringify({
          id: routedBody.record.id,
          expectedVersion: 5,
          status: "completed",
        }),
      })
    );
    expect(conflict.status).toBe(409);

    const deleted = await handlers.DELETE(
      new Request("https://app.example.com/api/v2/r11/ai-router-dlp", {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${ADMIN_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key":"r38-key",
        },
        body: JSON.stringify({ id: routedBody.record.id, expectedVersion: 1 }),
      })
    );
    expect(deleted.status).toBe(200);
    const delBody = (await deleted.json()) as { usageRefunded: boolean };
    expect(delBody.usageRefunded).toBe(false);
    expect(env.ledger.length).toBeGreaterThanOrEqual(2);

    // Rate limit 429 verification
    const tightResilience = new Batch2ResilienceController({ maxTokens: 1, refillPerSec: 0 });
    const tightHandlers = createBatch2RouteHandlers("f10", {
      ...env,
      resilience: tightResilience,
    });
    const firstGet = await tightHandlers.GET(
      new Request("https://app.example.com/api/v2/r11/ai-router-dlp", {
        headers: { Authorization: `Bearer ${ADMIN_API_KEY}` },
      })
    );
    expect(firstGet.status).toBe(200);
    const secondGet = await tightHandlers.GET(
      new Request("https://app.example.com/api/v2/r11/ai-router-dlp", {
        headers: { Authorization: `Bearer ${ADMIN_API_KEY}` },
      })
    );
    expect(secondGet.status).toBe(429);
  });
});
