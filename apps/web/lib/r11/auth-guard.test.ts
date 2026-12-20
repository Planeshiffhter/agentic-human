import { describe, expect, it, vi } from "vitest";
import {
  createPgAuthLookup,
  enforceR11AuthGuard,
  signSessionCookieValue,
  type AuthLookupPort,
  type R11Role,
} from "./auth-guard";
import {
  canonicalChecksum,
  decryptAes256Gcm,
  encryptAes256Gcm,
  sha256Hex,
} from "./crypto";
import type { PgExecutor, PgQueryResult } from "./db";

const TEST_SECRET = "test-signing-secret-with-at-least-32-bytes-len";

function createMockLookup(overrides?: Partial<AuthLookupPort>): AuthLookupPort {
  return {
    findApiKeyByLookupHash: vi.fn(async (hash: string) => {
      if (hash === sha256Hex("valid-admin-key")) {
        const roles: readonly R11Role[] = ["admin"];
        return {
          tenantId: "tenant-alpha",
          actorId: "user-1",
          roles,
          revoked: false,
        };
      }
      if (hash === sha256Hex("empty-roles-key")) {
        const roles: readonly R11Role[] = [];
        return {
          tenantId: "tenant-alpha",
          actorId: "user-2",
          roles,
          revoked: false,
        };
      }
      if (hash === sha256Hex("revoked-key")) {
        const roles: readonly R11Role[] = ["owner"];
        return {
          tenantId: "tenant-alpha",
          actorId: "user-3",
          roles,
          revoked: true,
        };
      }
      return null;
    }),
    findWorkspaceMembership: vi.fn(async (tenantId: string, actorId: string) => {
      if (tenantId === "tenant-alpha" && actorId === "user-session") {
        const roles: readonly R11Role[] = ["operator"];
        return { roles, active: true };
      }
      return null;
    }),
    ...overrides,
  };
}

describe("enforceR11AuthGuard", () => {
  it("rejects unauthenticated requests with 401 and Cache-Control: no-store", async () => {
    const req = new Request("https://example.com/api/v2/r11/sync-hub", {
      headers: {
        "x-tenant-id": "tenant-alpha",
        "x-actor-id": "spoofed-admin",
        "x-actor-roles": "owner",
        "x-actor-permissions": "*",
      },
    });
    const res = await enforceR11AuthGuard(req, {
      requiredRole: "viewer",
      lookup: createMockLookup(),
      signingSecret: TEST_SECRET,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(401);
      expect(res.code).toBe("UNAUTHENTICATED");
      expect(res.response.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("authenticates valid API key via SHA-256 lookupHash", async () => {
    const lookup = createMockLookup();
    const req = new Request("https://example.com/api/v2/r11/sync-hub", {
      headers: { authorization: "Bearer valid-admin-key" },
    });
    const res = await enforceR11AuthGuard(req, {
      requiredRole: "operator",
      targetTenantId: "tenant-alpha",
      lookup,
      signingSecret: TEST_SECRET,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.principal.tenantId).toBe("tenant-alpha");
      expect(res.principal.authMethod).toBe("api_key");
    }
  });

  it("rejects revoked API keys with 401", async () => {
    const req = new Request("https://example.com/api/v2/r11/sync-hub", {
      headers: { "x-api-key": "revoked-key" },
    });
    const res = await enforceR11AuthGuard(req, {
      requiredRole: "viewer",
      lookup: createMockLookup(),
      signingSecret: TEST_SECRET,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(401);
  });

  it("rejects cross-tenant access with 403 TENANT_MISMATCH", async () => {
    const req = new Request("https://example.com/api/v2/r11/sync-hub", {
      headers: { "x-api-key": "valid-admin-key" },
    });
    const res = await enforceR11AuthGuard(req, {
      requiredRole: "viewer",
      targetTenantId: "tenant-beta",
      lookup: createMockLookup(),
      signingSecret: TEST_SECRET,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(403);
      expect(res.code).toBe("TENANT_MISMATCH");
    }
  });

  it("rejects empty roles and insufficient roles with 403 FORBIDDEN_ROLE", async () => {
    const reqEmpty = new Request("https://example.com/api/v2/r11/sync-hub", {
      headers: { "x-api-key": "empty-roles-key" },
    });
    const emptyRes = await enforceR11AuthGuard(reqEmpty, {
      requiredRole: "viewer",
      lookup: createMockLookup(),
      signingSecret: TEST_SECRET,
    });
    expect(emptyRes.ok).toBe(false);
    if (!emptyRes.ok) {
      expect(emptyRes.status).toBe(403);
      expect(emptyRes.code).toBe("FORBIDDEN_ROLE");
    }

    const reqAdmin = new Request("https://example.com/api/v2/r11/sync-hub", {
      headers: { "x-api-key": "valid-admin-key" },
    });
    const ownerRes = await enforceR11AuthGuard(reqAdmin, {
      requiredRole: "owner",
      lookup: createMockLookup(),
      signingSecret: TEST_SECRET,
    });
    expect(ownerRes.ok).toBe(false);
    if (!ownerRes.ok) {
      expect(ownerRes.status).toBe(403);
      expect(ownerRes.code).toBe("FORBIDDEN_ROLE");
    }
  });

  it("authenticates signed session cookie and rejects tampered cookie signatures", async () => {
    const cookieVal = signSessionCookieValue(
      { tenantId: "tenant-alpha", actorId: "user-session", exp: Date.now() + 60_000 },
      TEST_SECRET
    );
    const reqValid = new Request("https://example.com/api/v2/r11/sync-hub", {
      headers: { cookie: `multica_session=${cookieVal}` },
    });
    const validRes = await enforceR11AuthGuard(reqValid, {
      requiredRole: "operator",
      lookup: createMockLookup(),
      signingSecret: TEST_SECRET,
    });
    expect(validRes.ok).toBe(true);

    const reqTampered = new Request("https://example.com/api/v2/r11/sync-hub", {
      headers: { cookie: `multica_session=${cookieVal.slice(0, -2)}ff` },
    });
    const tamperedRes = await enforceR11AuthGuard(reqTampered, {
      requiredRole: "viewer",
      lookup: createMockLookup(),
      signingSecret: TEST_SECRET,
    });
    expect(tamperedRes.ok).toBe(false);
    if (!tamperedRes.ok) expect(tamperedRes.status).toBe(401);
  });

  it("queries real personal_access_token + member tables via createPgAuthLookup and rejects expired PATs", async () => {
    const calls: string[] = [];
    const db: PgExecutor = {
      async query<T extends Record<string, unknown>>(
        sql: string,
        params: readonly unknown[] = []
      ): Promise<PgQueryResult<T>> {
        calls.push(sql);
        if (sql.includes("FROM personal_access_token")) {
          if (params[0] === "expired-hash") {
            return {
              rows: [
                {
                  workspace_id: "ws-1",
                  user_id: "u-1",
                  role: "admin",
                  revoked: false,
                  expires_at: new Date(Date.now() - 60_000).toISOString(),
                },
              ] as unknown as readonly T[],
              rowCount: 1,
            };
          }
          return {
            rows: [
              {
                workspace_id: "ws-1",
                user_id: "u-1",
                role: "admin",
                revoked: false,
                expires_at: new Date(Date.now() + 60_000).toISOString(),
              },
            ] as unknown as readonly T[],
            rowCount: 1,
          };
        }
        if (sql.includes("FROM member")) {
          return {
            rows: [{ role: "owner" }] as unknown as readonly T[],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      },
    };
    const lookup = createPgAuthLookup(db);
    const keyRow = await lookup.findApiKeyByLookupHash("abc123", "ws-1");
    expect(keyRow?.tenantId).toBe("ws-1");
    expect(keyRow?.roles).toEqual(["admin"]);
    expect(keyRow?.revoked).toBe(false);

    const expiredRow = await lookup.findApiKeyByLookupHash("expired-hash", "ws-1");
    expect(expiredRow?.revoked).toBe(true);

    const memberRow = await lookup.findWorkspaceMembership("ws-1", "u-1");
    expect(memberRow).toEqual({ roles: ["owner"], active: true });
    expect(calls[0]).toContain("personal_access_token");
    expect(calls[0]).toContain("INNER JOIN member");
    expect(calls[2]).toContain("FROM member");
  });

  it("round-trips AES-256-GCM encryption and deterministic SHA-256 checksums", () => {
    const sealed = encryptAes256Gcm("sensitive-payload", TEST_SECRET);
    expect(sealed).not.toContain("sensitive-payload");
    expect(decryptAes256Gcm(sealed, TEST_SECRET)).toBe("sensitive-payload");
    expect(canonicalChecksum({ b: 1, a: 2 })).toBe(canonicalChecksum({ a: 2, b: 1 }));
  });
});
