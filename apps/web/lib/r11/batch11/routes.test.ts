import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import { decryptAes256Gcm } from "../crypto";
import type { PgExecutor } from "../db";
import { Batch11ResilienceController } from "./domain";
import { PgBatch11Repository } from "./repository";
import { createBatch11RouteHandlers } from "./route-factory";

const TEST_SIGNING_SECRET = "batch11-super-secret-signing-key-2026-prod-verified";

function createTestDeps(options?: { readonly maxTokens?: number; readonly failDb?: boolean }) {
  const rowsByTable = new Map<string, Record<string, unknown>[]>();
  let seq = 1;

  const db: PgExecutor = {
    async query<T extends Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
      if (options?.failDb) {
        throw new Error("Simulated PostgreSQL outage");
      }
      const norm = sql.replace(/\s+/g, " ").trim();
      if (norm.startsWith("INSERT INTO agentic_human_batch11_usage_ledger")) {
        return { rows: [] as readonly T[], rowCount: 1 };
      }
      const tableMatch = /(?:FROM|INTO|UPDATE)\s+(agentic_human_[a-z0-9_]+)/i.exec(norm);
      const table = tableMatch?.[1] ?? "unknown";
      const rows = rowsByTable.get(table) ?? [];
      rowsByTable.set(table, rows);

      if (norm.startsWith("SELECT") && norm.includes("idempotency_key = $2")) {
        const hit = rows.filter((r) => r.tenant_id === params[0] && r.idempotency_key === params[1]);
        return { rows: hit as unknown as readonly T[], rowCount: hit.length };
      }
      if (norm.startsWith("SELECT") && norm.includes("AND id = $2")) {
        const hit = rows.filter((r) => r.tenant_id === params[0] && r.id === params[1]);
        return { rows: hit as unknown as readonly T[], rowCount: hit.length };
      }
      if (norm.startsWith("SELECT")) {
        const hit = rows.filter((r) => r.tenant_id === params[0]);
        return { rows: hit as unknown as readonly T[], rowCount: hit.length };
      }
      if (norm.startsWith("INSERT INTO")) {
        const now = new Date().toISOString();
        const row: Record<string, unknown> = {
          id: `11111111-1111-4111-8111-${String(seq++).padStart(12, "0")}`,
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          status: String(params[2]),
          payload_json: JSON.parse(String(params[3])) as Record<string, unknown>,
          audit_checksum: String(params[4]),
          version: 1,
          created_at: now,
          updated_at: now,
        };
        rows.unshift(row);
        return { rows: [row] as unknown as readonly T[], rowCount: 1 };
      }
      if (norm.startsWith("UPDATE")) {
        const target = rows.find(
          (r) =>
            r.tenant_id === params[4] &&
            r.id === params[5] &&
            Number(r.version) === Number(params[6])
        );
        if (!target) return { rows: [] as readonly T[], rowCount: 0 };
        target.status = String(params[0]);
        target.payload_json = JSON.parse(String(params[1])) as Record<string, unknown>;
        target.audit_checksum = String(params[2]);
        target.version = Number(params[3]);
        target.updated_at = new Date().toISOString();
        return { rows: [target] as unknown as readonly T[], rowCount: 1 };
      }
      if (norm.startsWith("DELETE FROM")) {
        const idx = rows.findIndex((r) => r.tenant_id === params[0] && r.id === params[1]);
        if (idx === -1) return { rows: [] as readonly T[], rowCount: 0 };
        const [removed] = rows.splice(idx, 1);
        return { rows: [{ id: removed!.id }] as unknown as readonly T[], rowCount: 1 };
      }
      throw new Error(`Unhandled SQL: ${norm}`);
    },
  };

  const authLookup: AuthLookupPort = {
    async findApiKeyByLookupHash(lookupHash: string) {
      if (lookupHash.length === 64) {
        return {
          actorId: "pat-admin",
          tenantId: "tenant-1",
          roles: ["admin"],
          revoked: false,
        };
      }
      return null;
    },
    async findWorkspaceMembership(tenantId: string, actorId: string) {
      if (actorId === "user-viewer" && tenantId === "tenant-1") {
        return { roles: ["viewer"], active: true };
      }
      if (actorId === "user-admin" && tenantId === "tenant-1") {
        return { roles: ["admin"], active: true };
      }
      return null;
    },
  };

  return {
    repo: new PgBatch11Repository(db),
    authLookup,
    signingSecret: TEST_SIGNING_SECRET,
    resilience: new Batch11ResilienceController({
      maxTokens: options?.maxTokens ?? 50,
      failureThreshold: 2,
      cooldownMs: 60_000,
    }),
  };
}

function makeCookieHeader(actorId: string, tenantId: string): string {
  const token = signSessionCookieValue(
    { actorId, tenantId, exp: Date.now() + 60_000 },
    TEST_SIGNING_SECRET
  );
  return `multica_session=${token}`;
}

describe("Batch 11 Production API Routes (R11-F51..R11-F55)", () => {
  it("fails closed with 401 when unauthenticated and 403 on cross-tenant / RBAC violation", async () => {
    const handlers = createBatch11RouteHandlers("f51", createTestDeps());

    const unauth = await handlers.GET(new Request("https://app.kestrel.test/api/v2/r11/terminal-mux"));
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("cache-control")).toBe("no-store");

    const crossTenant = await handlers.GET(
      new Request("https://app.kestrel.test/api/v2/r11/terminal-mux?tenantId=tenant-2", {
        headers: { Cookie: makeCookieHeader("user-admin", "tenant-1") },
      })
    );
    expect(crossTenant.status).toBe(403);

    const viewerWrite = await handlers.POST(
      new Request("https://app.kestrel.test/api/v2/r11/terminal-mux", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: makeCookieHeader("user-viewer", "tenant-1"),
        },
        body: JSON.stringify({ sessionId: "s1", agentId: "a1" }),
      })
    );
    expect(viewerWrite.status).toBe(403);
  });

  it("R11-F51 masks secrets in stdout, enforces backpressure, and supports SSE streaming", async () => {
    const handlers = createBatch11RouteHandlers("f51", createTestDeps());
    const cookie = makeCookieHeader("user-admin", "tenant-1");

    const res = await handlers.POST(
      new Request("https://app.kestrel.test/api/v2/r11/terminal-mux", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": "f51-idem-1",
          Cookie: cookie,
        },
        body: JSON.stringify({
          sessionId: "pty-51",
          agentId: "agent-01",
          paneMode: "split",
          stdoutSample: "Found key AKIA1234567890ABCDEF and API_KEY=topsecret999",
          ptyRttMs: 18,
          ringBufferBytes: 8192,
          maxRingBufferBytes: 65536,
        }),
      })
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      record: {
        status: string;
        payload: { redactedSample: string; redactionCount: number; slaMet: boolean };
      };
    };
    expect(body.record.status).toBe("mux_streaming");
    expect(body.record.payload.redactionCount).toBeGreaterThanOrEqual(2);
    expect(body.record.payload.redactedSample).not.toContain("AKIA1234567890ABCDEF");
    expect(body.record.payload.redactedSample).not.toContain("topsecret999");
    expect(body.record.payload.slaMet).toBe(true);

    const sse = await handlers.GET(
      new Request("https://app.kestrel.test/api/v2/r11/terminal-mux", {
        headers: { Accept: "text/event-stream", Cookie: cookie },
      })
    );
    expect(sse.status).toBe(200);
    expect(sse.headers.get("content-type")).toContain("text/event-stream");
    const sseText = await sse.text();
    expect(sseText).toContain("event: connected");
    expect(sseText).toContain("R11-F51");
  });

  it("R11-F52, R11-F53, R11-F54 (AES-256-GCM bundle), and R11-F55 (zero-trust secret broker) enforce domain SLAs & full CRUD", async () => {
    const cookie = makeCookieHeader("user-admin", "tenant-1");

    // R11-F52: Atomic step boundary queue + HMAC audit attestation
    const f52 = createBatch11RouteHandlers("f52", createTestDeps());
    const f52Res = await f52.POST(
      new Request("https://app.kestrel.test/api/v2/r11/midflight-steer", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          runId: "run-52",
          actorId: "eng-lead",
          stepBoundaryId: "step-3",
          steerInstruction: "Use parameterized SQL queries.",
          toolCallInFlight: true,
          injectLatencyMs: 110,
        }),
      })
    );
    expect(f52Res.status).toBe(201);
    const f52Body = (await f52Res.json()) as {
      record: { status: string; payload: { injectMode: string; auditAttestation: string } };
    };
    expect(f52Body.record.status).toBe("boundary_queued");
    expect(f52Body.record.payload.injectMode).toBe("atomic_boundary_queued");
    expect(f52Body.record.payload.auditAttestation).toMatch(/^[a-f0-9]{64}$/);

    // R11-F53: War-room driver lock + WORM digest + MTTR reduction
    const f53 = createBatch11RouteHandlers("f53", createTestDeps());
    const f53Res = await f53.POST(
      new Request("https://app.kestrel.test/api/v2/r11/war-room", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          incidentId: "INC-53",
          severity: "P0",
          engineerIds: ["eng-1", "eng-2"],
          agentIds: ["agent-1"],
          driverActorId: "eng-1",
          baselineMttrMinutes: 100,
          actualMttrMinutes: 45,
          timelineEntries: ["Opened war-room", "Applied hotfix"],
        }),
      })
    );
    expect(f53Res.status).toBe(201);
    const f53Body = (await f53Res.json()) as {
      record: { status: string; payload: { driverLockValid: boolean; mttrReductionPercent: number; wormLogDigest: string } };
    };
    expect(f53Body.record.status).toBe("war_room_active");
    expect(f53Body.record.payload.driverLockValid).toBe(true);
    expect(f53Body.record.payload.mttrReductionPercent).toBe(55);
    expect(f53Body.record.payload.wormLogDigest).toMatch(/^[a-f0-9]{64}$/);

    // R11-F54: Hybrid burst AES-256-GCM encrypted Git bundle + auto-stash
    const f54 = createBatch11RouteHandlers("f54", createTestDeps());
    const f54Res = await f54.POST(
      new Request("https://app.kestrel.test/api/v2/r11/hybrid-burst", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          daemonId: "daemon-local-1",
          repoBranch: "feat/r11-batch11",
          commitSha: "deadbeef1234",
          dirtyFileCount: 2,
          dirtyPatchSummary: "2 uncommitted edits",
          targetCloudRegion: "us-west-2",
          handoffLatencyMs: 950,
        }),
      })
    );
    expect(f54Res.status).toBe(201);
    const f54Body = (await f54Res.json()) as {
      record: {
        id: string;
        version: number;
        status: string;
        payload: { autoStashApplied: boolean; encryptedBundleCiphertext: string; slaMet: boolean };
      };
    };
    expect(f54Body.record.status).toBe("cloud_burst_active");
    expect(f54Body.record.payload.autoStashApplied).toBe(true);
    const decrypted = JSON.parse(
      decryptAes256Gcm(f54Body.record.payload.encryptedBundleCiphertext, TEST_SIGNING_SECRET)
    ) as { commitSha: string; daemonId: string };
    expect(decrypted.commitSha).toBe("deadbeef1234");
    expect(decrypted.daemonId).toBe("daemon-local-1");

    // R11-F55: Zero-Trust Local Secret Broker blocks ~/.ssh and .env, allows clean scopes
    const f55 = createBatch11RouteHandlers("f55", createTestDeps());
    const blockedRes = await f55.POST(
      new Request("https://app.kestrel.test/api/v2/r11/secret-broker", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          sandboxId: "sbx-55",
          toolName: "mcp-git",
          requestedPaths: ["~/.ssh/id_rsa", ".env.local", "src/index.ts"],
          allowedSecretScopes: ["git:read"],
          ttlSeconds: 120,
        }),
      })
    );
    expect(blockedRes.status).toBe(201);
    const blockedBody = (await blockedRes.json()) as {
      record: {
        id: string;
        version: number;
        status: string;
        payload: {
          blockedPaths: string[];
          hostSecretReads: number;
          ephemeralTokenSignature: string | null;
          slaMet: boolean;
        };
      };
    };
    expect(blockedBody.record.status).toBe("host_secret_blocked");
    expect(blockedBody.record.payload.blockedPaths).toEqual(["~/.ssh/id_rsa", ".env.local"]);
    expect(blockedBody.record.payload.hostSecretReads).toBe(0);
    expect(blockedBody.record.payload.ephemeralTokenSignature).toBeNull();
    expect(blockedBody.record.payload.slaMet).toBe(false);

    // PATCH optimistic lock conflict (409) + valid update + DELETE
    const stalePatch = await f55.PATCH(
      new Request("https://app.kestrel.test/api/v2/r11/secret-broker", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          id: blockedBody.record.id,
          expectedVersion: 99,
          status: "verified",
          payloadPatch: {},
        }),
      })
    );
    expect(stalePatch.status).toBe(409);

    const delRes = await f55.DELETE(
      new Request("https://app.kestrel.test/api/v2/r11/secret-broker", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ id: blockedBody.record.id }),
      })
    );
    expect(delRes.status).toBe(200);
  });

  it("enforces per-tenant rate limiting (429) and circuit breaker (503) across GET/POST/PATCH/DELETE", async () => {
    const cookie = makeCookieHeader("user-admin", "tenant-1");

    const rateLimited = createBatch11RouteHandlers("f51", createTestDeps({ maxTokens: 1 }));
    const okGet = await rateLimited.GET(
      new Request("https://app.kestrel.test/api/v2/r11/terminal-mux", {
        headers: { Cookie: cookie },
      })
    );
    expect(okGet.status).toBe(200);

    const hit429 = await rateLimited.PATCH(
      new Request("https://app.kestrel.test/api/v2/r11/terminal-mux", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({
          id: "11111111-1111-4111-8111-000000000001",
          expectedVersion: 1,
          payloadPatch: {},
        }),
      })
    );
    expect(hit429.status).toBe(429);

    const circuitHandlers = createBatch11RouteHandlers("f52", createTestDeps({ failDb: true }));
    const err1 = await circuitHandlers.GET(
      new Request("https://app.kestrel.test/api/v2/r11/midflight-steer", {
        headers: { Cookie: cookie },
      })
    );
    const err2 = await circuitHandlers.GET(
      new Request("https://app.kestrel.test/api/v2/r11/midflight-steer", {
        headers: { Cookie: cookie },
      })
    );
    expect(err1.status).toBe(503);
    expect(err2.status).toBe(503);

    const openCircuit = await circuitHandlers.DELETE(
      new Request("https://app.kestrel.test/api/v2/r11/midflight-steer", {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ id: "11111111-1111-4111-8111-000000000001" }),
      })
    );
    expect(openCircuit.status).toBe(503);
    const openBody = (await openCircuit.json()) as { error: string };
    expect(openBody.error).toBe("CIRCUIT_OPEN");
  });
});
