import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { R11_PRODUCTION_CATALOG } from "../catalog";
import * as primaryRoute from "../../../app/api/v2/r11/cross-repo-refactor/route";
import * as aliasRoute from "../../../app/api/v2/agentic_human/automated-cross-repo-monolith-to-microservice-refactorer/route";

describe("R11-F60 Isolated PR Contract (Automated Cross-Repo Monolith-to-Microservice Refactorer)", () => {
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
    const entry = R11_PRODUCTION_CATALOG.find((item) => item.featureId === "R11-F60");
    expect(entry).toBeDefined();
    expect(entry?.restPath).toBe("/api/v2/r11/cross-repo-refactor");
    expect(entry?.aliasPath).toBe("/api/v2/agentic_human/automated-cross-repo-monolith-to-microservice-refactorer");
    expect(entry?.batch).toBe(12);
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
      new Request("https://example.com/api/v2/r11/cross-repo-refactor", { method: "GET" })
    );
    expect(primaryRes.status).toBe(401);

    const aliasRes = await aliasRoute.GET(
      new Request("https://example.com/api/v2/agentic_human/automated-cross-repo-monolith-to-microservice-refactorer", { method: "GET" })
    );
    expect(aliasRes.status).toBe(401);
  });
});
