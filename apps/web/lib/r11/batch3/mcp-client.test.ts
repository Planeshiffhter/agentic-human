import { describe, expect, it, vi } from "vitest";
import { canonicalChecksum } from "../crypto";
import { callApprovedTool, manifest, ScopeDenied } from "./mcp-client";
const scope = {
  tenantId: "team",
  actorId: "a",
  reviewerId: "b",
  invocationId: "i",
  request: {
    schemaVersion: 1 as const,
    toolName: "document.summary" as const,
    params: {
      documentId: "e473495c-b900-44f7-ac3b-df4f3c81fa2f",
      maxWords: 100,
    },
  },
};
const service = { origin: "https://fixture.example.test", token: "fixture" };
const signal = new AbortController().signal;
type Fault =
  | "late"
  | "expired"
  | "schema"
  | "scope"
  | "permission"
  | "wrong-id"
  | "redirect"
  | "oversized"
  | "error"
  | "denied"
  | "ok";
function fixture(fault: Fault) {
  const time = Date.now();
  let clock = time;
  const seen: string[] = [];
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    expect(init?.redirect).toBe("error");
    const body = JSON.parse(String(init?.body));
    if (String(url).endsWith("/check")) {
      if (fault === "denied") return new Response(null, { status: 403 });
      if (fault === "oversized") return new Response("x".repeat(65537));
      return Response.json({
        token: "grant",
        allowed: true,
        scopeHash: fault === "scope" ? "forged" : canonicalChecksum(body),
        expiresAt: fault === "expired" ? time - 1 : time + 15000,
      });
    }
    seen.push(body.method);
    const reply = (result: unknown) =>
      Response.json(
        {
          jsonrpc: "2.0",
          id: fault === "wrong-id" ? "wrong" : body.id,
          result,
        },
        { headers: { "mcp-session-id": "local" } },
      );
    if (body.method === "initialize")
      return reply({
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
      });
    expect(new Headers(init?.headers).get("mcp-session-id")).toBe("local");
    if (body.method === "notifications/initialized")
      return new Response(null, { status: 202 });
    if (body.method === "tools/list")
      return reply({
        tools: [
          {
            name: manifest.name,
            inputSchema: fault === "schema" ? {} : manifest.inputSchema,
            _meta: {
              version: 1,
              permissions:
                fault === "permission"
                  ? ["document.write"]
                  : manifest.permissions,
            },
          },
        ],
      });
    if (fault === "late") clock += 20000;
    if (fault === "redirect") return new Response(null, { status: 307 });
    expect(new Headers(init?.headers).get("x-r22-capability")).toBe("grant");
    expect(body.params.arguments).toEqual(scope.request.params);
    return reply({
      content: [{ type: "text", text: "Preview" }],
      isError: fault === "error",
    });
  });
  const run = async () => {
    const spy = vi.spyOn(Date, "now").mockImplementation(() => clock);
    try {
      return await callApprovedTool(scope, "test".repeat(10), signal, {
        policy: service,
        server: service,
        fetcher,
      });
    } finally {
      spy.mockRestore();
    }
  };
  return { run, seen, fetcher };
}
describe("typed tool approval", () => {
  it("validates the remote schema and carries only the short-lived scoped grant into the call", async () => {
    const { run, seen, fetcher } = fixture("ok");
    expect(await run()).toBe("Preview");
    expect(seen).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/list",
      "tools/call",
    ]);
    const requests = fetcher.mock.calls;
    for (const [, init] of requests.slice(0, -1))
      expect(new Headers(init?.headers).has("x-r22-capability")).toBe(false);
    expect(
      new Headers(requests.at(-1)?.[1]?.headers).get("idempotency-key"),
    ).toHaveLength(64);
  });
  it.each(["expired", "scope", "schema", "permission", "denied"] as const)(
    "rejects %s before execution",
    async (fault) => {
      const { run, seen } = fixture(fault);
      await expect(run()).rejects.toBeInstanceOf(ScopeDenied);
      expect(seen).not.toContain("tools/call");
    },
  );
  it.each(["late", "wrong-id", "error", "oversized", "redirect"] as const)(
    "discards %s results",
    async (fault) => {
      await expect(fixture(fault).run()).rejects.toThrow();
    },
  );
});
