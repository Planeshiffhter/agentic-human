import { expect, it, vi } from "vitest";
import { fuse, requestRanks } from "./search-client";

const workspace = "7fc159b3-c212-454c-8b2c-92df36e31cb3";
const a = { id: "49319c4a-b082-4d01-b764-7f228cf5b1ad", revision: "11" };
const b = { id: "c2720ee8-4209-4c23-96e1-95c2c999da83", revision: "11" };
const hidden = { id: "997a8f3b-7efc-4d85-b335-f0fb6cc151e4", revision: "9" };
const q = {
  workspace,
  projects: [workspace],
  queryText: "run",
  actor: "reader",
  signal: new AbortController().signal,
};
const config = { origin: "https://search.example.test", token: "fixture" };
it("drops deleted, older and duplicate hits before reciprocal ranking", () => {
  const result = fuse(
    {
      lexical: [hidden, a, a, b],
      vector: [{ ...a, revision: "10" }, hidden, b],
    },
    new Map([
      [a.id, { ...a, title: "first" }],
      [b.id, { ...b, title: "second" }],
    ]),
    2,
  );
  expect(result.lexical).toEqual([a, b]);
  expect(result.vector).toEqual([b]);
  expect(result.results.map((x) => x.id)).toEqual([b.id, a.id]);
  expect(result.results[0]?.rrfScore).toBeCloseTo(1 / 61 + 1 / 62, 7);
  expect(JSON.stringify(result)).not.toContain(hidden.id);
});
it("applies the same workspace and project constraints to both rankings and one retry", async () => {
  const fetcher = vi
    .fn<typeof fetch>(async (url, init) => {
      expect(url).toBe(config.origin + "/v1/search");
      const { filter, mode } = JSON.parse(String(init?.body));
      expect(filter).toEqual({
        workspaceId: workspace,
        projectIds: [workspace],
        actorId: "reader",
        includeUnassigned: true,
      });
      expect(init?.redirect).toBe("error");
      return Response.json({
        mode,
        schemaVersion: 1,
        tenantId: workspace,
        hits: [a],
      });
    })
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  expect(await requestRanks(q, { ...config, fetcher })).toEqual({
    lexical: [a],
    vector: [a],
  });
  expect(fetcher).toHaveBeenCalledTimes(3);
});
it("rejects oversized or incorrectly scoped rankings and untrusted origins", async () => {
  for (const reply of [
    () => new Response("x".repeat(32769)),
    () =>
      Response.json({
        schemaVersion: 1,
        tenantId: hidden.id,
        hits: [a],
        mode: "bm25",
      }),
    () => new Response(null, { status: 401 }),
    () => new Response(null, { status: 200 }),
  ]) {
    await expect(
      requestRanks(q, { ...config, fetcher: async () => reply() }),
    ).rejects.toThrow();
  }
  for (const origin of [
    config.origin + "/data",
    "http://search.example.test",
  ]) {
    await expect(
      requestRanks(q, { ...config, origin, fetcher: vi.fn() }),
    ).rejects.toThrow();
  }
});
