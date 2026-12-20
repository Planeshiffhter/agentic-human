import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import type { PgExecutor } from "../db";
import {
  Batch6ResilienceController,
  extractLightRagMultiHopGraph,
  mapScimGroupToRebacTuples,
  planVoiceTtsSession,
  routeNeuralOcrPipeline,
  signDkimEmailDispatch,
  verifyInboundReplyToken,
} from "./domain";
import { PgBatch6Repository, type Batch6FeatureKey } from "./repository";
import { createBatch6RouteHandlers } from "./route-factory";

const TEST_SECRET = "batch6-test-signing-secret-32bytes-minimum-key";

function createTestAuthLookup(): AuthLookupPort {
  return {
    async findApiKeyByLookupHash() {
      return null;
    },
    async findWorkspaceMembership(tenantId, actorId) {
      if (tenantId === "tenant-alpha" && actorId === "actor-admin") {
        return { roles: ["admin"], active: true };
      }
      if (tenantId === "tenant-alpha" && actorId === "actor-viewer") {
        return { roles: ["viewer"], active: true };
      }
      return null;
    },
  };
}

function makeCookieHeader(actorId: string, tenantId = "tenant-alpha"): string {
  const token = signSessionCookieValue(
    { actorId, tenantId, exp: Date.now() + 3_600_000 },
    TEST_SECRET
  );
  return `multica_session=${token}`;
}

interface StoredRow {
  id: string;
  tenant_id: string;
  idempotency_key: string;
  status: string;
  payload_json: Record<string, unknown>;
  audit_checksum: string;
  version: number;
  created_at: string;
  updated_at: string;
}

function createInMemoryPgStub(): PgExecutor {
  const tables = new Map<string, StoredRow[]>();
  let seq = 0;

  return {
    async query<T extends Record<string, unknown>>(sql: string, params: readonly unknown[] = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();
      if (normalized.startsWith("INSERT INTO agentic_human_batch6_usage_ledger")) {
        return { rows: [] as T[], rowCount: 1 };
      }
      const match = normalized.match(/(?:FROM|INTO|UPDATE)\s+(agentic_human_[a-z0-9_]+)/i);
      const table = match?.[1] ?? "unknown";
      const rows = tables.get(table) ?? [];
      tables.set(table, rows);

      if (normalized.startsWith("SELECT") && normalized.includes("idempotency_key = $2")) {
        const found = rows.filter(
          (r) => r.tenant_id === params[0] && r.idempotency_key === params[1]
        );
        return { rows: found as unknown as T[], rowCount: found.length };
      }
      if (normalized.startsWith("SELECT") && normalized.includes("id = $2")) {
        const found = rows.filter((r) => r.tenant_id === params[0] && r.id === params[1]);
        return { rows: found as unknown as T[], rowCount: found.length };
      }
      if (normalized.startsWith("SELECT")) {
        const found = rows.filter((r) => r.tenant_id === params[0]);
        return { rows: found as unknown as T[], rowCount: found.length };
      }
      if (normalized.startsWith("INSERT INTO")) {
        seq += 1;
        const now = new Date().toISOString();
        const row: StoredRow = {
          id: `10000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
          tenant_id: String(params[0]),
          idempotency_key: String(params[1]),
          status: String(params[2]),
          payload_json: JSON.parse(String(params[3])) as Record<string, unknown>,
          audit_checksum: String(params[4]),
          version: 1,
          created_at: now,
          updated_at: now,
        };
        rows.push(row);
        return { rows: [row] as unknown as T[], rowCount: 1 };
      }
      if (normalized.startsWith("UPDATE")) {
        const idx = rows.findIndex(
          (r) =>
            r.tenant_id === params[4] &&
            r.id === params[5] &&
            r.version === Number(params[6])
        );
        if (idx === -1) return { rows: [] as T[], rowCount: 0 };
        const updated: StoredRow = {
          ...rows[idx]!,
          status: String(params[0]),
          payload_json: JSON.parse(String(params[1])) as Record<string, unknown>,
          audit_checksum: String(params[2]),
          version: Number(params[3]),
          updated_at: new Date().toISOString(),
        };
        rows[idx] = updated;
        return { rows: [updated] as unknown as T[], rowCount: 1 };
      }
      if (normalized.startsWith("DELETE FROM")) {
        const idx = rows.findIndex((r) => r.tenant_id === params[0] && r.id === params[1]);
        if (idx === -1) return { rows: [] as T[], rowCount: 0 };
        const [removed] = rows.splice(idx, 1);
        return { rows: [{ id: removed!.id }] as unknown as T[], rowCount: 1 };
      }
      return { rows: [] as T[], rowCount: 0 };
    },
  };
}

describe("Batch 6 Domain & Route Handlers (R11-F26..F30)", () => {
  it("computes real crypto DKIM/reply tokens, SCIM ReBAC audit chain, LightRAG 2-hop, Voice TTS, and Neural OCR", () => {
    const email = signDkimEmailDispatch(
      {
        fromDomain: "mail.kestrel.dev",
        recipient: "ops@example.com",
        subject: "Status",
        bodyPreview: "Green",
        mtaStsMode: "enforce",
        dkimSelector: "kestrel2026",
        replyThreadId: "thr-1",
        enqueueLatencyMs: 35,
      },
      "tenant-alpha",
      TEST_SECRET
    );
    expect(email.mtaStsCompliant).toBe(true);
    expect(email.slaMet).toBe(true);
    expect(
      verifyInboundReplyToken(
        "tenant-alpha",
        "thr-1",
        "ops@example.com",
        email.replyToken,
        TEST_SECRET
      )
    ).toBe(true);

    const scim = mapScimGroupToRebacTuples(
      {
        idpProtocol: "saml2",
        issuerUri: "https://idp.example.com/saml",
        scimGroupId: "grp-sec",
        memberSubjectIds: ["u2", "u1", "u1"],
        targetRole: "admin",
        previousAuditHash: "0000000000000000",
        propagationMs: 12,
      },
      "tenant-alpha"
    );
    expect(scim.tuples).toHaveLength(2);
    expect(scim.auditChainHash).toHaveLength(64);
    expect(scim.slaMet).toBe(true);

    const rag = extractLightRagMultiHopGraph({
      workspaceGraphId: "g1",
      seedEntity: "A",
      edges: [
        { source: "A", relation: "calls", target: "B", weight: 0.9 },
        { source: "B", relation: "reads", target: "C", weight: 0.8 },
        { source: "C", relation: "writes", target: "D", weight: 0.7 },
      ],
      maxHops: 2,
      queryLatencyMs: 65,
    });
    expect(rag.visitedEntities).toEqual(["A", "B", "C"]);
    expect(rag.slaMet).toBe(true);

    const voice = planVoiceTtsSession({
      locale: "en-US",
      voiceModel: "kokoro-v1",
      codec: "opus",
      sampleRateHz: 24000,
      vadThreshold: 0.75,
      transcript: "Hello world from voice command mode",
      ttfaMs: 140,
    });
    expect(voice.vadEndpointMode).toBe("aggressive");
    expect(voice.chunkCount).toBeGreaterThan(10);
    expect(voice.slaMet).toBe(true);

    const ocr = routeNeuralOcrPipeline({
      attachmentName: "scan.pdf",
      pageCount: 2,
      confidenceScore: 0.42,
      extractedLines: ["Total", "$420.00"],
      latencyPerPageMs: 120,
    });
    expect(ocr.selectedEngine).toBe("minicpm-v-vision");
    expect(ocr.markdownTable).toContain("| Line | Page | Extracted Text |");
    expect(ocr.slaMet).toBe(true);
  });

  it("enforces fail-closed 401/403/400/409/429 and full authenticated CRUD + SSE across F26..F30", async () => {
    const db = createInMemoryPgStub();
    const repo = new PgBatch6Repository(db);
    const authLookup = createTestAuthLookup();

    const samples: Record<Batch6FeatureKey, Record<string, unknown>> = {
      f26: {
        fromDomain: "mail.kestrel.dev",
        recipient: "ops@example.com",
        subject: "Digest",
        bodyPreview: "Body",
        mtaStsMode: "enforce",
      },
      f27: {
        idpProtocol: "oidc",
        issuerUri: "https://idp.example.com",
        scimGroupId: "grp-eng",
        memberSubjectIds: ["usr-1"],
      },
      f28: {
        workspaceGraphId: "ws-1",
        seedEntity: "auth",
        edges: [{ source: "auth", relation: "guards", target: "api", weight: 0.9 }],
      },
      f29: {
        locale: "es-ES",
        transcript: "Ejecutar pruebas de produccion",
      },
      f30: {
        attachmentName: "receipt.pdf",
        confidenceScore: 0.95,
        extractedLines: ["Receipt #100"],
      },
    };

    for (const key of ["f26", "f27", "f28", "f29", "f30"] as const) {
      const handlers = createBatch6RouteHandlers(key, {
        repo,
        authLookup,
        signingSecret: TEST_SECRET,
        resilience: new Batch6ResilienceController({ maxTokens: 20, refillPerSec: 10 }),
      });

      const unauth = await handlers.GET(new Request("https://app.test/api"));
      expect(unauth.status).toBe(401);
      expect(unauth.headers.get("cache-control")).toBe("no-store");

      const forbidden = await handlers.POST(
        new Request("https://app.test/api", {
          method: "POST",
          headers: {
            Cookie: makeCookieHeader("actor-viewer"),
            "Content-Type": "application/json",
          },
          body: JSON.stringify(samples[key]),
        })
      );
      expect(forbidden.status).toBe(403);

      const invalid = await handlers.POST(
        new Request("https://app.test/api", {
          method: "POST",
          headers: {
            Cookie: makeCookieHeader("actor-admin"),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        })
      );
      expect(invalid.status).toBe(400);

      const created = await handlers.POST(
        new Request("https://app.test/api", {
          method: "POST",
          headers: {
            Cookie: makeCookieHeader("actor-admin"),
            "Content-Type": "application/json",
            "Idempotency-Key": `idem-${key}-1`,
          },
          body: JSON.stringify(samples[key]),
        })
      );
      expect(created.status).toBe(201);
      const createdJson = (await created.json()) as {
        record: { id: string; version: number };
        cloudEvent: { specversion: string };
      };
      expect(createdJson.cloudEvent.specversion).toBe("1.0");

      const conflict = await handlers.PATCH(
        new Request("https://app.test/api", {
          method: "PATCH",
          headers: {
            Cookie: makeCookieHeader("actor-admin"),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            id: createdJson.record.id,
            expectedVersion: 5,
            status: "verified",
          }),
        })
      );
      expect(conflict.status).toBe(409);

      const sse = await handlers.GET(
        new Request("https://app.test/api", {
          headers: {
            Cookie: makeCookieHeader("actor-admin"),
            Accept: "text/event-stream",
          },
        })
      );
      expect(sse.status).toBe(200);
      expect(sse.headers.get("content-type")).toContain("text/event-stream");
    }

    const throttledHandlers = createBatch6RouteHandlers("f26", {
      repo,
      authLookup,
      signingSecret: TEST_SECRET,
      resilience: new Batch6ResilienceController({ maxTokens: 1, refillPerSec: 0 }),
    });
    const okRes = await throttledHandlers.GET(
      new Request("https://app.test/api", {
        headers: { Cookie: makeCookieHeader("actor-admin") },
      })
    );
    expect(okRes.status).toBe(200);
    const rateLimited = await throttledHandlers.GET(
      new Request("https://app.test/api", {
        headers: { Cookie: makeCookieHeader("actor-admin") },
      })
    );
    expect(rateLimited.status).toBe(429);
  });
});
