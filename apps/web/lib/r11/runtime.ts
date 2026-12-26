import { recordFailure } from "./admission";
import { requestScope, type RequestScope } from "./db";

type Handler = (request: Request) => Promise<Response>;
interface Handlers { GET: Handler; POST: Handler; PATCH: Handler; DELETE: Handler }

function reject(status: number, code: string) {
  return Response.json({ error: { code } }, {
    status, headers: { "cache-control": "no-store" },
  });
}

async function run(scope: RequestScope, handler: Handler, request: Request) {
  let discard = false;
  try {
    const response = await handler(request);
    if (response.ok && (!scope.client || !scope.admissionKey)) {
      throw new Error("R11 success requires admission and a workspace transaction");
    }
    if (scope.client) {
      const result = await scope.client.query(response.ok ? "COMMIT" : "ROLLBACK");
      if (response.ok && result.command !== "COMMIT") throw new Error("Transaction rolled back");
    }
    if (response.status < 500 || response.headers.has("retry-after")) return response;
  } catch {
    discard = true;
  } finally {
    // Destroy a failed connection, including any unfinished transaction.
    scope.client?.release(discard);
  }
  if (scope.admissionKey) {
    try {
      await recordFailure(scope.admissionKey);
    } catch {
      console.error("R11 circuit state unavailable");
    }
  }
  return reject(503, "SERVICE_UNAVAILABLE");
}

export function withR11Runtime<T extends Handlers>(feature: string, handlers: T): Omit<T, keyof Handlers> & Handlers {
  const wrap = (handler: Handler) => async (request: Request) => {
    const { headers, method } = request;
    const key = headers.get("idempotency-key")?.trim();
    if (key && key.length > 256) return reject(400, "INVALID_IDEMPOTENCY_KEY");
    const cookie = headers.get("cookie") ?? "";
    const explicitKey = headers.get("x-api-key")?.trim() || /^Bearer\s+\S+/i.test(headers.get("authorization")?.trim() ?? "");
    if (!explicitKey && !/(?:^|;\s*)multica_(?:session|auth)=/.test(cookie)) {
      return reject(401, "UNAUTHENTICATED");
    }
    if (method !== "GET" && !explicitKey) {
      const origin = headers.get("origin");
      if (!headers.get("x-workspace-id") || (origin && origin !== new URL(request.url).origin)) {
        return reject(403, "INVALID_ORIGIN");
      }
    }
    const scope: RequestScope = { feature, idempotencyKey: method === "POST" ? key : undefined };
    return requestScope.run(scope, () => run(scope, handler, request));
  };
  return {
    ...handlers, GET: wrap(handlers.GET), POST: wrap(handlers.POST),
    PATCH: wrap(handlers.PATCH), DELETE: wrap(handlers.DELETE),
  };
}
