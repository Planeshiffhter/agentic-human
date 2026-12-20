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
      readonly status: 401 | 403;
      readonly code:
        | "UNAUTHENTICATED"
        | "TENANT_MISMATCH"
        | "TENANT_HEADER_MISMATCH"
        | "FORBIDDEN_ROLE";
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
          ORDER BY m.created_at ASC
          LIMIT 1`,
        [lookupHash, preferredTenantId ?? null]
      );
      const row = result.rows[0];
      if (!row) return null;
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

function parseCookieHeader(cookieHeader: string | null, name: string): string | null {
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
  const preferredTenantId = options.targetTenantId ?? declaredTenantHeader ?? undefined;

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
      typeof decoded.tenantId !== "string" ||
      typeof decoded.actorId !== "string" ||
      typeof decoded.exp !== "number" ||
      decoded.exp < Date.now()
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
  }

  if (!principal) {
    return authFailure(
      401,
      "UNAUTHENTICATED",
      "Authentication required via API key or signed session cookie"
    );
  }

  if (declaredTenantHeader && declaredTenantHeader !== principal.tenantId) {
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

  return { ok: true, principal };
}
