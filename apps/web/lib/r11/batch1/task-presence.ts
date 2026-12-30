import { z } from "zod";
import { resolveRemoteApiUrl } from "../../../config/runtime-urls";
import type { AuthLookupPort } from "../auth-guard";
import { sha256Hex } from "../crypto";

const taskResponse = z.object({
  enabled: z.literal(true),
  document: z.string(),
  token: z.string().min(1),
  taskActor: z.strictObject({
    agentId: z.uuid(),
    workspaceId: z.uuid(),
    userId: z.uuid(),
  }),
});

// Only use the task identity returned by the trusted Go ticket endpoint.
// This adapter is scoped to this request, room and credential. No other
// feature accepts task authentication through the workspace token lookup.
export async function taskPresence(req: Request, lookup: AuthLookupPort) {
  const auth = req.headers.get("authorization");
  if (!auth?.toLowerCase().startsWith("bearer mat_")) return null;
  const tenant = req.headers.get("x-workspace-id");
  const roomId = new URL(req.url).searchParams.get("roomId");
  if (
    !tenant ||
    !z.uuid().safeParse(tenant).success ||
    req.headers.has("cookie") ||
    req.headers.has("x-api-key") ||
    !roomId?.startsWith("doc-") ||
    !z.uuid().safeParse(roomId.slice(4)).success ||
    !/^Bearer mat_[a-zA-Z0-9_-]{1,512}$/i.test(auth)
  )
    return 403;
  const api = resolveRemoteApiUrl(process.env);
  if (!api) return 503;
  const doc = roomId.slice(4);
  const response = await fetch(api + "/api/docs/" + doc + "/collab-ticket", {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    headers: { authorization: auth, "x-workspace-id": tenant },
    signal: AbortSignal.any([req.signal, AbortSignal.timeout(1500)]),
  });
  if (!response.ok)
    return response.status === 401 ? 401 : response.status >= 500 ? 503 : 403;
  const result = taskResponse.safeParse(await response.json());
  if (
    !result.success ||
    result.data.document !== "doc:" + doc ||
    result.data.taskActor.workspaceId !== tenant
  )
    return 403;
  const { agentId, userId } = result.data.taskActor;
  const verifiedHash = sha256Hex(auth.slice(7));
  const port: AuthLookupPort = {
    ...lookup,
    async findApiKeyByLookupHash(hash, workspace) {
      if (hash !== verifiedHash || workspace !== tenant) return null;
      const member = await lookup.findWorkspaceMembership(tenant, userId);
      if (!member?.active) return null;
      return {
        actorId: userId,
        tenantId: tenant,
        roles: member.roles,
        revoked: false,
      };
    },
  };
  return { port, agentId, roomId };
}
