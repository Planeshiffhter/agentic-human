import { z } from "zod";
import { resolveRemoteApiUrl } from "../../config/runtime-urls";
import { admitRequest } from "./admission";
import { bindWorkspace, requestScope } from "./db";
import {
  constantTimeEqualHex,
  getValidatedSigningSecret,
  hmacSha256Hex,
  sha256Hex,
} from "./crypto";
import type { PgExecutor } from "./db";

export type R11Role = "viewer" | "member" | "operator" | "admin" | "owner";

const ROLE_WEIGHT: Readonly<Record<R11Role, number>> = {
  viewer: 10,
  member: 20,
  operator: 30,
  admin: 40,
  owner: 50,
};

export interface AuthenticatedPrincipal {
  readonly tenantId: string;
  readonly actorId: string;
  readonly roles: readonly R11Role[];
  readonly authMethod: "api_key" | "session_cookie";
}

export interface AuthLookupPort {
  findApiKeyByLookupHash(
    lookupHash: string,
    preferredTenantId?: string
  ): Promise<{
    tenantId: string;
    actorId: string;
    roles: readonly R11Role[];
    revoked: boolean;
  } | null>;
  findWorkspaceMembership(
    tenantId: string,
    actorId: string
  ): Promise<{
    roles: readonly R11Role[];
    active: boolean;
  } | null>;
}

export interface AuthGuardOptions {
  readonly requiredRole: R11Role;
  readonly targetTenantId?: string;
  readonly lookup: AuthLookupPort;
  readonly signingSecret?: string;
}

export type AuthGuardResult =
  | { readonly ok: true; readonly principal: AuthenticatedPrincipal }
  | {
      readonly ok: false;
      readonly status: 401 | 403 | 429 | 503;
      readonly code:
        | "UNAUTHENTICATED"
        | "TENANT_MISMATCH"
        | "TENANT_HEADER_MISMATCH"
        | "FORBIDDEN_ROLE"
        | "RATE_LIMITED"
        | "CIRCUIT_OPEN";
      readonly message: string;
      readonly response: Response;
    };

export function createNoStoreJsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Readonly<Record<string, string>>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

function authFailure(
  status: 401 | 403,
  code:
    | "UNAUTHENTICATED"
    | "TENANT_MISMATCH"
    | "TENANT_HEADER_MISMATCH"
    | "FORBIDDEN_ROLE",
  message: string
): AuthGuardResult {
  return {
    ok: false,
    status,
    code,
    message,
    response: createNoStoreJsonResponse(
      { error: { code, message } },
      status
    ),
  };
}

/**
 * Real PostgreSQL auth lookup wired directly to Multica's production schema:
 * - `personal_access_token` (011_personal_access_tokens.up.sql) joined with `member` (001_init.up.sql)
 * - `member` (workspace_id, user_id, role) for signed session cookies
 */
export function createPgAuthLookup(db: PgExecutor): AuthLookupPort {
  return {
    async findApiKeyByLookupHash(lookupHash: string, preferredTenantId?: string) {
      const result = await db.query<{
        workspace_id: string;
        user_id: string;
        role: string;
        revoked: boolean;
        expires_at: string | Date | null;
      }>(
        `SELECT m.workspace_id,
                pat.user_id,
                m.role,
                pat.revoked,
                pat.expires_at
           FROM personal_access_token pat
           INNER JOIN member m ON m.user_id = pat.user_id
          WHERE pat.token_hash = $1
            AND ($2::uuid IS NULL OR m.workspace_id = $2::uuid)
          LIMIT 2`,
        [lookupHash, preferredTenantId ?? null]
      );
      const row = result.rows[0];
      if (!row || result.rows.length !== 1) return null;
      const isExpired =
        row.expires_at !== null &&
        row.expires_at !== undefined &&
        new Date(row.expires_at).getTime() <= Date.now();
      return {
        tenantId: row.workspace_id,
        actorId: row.user_id,
        roles: normalizeRoles([row.role]),
        revoked: Boolean(row.revoked) || isExpired,
      };
    },
    async findWorkspaceMembership(tenantId: string, actorId: string) {
      const result = await db.query<{
        role: string;
      }>(
        `SELECT role
           FROM member
          WHERE workspace_id = $1 AND user_id = $2
          LIMIT 1`,
        [tenantId, actorId]
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        roles: normalizeRoles([row.role]),
        active: true,
      };
    },
  };
}

function normalizeRoles(raw: readonly string[] | string): R11Role[] {
  const list = Array.isArray(raw) ? raw : [raw];
  const valid: R11Role[] = [];
  for (const item of list) {
    if (
      item === "viewer" ||
      item === "member" ||
      item === "operator" ||
      item === "admin" ||
      item === "owner"
    ) {
      valid.push(item);
    }
  }
  return valid;
}

export function signSessionCookieValue(
  payload: { tenantId: string; actorId: string; exp: number },
  secret: string
): string {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = hmacSha256Hex(encoded, secret);
  return `${encoded}.${sig}`;
}

export function parseCookieHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const segments = cookieHeader.split(";");
  for (const segment of segments) {
    const trimmed = segment.trim();
    if (trimmed.startsWith(`${name}=`)) {
      return trimmed.slice(name.length + 1);
    }
  }
  return null;
}

function extractApiKeyCredential(headers: Headers): string | null {
  const apiKey = headers.get("x-api-key")?.trim();
  if (apiKey) return apiKey;
  const authz = headers.get("authorization")?.trim();
  if (authz && authz.toLowerCase().startsWith("bearer ")) {
    const token = authz.slice(7).trim();
    return token.length > 0 ? token : null;
  }
  return null;
}

function hasRequiredRole(roles: readonly R11Role[], required: R11Role): boolean {
  if (roles.length === 0) return false;
  const needed = ROLE_WEIGHT[required];
  return roles.some((role) => ROLE_WEIGHT[role] >= needed);
}

// Associate backend errors only with authenticated requests.
const authenticatedWorkspace = new WeakMap<Request, string>();
export function workspaceForFailure(request: Request) {
  return authenticatedWorkspace.get(request);
}

export async function enforceR11AuthGuard(
  request: Request,
  options: AuthGuardOptions
): Promise<AuthGuardResult> {
  const apiKey = extractApiKeyCredential(request.headers);
  const sessionCookie = parseCookieHeader(
    request.headers.get("cookie"),
    "multica_session"
  );
  const declaredTenantHeader = request.headers.get("x-workspace-scope")?.trim();
  const workspace = request.headers.get("x-workspace-id")?.trim();
  const preferredTenantId = options.targetTenantId ?? workspace ?? declaredTenantHeader;
  const scope = requestScope.getStore();
  if (scope && preferredTenantId !== undefined && !z.uuid().safeParse(preferredTenantId).success) {
    return authFailure(403, "TENANT_MISMATCH", "Invalid workspace");
  }

  let principal: AuthenticatedPrincipal | null = null;

  if (apiKey) {
    const lookupHash = sha256Hex(apiKey);
    const record = await options.lookup.findApiKeyByLookupHash(lookupHash, preferredTenantId);
    if (!record || record.revoked) {
      return authFailure(401, "UNAUTHENTICATED", "Invalid or revoked API credential");
    }
    principal = {
      tenantId: record.tenantId,
      actorId: record.actorId,
      roles: record.roles,
      authMethod: "api_key",
    };
  } else if (sessionCookie) {
    const parts = sessionCookie.split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return authFailure(401, "UNAUTHENTICATED", "Malformed session cookie");
    }
    const secret = options.signingSecret ?? getValidatedSigningSecret();
    const expectedSig = hmacSha256Hex(parts[0], secret);
    if (!constantTimeEqualHex(parts[1], expectedSig)) {
      return authFailure(401, "UNAUTHENTICATED", "Invalid session signature");
    }
    let decoded: { tenantId?: unknown; actorId?: unknown; exp?: unknown };
    try {
      decoded = JSON.parse(
        Buffer.from(parts[0], "base64url").toString("utf8")
      ) as { tenantId?: unknown; actorId?: unknown; exp?: unknown };
    } catch {
      return authFailure(401, "UNAUTHENTICATED", "Corrupt session payload");
    }
    if (
      !decoded || typeof decoded.tenantId !== "string" ||
      typeof decoded.actorId !== "string" ||
      typeof decoded.exp !== "number" ||
      !Number.isFinite(decoded.exp) || decoded.exp <= Date.now()
    ) {
      return authFailure(401, "UNAUTHENTICATED", "Expired or invalid session");
    }
    const membership = await options.lookup.findWorkspaceMembership(
      decoded.tenantId,
      decoded.actorId
    );
    if (!membership || !membership.active) {
      return authFailure(401, "UNAUTHENTICATED", "Inactive or missing workspace membership");
    }
    principal = {
      tenantId: decoded.tenantId,
      actorId: decoded.actorId,
      roles: membership.roles,
      authMethod: "session_cookie",
    };
  } else {
    const session = parseCookieHeader(request.headers.get("cookie"), "multica_auth");
    if (session && workspace) {
      const base = resolveRemoteApiUrl(process.env);
      if (!base) throw new Error("Multica API origin is not configured");
      const response = await fetch(base + "/api/me", {
        headers: { cookie: "multica_auth=" + session },
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(3000),
      });
      if (response.status === 401 || response.status === 403) {
        return authFailure(401, "UNAUTHENTICATED", "Session rejected");
      }
      if (!response.ok) throw new Error("Multica session verification unavailable");
      const { id } = z.object({ id: z.uuid() }).parse(await response.json());
      const membership = await options.lookup.findWorkspaceMembership(workspace, id);
      if (!membership?.active) return authFailure(403, "TENANT_MISMATCH", "Membership required");
      principal = { actorId: id, tenantId: workspace, roles: membership.roles, authMethod: "session_cookie" };
    }
  }

  if (!principal) {
    return authFailure(
      401,
      "UNAUTHENTICATED",
      "Authentication required via API key or signed session cookie"
    );
  }

  if ((workspace && workspace !== principal.tenantId) ||
      (declaredTenantHeader && declaredTenantHeader !== principal.tenantId)) {
    return authFailure(
      403,
      "TENANT_HEADER_MISMATCH",
      "Workspace scope header does not match authenticated tenant"
    );
  }

  if (options.targetTenantId && options.targetTenantId !== principal.tenantId) {
    return authFailure(
      403,
      "TENANT_MISMATCH",
      "Cross-tenant access denied"
    );
  }

  if (!hasRequiredRole(principal.roles, options.requiredRole)) {
    return authFailure(
      403,
      "FORBIDDEN_ROLE",
      `Role ${options.requiredRole} or higher is required`
    );
  }

  if (scope) {
    // One editor's activity must not consume every other editor's heartbeats.
    const featureKey = scope.feature === "f03" ? "f03:" + sha256Hex(principal.actorId) : scope.feature;
    const key = "r11:{" + principal.tenantId + ":" + featureKey + "}";
    const status = await admitRequest(key);
    if (status !== 200) {
      const code = status === 429 ? "RATE_LIMITED" : "CIRCUIT_OPEN";
      return { ok: false, status, code, message: code,
        response: createNoStoreJsonResponse({ error: { code } }, status, { "retry-after": status === 429 ? "1" : "30" }) };
    }
    scope.admissionKey = key;
    if (!await bindWorkspace(scope, principal.tenantId, principal.actorId, principal.roles)) {
      return authFailure(403, "TENANT_MISMATCH", "Workspace membership changed");
    }
  }
  authenticatedWorkspace.set(request, principal.tenantId);
  return { ok: true, principal };
}
