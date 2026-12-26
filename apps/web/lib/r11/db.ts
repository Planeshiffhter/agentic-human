import { AsyncLocalStorage } from "node:async_hooks";
import { Pool, type PoolClient } from "pg";

export interface PgQueryResult<T extends Record<string, unknown> = Record<string, unknown>> {
  readonly rows: readonly T[];
  readonly rowCount: number;
}

export interface PgExecutor {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string, params?: readonly unknown[]
  ): Promise<PgQueryResult<T>>;
}

export function getValidatedDatabaseUrl(env: Readonly<Record<string, string | undefined>> = process.env) {
  const url = env.DATABASE_URL;
  if (!url || !/^postgres(?:ql)?:\/\//.test(url) || !new URL(url).hostname) {
    throw new Error("DATABASE_URL must be a PostgreSQL URL");
  }
  return url;
}

let pool: Pool | undefined;
function getPool(env?: Readonly<Record<string, string | undefined>>) {
  if (!pool) {
    pool = new Pool({
      connectionString: getValidatedDatabaseUrl(env),
      max: 10,
      connectionTimeoutMillis: 3000,
      statement_timeout: 5000,
      idle_in_transaction_session_timeout: 10000,
      allowExitOnIdle: true,
    });
    pool.on("error", () => console.error("R11 idle PostgreSQL connection error"));
  }
  return pool;
}

export interface RequestScope {
  feature: string;
  client?: PoolClient;
  admissionKey?: string;
  idempotencyKey?: string;
}

export const requestScope = new AsyncLocalStorage<RequestScope>();

export async function getR11PgExecutor(
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<PgExecutor> {
  const db = getPool(env);
  return {
    async query<T extends Record<string, unknown>>(sql: string, params?: readonly unknown[]) {
      const connection = requestScope.getStore()?.client ?? db;
      const result = await connection.query<T>(sql, params ? [...params] : []);
      return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
    },
  };
}

// Lock the selected membership before exposing any tenant rows. Transaction-local
// state prevents one workspace from surviving a pooled connection checkout.
export async function bindWorkspace(
  scope: RequestScope, workspace: string, actor: string, roles: readonly string[],
) {
  const client = await getPool().connect();
  scope.client = client;
  await client.query("BEGIN");
  const member = await client.query(
    `SELECT w.id FROM workspace w JOIN member m ON m.workspace_id = w.id
       WHERE w.id = $1 AND m.user_id = $2 AND m.role = ANY($3::text[])
       FOR KEY SHARE OF w FOR SHARE OF m`,
    [workspace, actor, roles],
  );
  if (!member.rowCount) return false;
  await client.query("SELECT set_config('r11.workspace_id', $1, true)", [workspace]);
  if (scope.idempotencyKey) {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      JSON.stringify([workspace, scope.feature, scope.idempotencyKey]),
    ]);
  }
  return true;
}
