import { describe, expect, it } from "vitest";
import { buildR11HealthResponse } from "@/app/api/v2/r11/health/route";
import { R11_PRODUCTION_CATALOG } from "./catalog";
import type { PgExecutor } from "./db";

describe("GET /api/v2/r11/health & 80-Feature Production Catalog", () => {
  it("contains all 80 unique features R11-F01..R11-F80 across Batches 1..16", () => {
    expect(R11_PRODUCTION_CATALOG).toHaveLength(80);
    const ids = new Set(R11_PRODUCTION_CATALOG.map((f) => f.featureId));
    expect(ids.size).toBe(80);
    expect(ids.has("R11-F01")).toBe(true);
    expect(ids.has("R11-F80")).toBe(true);
  });

  it("returns 200 healthy with Cache-Control: no-store when PostgreSQL responds to SELECT 1", async () => {
    const healthyDb: PgExecutor = {
      async query<T extends Record<string, unknown>>() {
        return { rows: [{ ok: 1 }] as unknown as readonly T[], rowCount: 1 };
      },
    };
    const res = await buildR11HealthResponse(healthyDb);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as {
      status: string;
      batchesCompleted: number;
      featuresTotal: number;
      database: { status: string };
    };
    expect(body.status).toBe("healthy");
    expect(body.batchesCompleted).toBe(16);
    expect(body.featuresTotal).toBe(80);
    expect(body.database.status).toBe("connected");
  });

  it("fails closed with 503 degraded when PostgreSQL probe fails", async () => {
    const failingDb: PgExecutor = {
      async query() {
        throw new Error("connection refused");
      },
    };
    const res = await buildR11HealthResponse(failingDb);
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as {
      status: string;
      database: { status: string; error?: string };
    };
    expect(body.status).toBe("degraded");
    expect(body.database.status).toBe("unavailable");
    expect(body.database.error).toContain("connection refused");
  });
});
