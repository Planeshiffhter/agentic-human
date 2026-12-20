import { createRequire } from "node:module";

export interface PgQueryResult<T extends Record<string, unknown> = Record<string, unknown>> {
  readonly rows: readonly T[];
  readonly rowCount: number;
}

export interface PgExecutor {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[]
  ): Promise<PgQueryResult<T>>;
}

interface PgPoolLike {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

let cachedPool: PgExecutor | null = null;

export function getValidatedDatabaseUrl(
  envSource: Readonly<Record<string, string | undefined>> = process.env
): string {
  const url = envSource.DATABASE_URL;
  if (!url || (!url.startsWith("postgres://") && !url.startsWith("postgresql://"))) {
    throw new Error(
      "DATABASE_URL must be configured with a valid postgres:// or postgresql:// connection string"
    );
  }
  return url;
}

export async function getR11PgExecutor(
  envSource: Readonly<Record<string, string | undefined>> = process.env
): Promise<PgExecutor> {
  if (cachedPool) {
    return cachedPool;
  }
  const connectionString = getValidatedDatabaseUrl(envSource);
  const req = createRequire(import.meta.url);
  const pgModuleName = "pg";
  const pgModule = req(pgModuleName) as {
    Pool: new (config: { connectionString: string; max: number }) => PgPoolLike;
  };
  const pool = new pgModule.Pool({ connectionString, max: 10 });
  cachedPool = {
    async query<T extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[]
    ): Promise<PgQueryResult<T>> {
      const res = await pool.query<T>(sql, params);
      return {
        rows: res.rows,
        rowCount: res.rowCount ?? res.rows.length,
      };
    },
  };
  return cachedPool;
}

export function resetR11PgExecutorForTests(): void {
  cachedPool = null;
}
