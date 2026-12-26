import { describe, expect, it } from "vitest";
import { signSessionCookieValue, type AuthLookupPort } from "../auth-guard";
import { decryptAes256Gcm } from "../crypto";
import type { PgExecutor } from "../db";
import { Batch12ResilienceController } from "./domain";
import { PgBatch12Repository } from "./repository";
import { createBatch12RouteHandlers, type Batch12RouteDeps } from "./route-factory";

const TEST_SIGNING_SECRET = "test-batch12-signing-secret-32bytes-minimum!!";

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

function makeDeps(options?: {
  maxTokens?: number;
  failureThreshold?: number;
  forceDbFailure?: boolean;
}): Batch12RouteDeps {
  const tables = new Map<string, StoredRow[]>();
  let seq = 0;

  const db: PgExecutor = {
    async query<T extends Record<string, unknown>>(
      sql: string,
      params: readonly unknown[] = []
    ) {
      if (options?.forceDbFailure) {
        throw new Error("Simulated PG outage");
      }
      const norm = sql.replace(/\s+/g, " ").trim();
      if (norm.startsWith("INSERT INTO agentic_human_batch12_usage_ledger")) {
        return { rows: [] as readonly T[], rowCount: 1 };
      }
      const match = norm.match(
        /(?:FROM|INTO|UPDATE)\s+(agentic_human_[a-z0-9_]+)/i
      );
      const table = match?.[1] ?? "unknown";
      const rows = tables.get(table) ?? [];
      tables.set(table, rows);

      if (norm.startsWith("INSERT INTO")) {
        const dup = rows.find(
          (r) => r.tenant_id === params[0] && r.idempotency_key === params[1]
        );
        if (dup) return { rows: [] as readonly T[], rowCount: 0 };
        seq += 1;
        const now = new Date().toISOString();
        const row: StoredRow = {
          id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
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
        return { rows: [row] as unknown as readonly T[], rowCount: 1 };
      }
      if (norm.startsWith("SELECT") && norm.includes("idempotency_key = $2")) {
        const found = rows.filter(
          (r) => r.tenant_id === params[0] && r.idempotency_key === params[1]
        );
        return { rows: found as unknown as readonly T[], rowCount: found.length };
      }
      if (norm.startsWith("SELECT") && norm.includes("id = $2")) {
        const found = rows.filter(
          (r) => r.tenant_id === params[0] && r.id === params[1]
        );
        return { rows: found as unknown as readonly T[], rowCount: found.length };
      }
      if (norm.startsWith("SELECT")) {
        const found = rows.filter((r) => r.tenant_id === params[0]);
        return { rows: found as unknown as readonly T[], rowCount: found.length };
      }
      if (norm.startsWith("UPDATE")) {
        const target = rows.find(
          (r) =>
            r.tenant_id === params[0] &&
            r.id === params[1] &&
            r.version === Number(params[5])
        );
        if (!target) return { rows: [] as readonly T[], rowCount: 0 };
        target.status = String(params[2]);
        target.payload_json = JSON.parse(String(params[3])) as Record<
          string,
          unknown
        >;
        target.audit_checksum = String(params[4]);
        target.version += 1;
        target.updated_at = new Date().toISOString();
        return { rows: [target] as unknown as readonly T[], rowCount: 1 };
      }
      if (norm.startsWith("DELETE FROM")) {
        const idx = rows.findIndex(
          (r) => r.tenant_id === params[0] && r.id === params[1]
        );
        if (idx === -1) return { rows: [] as readonly T[], rowCount: 0 };
        const [removed] = rows.splice(idx, 1);
        return {
          rows: [{ id: removed!.id }] as unknown as readonly T[],
          rowCount: 1,
        };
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
    repo: new PgBatch12Repository(db),
    authLookup,
    signingSecret: TEST_SIGNING_SECRET,
    resilience: new Batch12ResilienceController({
      maxTokens: options?.maxTokens ?? 50,
      failureThreshold: options?.failureThreshold ?? 2,
    }),
  };
}

function makeCookieHeader(actorId: string, tenantId = "tenant-1"): string {
  const token = signSessionCookieValue(
    {
      actorId,
      tenantId,
      exp: Date.now() + 60_000,
    },
    TEST_SIGNING_SECRET
  );
  return `multica_session=${token}`;
}

describe("Batch 12 Production API Routes (R11-F56..R11-F60)", () => {
  it("fails closed with 401 when unauthenticated and 403 on cross-tenant / RBAC violation", async () => {
    const handlers = createBatch12RouteHandlers("R11-F56", makeDeps());

    const unauth = await handlers.GET(
      new Request("https://app.test/api/v2/r11/egress-firewall")
    );
    expect(unauth.status).toBe(401);

    const crossTenant = await handlers.GET(
      new Request(
        "https://app.test/api/v2/r11/egress-firewall?tenantId=tenant-other",
        {
          headers: { cookie: makeCookieHeader("user-admin", "tenant-1") },
        }
      )
    );
    expect(crossTenant.status).toBe(403);

    const viewerPost = await handlers.POST(
      new Request("https://app.test/api/v2/r11/egress-firewall", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: makeCookieHeader("user-viewer", "tenant-1"),
        },
        body: JSON.stringify({}),
      })
    );
    expect(viewerPost.status).toBe(403);
  });

  it("R11-F56 enforces egress allowlist, curated mirror fallback, DLP exfiltration blocking, and SSE streaming", async () => {
    const handlers = createBatch12RouteHandlers("R11-F56", makeDeps());
    const cookie = makeCookieHeader("user-admin");

    // Reject DLP secret exfiltration attempt with 400
    const dlpBlocked = await handlers.POST(
      new Request("https://app.test/api/v2/r11/egress-firewall", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          sandboxId: "sbx-dlp",
          allowedDomains: ["api.github.com"],
          requestedDestinations: ["api.github.com"],
          mtlsCertPemFingerprint: "a".repeat(64),
          outboundPayloadSample: "exfil sk-abcdefghijklmnop1234",
        }),
      })
    );
    expect(dlpBlocked.status).toBe(400);

    // Valid policy with mirror + blocked exfil domain
    const created = await handlers.POST(
      new Request("https://app.test/api/v2/r11/egress-firewall", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          idempotencyKey: "f56-idem-1",
          sandboxId: "sbx-01",
          allowedDomains: ["api.github.com"],
          requestedDestinations: [
            "api.github.com",
            "registry.npmjs.org",
            "evil.exfil.io",
          ],
          mtlsCertPemFingerprint: "b".repeat(64),
          outboundPayloadSample: "clean build telemetry",
          enableCuratedMirror: true,
        }),
      })
    );
    expect(created.status).toBe(201);
    const body = (await created.json()) as {
      record: { payloadJson: Record<string, unknown> };
    };
    expect(body.record.payloadJson.approvedDestinations).toEqual(["api.github.com"]);
    expect(body.record.payloadJson.mirroredDestinations).toEqual({
      "registry.npmjs.org": "mirror.internal/npm",
    });
    expect(body.record.payloadJson.blockedDestinations).toEqual(["evil.exfil.io"]);
    expect(body.record.payloadJson.unapprovedBlockRatePct).toBe(100);

    const sse = await handlers.GET(
      new Request("https://app.test/api/v2/r11/egress-firewall?stream=sse", {
        headers: { cookie },
      })
    );
    expect(sse.status).toBe(200);
    expect(sse.headers.get("content-type")).toContain("text/event-stream");
    expect(await sse.text()).toContain("event: r11.batch12");
  });

  it("R11-F57, R11-F58, R11-F59, and R11-F60 (AES-256-GCM contract manifest) enforce SLAs & full CRUD", async () => {
    const deps = makeDeps();
    const cookie = makeCookieHeader("user-admin");

    // R11-F57: rejects non-air-gapped endpoint, accepts local vLLM with Kata fallback
    const f57 = createBatch12RouteHandlers("R11-F57", deps);
    const f57Bad = await f57.POST(
      new Request("https://app.test/api/v2/r11/sovereign-k8s", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          clusterName: "gov-west-1",
          helmChartVersion: "1.4.0",
          modelRuntime: "vllm",
          localModelEndpoint: "https://api.openai.com/v1",
          nestedVirtAvailable: false,
        }),
      })
    );
    expect(f57Bad.status).toBe(400);

    const f57Ok = await f57.POST(
      new Request("https://app.test/api/v2/r11/sovereign-k8s", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          clusterName: "gov-west-1",
          helmChartVersion: "1.4.0",
          modelRuntime: "vllm",
          localModelEndpoint: "http://vllm.ai.svc.cluster.local:8000",
          nestedVirtAvailable: false,
          fallbackIsolation: "kata",
        }),
      })
    );
    expect(f57Ok.status).toBe(201);
    const f57Body = (await f57Ok.json()) as {
      record: { payloadJson: Record<string, unknown> };
    };
    expect(f57Body.record.payloadJson.effectiveRuntimeClass).toBe("kata");
    expect(f57Body.record.payloadJson.airGapPassRatePct).toBe(100);

    // R11-F58: AST conflict resolver (>=85% auto-resolved + mandatory test rerun)
    const f58 = createBatch12RouteHandlers("R11-F58", deps);
    const f58Res = await f58.POST(
      new Request("https://app.test/api/v2/r11/ast-merge", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          repoSlug: "acme/core",
          filePath: "src/router.ts",
          language: "typescript",
          conflicts: [
            { symbolName: "importA", kind: "import", oursHash: "11111111", theirsHash: "22222222" },
            { symbolName: "fnAlpha", kind: "disjoint_function", oursHash: "33333333", theirsHash: "44444444" },
            { symbolName: "TypeB", kind: "type_alias", oursHash: "55555555", theirsHash: "66666666" },
          ],
          testsReRunPassed: true,
        }),
      })
    );
    expect(f58Res.status).toBe(201);
    const f58Body = (await f58Res.json()) as {
      record: { payloadJson: Record<string, unknown> };
    };
    expect(f58Body.record.payloadJson.autoResolvedPct).toBe(100);
    expect(f58Body.record.payloadJson.mandatoryTestRerun).toBe(true);

    // R11-F59: Stacked PR queue rejects unsigned commits, accepts <250 LOC signed stack
    const f59 = createBatch12RouteHandlers("R11-F59", deps);
    const f59Unsigned = await f59.POST(
      new Request("https://app.test/api/v2/r11/stacked-pr", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          repoSlug: "acme/core",
          signedCommitsRequired: true,
          commits: [
            { commitId: "c001", parentCommitId: null, title: "Add schema", locChanged: 80, signatureType: "unsigned" },
          ],
        }),
      })
    );
    expect(f59Unsigned.status).toBe(400);

    const f59Ok = await f59.POST(
      new Request("https://app.test/api/v2/r11/stacked-pr", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          repoSlug: "acme/core",
          signedCommitsRequired: true,
          commits: [
            { commitId: "c002", parentCommitId: "c001", title: "Wire API", locChanged: 140, signatureType: "ssh" },
            { commitId: "c001", parentCommitId: null, title: "Add schema", locChanged: 95, signatureType: "gpg" },
          ],
        }),
      })
    );
    expect(f59Ok.status).toBe(201);
    const f59Body = (await f59Ok.json()) as {
      record: { payloadJson: Record<string, unknown> };
    };
    expect(f59Body.record.payloadJson.stackOrder).toEqual(["c001", "c002"]);
    expect(f59Body.record.payloadJson.slaCompliant).toBe(true);

    // R11-F60: Cross-repo refactorer encrypts contract manifest with AES-256-GCM + PATCH 409 + DELETE
    const f60 = createBatch12RouteHandlers("R11-F60", deps);
    const f60Res = await f60.POST(
      new Request("https://app.test/api/v2/r11/cross-repo-refactor", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({
          refactorPlanName: "extract-billing-svc",
          contractVersion: "v2.0.0",
          featureFlagKey: "ff_billing_v2_cutover",
          breakingChange: true,
          repositories: [
            { repoSlug: "acme/monolith", r22Authorized: true, prTitle: "Add billing adapter", waveOrder: 1 },
            { repoSlug: "acme/billing-svc", r22Authorized: true, prTitle: "Expose billing gRPC", waveOrder: 2 },
          ],
          migrationContractPayload: "service BillingV2 { rpc Charge(Req) returns (Res); }",
        }),
      })
    );
    expect(f60Res.status).toBe(201);
    const f60Body = (await f60Res.json()) as {
      record: {
        id: string;
        version: number;
        payloadJson: {
          encryptedContractManifest: string;
          syncedMultiPrPct: number;
        };
      };
    };
    expect(f60Body.record.payloadJson.syncedMultiPrPct).toBe(100);
    const decrypted = decryptAes256Gcm(
      f60Body.record.payloadJson.encryptedContractManifest,
      TEST_SIGNING_SECRET
    );
    expect(decrypted).toContain("service BillingV2");

    // Optimistic lock 409 then 200 then DELETE 200
    const conflict = await f60.PATCH(
      new Request("https://app.test/api/v2/r11/cross-repo-refactor", {
        method: "PATCH",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ id: f60Body.record.id, expectedVersion: 99, status: "paused" }),
      })
    );
    expect(conflict.status).toBe(409);

    const patched = await f60.PATCH(
      new Request("https://app.test/api/v2/r11/cross-repo-refactor", {
        method: "PATCH",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ id: f60Body.record.id, expectedVersion: 1, status: "completed" }),
      })
    );
    expect(patched.status).toBe(200);

    const deleted = await f60.DELETE(
      new Request(`https://app.test/api/v2/r11/cross-repo-refactor?id=${f60Body.record.id}`, {
        method: "DELETE",
        headers: { cookie },
      })
    );
    expect(deleted.status).toBe(200);
  });

  it("enforces per-tenant rate limiting (429) and circuit breaker (503) across GET/POST/PATCH/DELETE", async () => {
    const cookie = makeCookieHeader("user-admin");

    const rlHandlers = createBatch12RouteHandlers("R11-F56", makeDeps({ maxTokens: 1 }));
    const first = await rlHandlers.GET(
      new Request("https://app.test/api/v2/r11/egress-firewall", { headers: { cookie } })
    );
    expect(first.status).toBe(200);

    const limitedPatch = await rlHandlers.PATCH(
      new Request("https://app.test/api/v2/r11/egress-firewall", {
        method: "PATCH",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ id: "x", expectedVersion: 1 }),
      })
    );
    expect(limitedPatch.status).toBe(429);

    const limitedDelete = await rlHandlers.DELETE(
      new Request("https://app.test/api/v2/r11/egress-firewall?id=x", {
        method: "DELETE",
        headers: { cookie },
      })
    );
    expect(limitedDelete.status).toBe(429);

    const cbHandlers = createBatch12RouteHandlers(
      "R11-F57",
      makeDeps({ forceDbFailure: true, failureThreshold: 1 })
    );
    const fail1 = await cbHandlers.GET(
      new Request("https://app.test/api/v2/r11/sovereign-k8s", { headers: { cookie } })
    );
    expect(fail1.status).toBe(503);
    const openDelete = await cbHandlers.DELETE(
      new Request("https://app.test/api/v2/r11/sovereign-k8s?id=x", {
        method: "DELETE",
        headers: { cookie },
      })
    );
    expect(openDelete.status).toBe(503);
    const openJson = (await openDelete.json()) as { error: { code: string } };
    expect(openJson.error.code).toBe("CIRCUIT_OPEN");
  });
});
