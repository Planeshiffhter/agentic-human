import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { R11_PRODUCTION_CATALOG } from "../catalog";
import * as primaryRoute from "../../../app/api/v2/r11/build-cache/route";
import * as aliasRoute from "../../../app/api/v2/agentic_human/polyglot-hermetic-build-cache-sharing-bazel-cargo-pnpm/route";

describe("R11-F48 Isolated PR Contract (Polyglot Hermetic Build-Cache Sharing (Bazel/Cargo/pnpm))", () => {
  const prevDbUrl = process.env.DATABASE_URL;
  const prevSecret = process.env.R11_SIGNING_SECRET;

  beforeAll(() => {
    process.env.DATABASE_URL =
      prevDbUrl ?? "postgresql://test:test@127.0.0.1:5432/agentic_human_contract_test";
    process.env.R11_SIGNING_SECRET =
      prevSecret ?? "r11-isolated-contract-test-secret-32-chars-min";
  });

  afterAll(() => {
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    if (prevSecret === undefined) delete process.env.R11_SIGNING_SECRET;
    else process.env.R11_SIGNING_SECRET = prevSecret;
  });

  it("is registered in R11_PRODUCTION_CATALOG with matching primary and alias routes", () => {
    const entry = R11_PRODUCTION_CATALOG.find((item) => item.featureId === "R11-F48");
    expect(entry).toBeDefined();
    expect(entry?.restPath).toBe("/api/v2/r11/build-cache");
    expect(entry?.aliasPath).toBe("/api/v2/agentic_human/polyglot-hermetic-build-cache-sharing-bazel-cargo-pnpm");
    expect(entry?.batch).toBe(10);
    expect(entry?.issueTracker).toBe(2);
  });

  it("exports valid Next.js App Router runtime, dynamic, and HTTP methods on both primary and alias routes", () => {
    for (const mod of [primaryRoute, aliasRoute]) {
      expect(mod.runtime).toBe("nodejs");
      expect(mod.dynamic).toBe("force-dynamic");
      expect(typeof mod.GET).toBe("function");
      expect(typeof mod.POST).toBe("function");
      expect(typeof mod.PATCH).toBe("function");
      expect(typeof mod.DELETE).toBe("function");
    }
  });

  it("fails closed with 401 on unauthenticated GET requests to both primary and alias endpoints", async () => {
    const primaryRes = await primaryRoute.GET(
      new Request("https://example.com/api/v2/r11/build-cache", { method: "GET" })
    );
    expect(primaryRes.status).toBe(401);

    const aliasRes = await aliasRoute.GET(
      new Request("https://example.com/api/v2/agentic_human/polyglot-hermetic-build-cache-sharing-bazel-cargo-pnpm", { method: "GET" })
    );
    expect(aliasRes.status).toBe(401);
  });
});
