// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { enforceR11AuthGuard, type AuthLookupPort } from "./auth-guard";
import { withR11Runtime } from "./runtime";
import { constantTimeEqualHex, canonicalChecksum } from "./crypto";
import { getValidatedDatabaseUrl } from "./db";

const workspace = randomUUID();
const actor = randomUUID();
const base = "https://app.example.org/api/v2/r11/task-board";
const lookup: AuthLookupPort = {
  async findApiKeyByLookupHash() { return null; },
  async findWorkspaceMembership(ws, id) {
    return ws === workspace && id === actor ? { active: true, roles: ["member"] } : null;
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("verifies only the app cookie against the configured backend and requires live membership", async () => {
  vi.stubEnv("REMOTE_API_URL", "https://api.example.org");
  const upstream = vi.fn(async () => Response.json({ id: actor }));
  vi.stubGlobal("fetch", upstream);
  const authenticate = (ws: string) => enforceR11AuthGuard(new Request(base, {
    headers: { cookie: "unrelated=private; multica_auth=example", "x-workspace-id": ws, "x-actor-roles": "owner" },
  }), { lookup, requiredRole: "member" });
  expect(await authenticate(workspace)).toMatchObject({ ok: true, principal: { tenantId: workspace, roles: ["member"] } });
  expect(upstream).toHaveBeenCalledWith("https://api.example.org/api/me", expect.objectContaining({
    headers: { cookie: "multica_auth=example" }, redirect: "error", cache: "no-store",
  }));
  expect(await authenticate(randomUUID())).toMatchObject({ ok: false, status: 403 });
  upstream.mockImplementationOnce(async () => new Response(null, { status: 401 }));
  expect(await authenticate(workspace)).toMatchObject({ ok: false, status: 401 });
});

it("rejects ambient writes, invalid origins and unbounded retry keys before dispatch", async () => {
  const handler = vi.fn(async () => new Response());
  const api = withR11Runtime("f01", { GET: handler, POST: handler, PATCH: handler, DELETE: handler });
  const post = (headers: Record<string, string>) => api.POST(new Request(base, { method: "POST", headers }));
  expect((await post({ "x-tenant-id": "pretend" })).status).toBe(401);
  expect((await post({ cookie: "multica_auth=example" })).status).toBe(403);
  expect((await post({ cookie: "multica_auth=example", origin: "https://untrusted.example", "x-workspace-id": workspace })).status).toBe(403);
  expect((await post({ "x-api-key": "test", "idempotency-key": "a".repeat(257) })).status).toBe(400);
  expect((await post({ cookie: "multica_auth=example", authorization: "Basic invalid" })).status).toBe(403);
  expect(handler).not.toHaveBeenCalled();
});

it("keeps service errors private and refuses unguarded success", async () => {
  const handler = async () => { throw new Error("internal database path"); };
  const api = withR11Runtime("f03", { GET: handler, POST: async () => Response.json({}), PATCH: handler, DELETE: handler });
  const req = new Request(base, { headers: { "x-api-key": "test" } });
  const response = await api.GET(req);
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ error: { code: "SERVICE_UNAVAILABLE" } });
  expect((await api.POST(new Request(req, { method: "POST" }))).status).toBe(503);
});

it("validates configuration, signature encoding and canonical JSON properties", () => {
  expect(() => getValidatedDatabaseUrl({ DATABASE_URL: "postgres://" })).toThrow();
  expect(constantTimeEqualHex("zz", "zz")).toBe(false);
  expect(canonicalChecksum(JSON.parse('{"__proto__":1}'))).not.toBe(canonicalChecksum({}));
});
