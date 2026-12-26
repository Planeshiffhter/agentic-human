import { createNoStoreJsonResponse } from "@/lib/r11/auth-guard";
import { R11_PRODUCTION_CATALOG } from "@/lib/r11/catalog";
import { getR11PgExecutor, type PgExecutor } from "@/lib/r11/db";

export async function buildR11HealthResponse(injectedDb?: PgExecutor): Promise<Response> {
  const startMs = performance.now();
  let dbStatus: "connected" | "unavailable" = "unavailable";
  let dbError: string | null = null;

  try {
    const db = injectedDb ?? (await getR11PgExecutor());
    await db.query("SELECT 1 AS ok");
    dbStatus = "connected";
  } catch {
    dbError = "Database health probe failed";
  }

  const probeLatencyMs = Math.max(0, Math.round((performance.now() - startMs) * 100) / 100);
  const healthy = dbStatus === "connected";
  const installed = new Set((process.env.R11_INSTALLED_IDS ?? "").split(","));

  return createNoStoreJsonResponse(
    {
      status: healthy ? "healthy" : "degraded",
      database: {
        status: dbStatus,
        probeLatencyMs,
        ...(dbError ? { error: dbError } : {}),
      },
      batchesRegistered: new Set(R11_PRODUCTION_CATALOG.map((item) => item.batch)).size,
      installedIds: R11_PRODUCTION_CATALOG.filter((entry) => installed.has(entry.featureId)).map((entry) => entry.featureId),
      featuresTotal: R11_PRODUCTION_CATALOG.length,
      features: R11_PRODUCTION_CATALOG,
      checkedAt: new Date().toISOString(),
    },
    healthy ? 200 : 503
  );
}
