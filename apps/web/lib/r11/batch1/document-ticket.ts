import { z } from "zod";
import { resolveRemoteApiUrl } from "../../../config/runtime-urls";
import { parseCookieHeader } from "../auth-guard";

// A workspace credential is not proof of document access. Ask the Go
// handler to check the same browser identity on every read and write.
export async function documentTicket(request: Request, tenantId: string, roomId: string) {
  const cookies = request.headers.get("cookie");
  const user = parseCookieHeader(cookies, "multica_auth");
  // Even a snapshot GET requests a new ticket via POST. The browser must
  // present a CSRF proof. Only the Go API can verify its session binding.
  const csrf = request.headers.get("x-csrf-token");
  if (
    !user || !csrf ||
    request.headers.has("x-api-key") ||
    request.headers.has("authorization") ||
    parseCookieHeader(cookies, "multica_session")
  )
    return 403;
  const api = resolveRemoteApiUrl(process.env);
  if (!api) return 503;
  const response = await fetch(api + "/api/docs/" + z.uuid().parse(roomId) + "/collab-ticket", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    headers: { cookie: "multica_auth=" + user, "x-workspace-id": tenantId, "x-csrf-token": csrf },
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(1800)]),
  });
  if (!response.ok) return [401, 403, 404].includes(response.status) ? 403 : 503;
  const result = z
    .object({ enabled: z.literal(true), document: z.literal("doc:" + roomId), token: z.string().min(1),
      aclRevision: z.union([z.string().min(1).max(128), z.int().nonnegative()]).optional() })
    .safeParse(await response.json());
  if (!result.success) return 503;
  return result.data;
}
