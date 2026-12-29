import { randomUUID } from "node:crypto";
import { z } from "zod";
import { canonicalChecksum, hmacSha256Hex } from "../crypto";
import { F12CreateSchema } from "./domain";

// This gateway is a thin client of the approved R38 MCP server. A remote
// manifest cannot enlarge the application allowlist or grant permissions.
export const manifest = {
  name: "document.summary",
  version: 1,
  permissions: ["document.read", "document.summarize"],
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["documentId", "maxWords"],
    properties: {
      documentId: { type: "string", format: "uuid" },
      maxWords: { type: "integer", minimum: 10, maximum: 300 },
    },
  },
};
export class ScopeDenied extends Error {}
type Service = { origin: string; token: string };
type Config = { policy: Service; server: Service; fetcher: typeof fetch };
export function gatewaySettings(): Config {
  return {
    policy: {
      origin: process.env.R11_MCP_POLICY_ORIGIN ?? "",
      token: process.env.R11_MCP_POLICY_TOKEN ?? "",
    },
    server: {
      origin: process.env.R11_MCP_ORIGIN ?? "",
      token: process.env.R11_MCP_TOKEN ?? "",
    },
    fetcher: globalThis.fetch,
  };
}
function endpoint(service: Service) {
  const url = new URL(service.origin);
  if (
    url.origin !== service.origin ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && url.hostname === "127.0.0.1")
    ) ||
    !/^[!-~]{1,4096}$/.test(service.token)
  )
    throw Error("Gateway configuration");
  return url.origin;
}
async function parse(response: Response) {
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw Error("Missing response");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "",
    total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((total += value.length) > 65536) throw Error("Invalid response");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return JSON.parse(text + decoder.decode()) as unknown;
}
const grantSchema = z.strictObject({
  allowed: z.literal(true),
  scopeHash: z.string(),
  token: z.string().regex(/^[!-~]{1,4096}$/),
  expiresAt: z.number().int(),
});
const protocolVersion = "2025-03-26";
const rpcResponse = z.strictObject({
  jsonrpc: z.literal("2.0"),
  id: z.uuid(),
  result: z.unknown(),
});
const serverHello = z.object({
  protocolVersion: z.literal(protocolVersion),
  capabilities: z.object({ tools: z.object({}) }),
});
const toolResult = z.object({
  content: z.tuple([
    z.object({ type: z.literal("text"), text: z.string().min(1).max(8000) }),
  ]),
  isError: z.literal(false).optional(),
});
const toolSet = z.object({
  tools: z
    .array(
      z.object({
        name: z.string(),
        inputSchema: z.unknown(),
        _meta: z.unknown(),
      }),
    )
    .max(64),
});
type Scope = {
  tenantId: string;
  actorId: string;
  invocationId: string;
  reviewerId: string;
  request: z.infer<typeof F12CreateSchema>;
};
export async function callApprovedTool(
  scope: Scope,
  secret: string,
  signal: AbortSignal,
  config = gatewaySettings(),
) {
  const request = F12CreateSchema.parse(scope.request);
  const { policy, server, fetcher } = config;
  const url = endpoint(server) + "/mcp";
  const binding = {
    tenantId: scope.tenantId,
    actorId: scope.actorId,
    reviewerId: scope.reviewerId,
    invocationId: scope.invocationId,
    toolName: request.toolName,
    schemaVersion: 1,
    documentId: request.params.documentId,
    manifestHash: canonicalChecksum(manifest),
    inputHash: canonicalChecksum(request),
    permissions: manifest.permissions,
  };
  const scopeHash = canonicalChecksum(binding);
  const key = hmacSha256Hex(scopeHash, secret);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(4800)]);
  async function post(
    url: string,
    service: Service,
    body: unknown,
    more: Record<string, string> = {},
  ) {
    deadline.throwIfAborted();
    const res = await fetcher(url, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: "Bearer " + service.token,
        "x-workspace-id": scope.tenantId,
        ...more,
      },
      signal: AbortSignal.any([deadline, AbortSignal.timeout(1500)]),
      body: JSON.stringify(body),
    });
    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel();
      throw new ScopeDenied();
    }
    return res;
  }
  const result = await parse(
    await post(endpoint(policy) + "/v1/capabilities/check", policy, binding),
  );
  const grant = grantSchema.safeParse(result);
  if (
    !grant.success ||
    grant.data.scopeHash !== scopeHash ||
    grant.data.expiresAt > Date.now() + 60000
  )
    throw new ScopeDenied();
  const { token, expiresAt } = grant.data;
  const valid = () => {
    deadline.throwIfAborted();
    if (Date.now() >= expiresAt) throw new ScopeDenied();
  };
  const headers: Record<string, string> = {
    "mcp-protocol-version": protocolVersion,
  };
  async function rpc(method: string, params: unknown) {
    valid();
    const id = randomUUID();
    const response = await post(
      url,
      server,
      { jsonrpc: "2.0", method, id, params },
      method === "tools/call"
        ? { ...headers, "idempotency-key": key, "x-r22-capability": token }
        : headers,
    );
    if (method === "initialize" && response.headers.has("mcp-session-id")) {
      const session = response.headers.get("mcp-session-id")!;
      if (!/^[!-~]{1,256}$/.test(session)) throw Error("Bad MCP session");
      headers["mcp-session-id"] = session;
    }
    const result = rpcResponse.parse(await parse(response));
    if (result.id !== id) throw Error("Unexpected response identity");
    valid();
    return result.result;
  }
  const hello = await rpc("initialize", {
    protocolVersion,
    capabilities: {},
    clientInfo: { name: "agentic-human", version: "1.0.0" },
  });
  serverHello.parse(hello);
  const notify = await post(
    url,
    server,
    { jsonrpc: "2.0", method: "notifications/initialized" },
    headers,
  );
  await notify.body?.cancel();
  if (notify.status !== 202) throw Error("Initialization rejected");
  const list = toolSet.parse(await rpc("tools/list", {}));
  const matches = list.tools.filter((t) => t.name === request.toolName);
  const candidate = matches[0];
  if (
    matches.length !== 1 ||
    !candidate ||
    canonicalChecksum(candidate.inputSchema) !==
      canonicalChecksum(manifest.inputSchema) ||
    canonicalChecksum(candidate._meta) !==
      canonicalChecksum({
        version: manifest.version,
        permissions: manifest.permissions,
      })
  )
    throw new ScopeDenied();
  const completed = toolResult.parse(
    await rpc("tools/call", {
      name: request.toolName,
      arguments: request.params,
    }),
  );
  valid();
  return completed.content[0].text;
}
