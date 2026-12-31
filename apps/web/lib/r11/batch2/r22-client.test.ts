import { expect, it, vi } from "vitest";
import { createR22Client, checkR22 } from "./r22-client";
const user = {
  actorId: "alice",
  tenantId: "a",
  roles: ["member"],
  authMethod: "api_key",
} as const;
const origin = "https://auth.example.test";
const key = "fake-service-token";
const response = (status = "HAS_PERMISSION") =>
  Response.json({
    permissionship: "PERMISSIONSHIP_" + status,
    checkedAt: { token: "r1" },
  });
const jitter = async () => {};
it("sends the bound subject and tenant and accepts only a definite grant", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(response("CONDITIONAL_PERMISSION"))
    .mockResolvedValueOnce(response("NO_PERMISSION"));
  const check = createR22Client({ origin, key, fetcher, jitter });
  expect(await check(user, "doc:one", "edit")).toMatchObject({
    allowed: true,
    cached: false,
  });
  const [path, init] = fetcher.mock.calls[0]!;
  expect(path).toBe(origin + "/v1/permissions/check");
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer " + key);
  expect(JSON.parse(String(init?.body))).toEqual({
    consistency: { fullyConsistent: true },
    resource: { objectType: "r11_resource", objectId: "a/doc/one" },
    permission: "edit",
    subject: { object: { objectType: "user", objectId: "alice" } },
  });
  for (const op of ["read", "delete"] as const)
    expect((await check(user, "doc:one", op))?.allowed).toBe(false);
});
it("reuses only a bounded read grant and never a write, foreign tenant or different actor", async () => {
  let clock = 0;
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response())
    .mockImplementation(async () => new Response(null, { status: 503 }));
  const check = createR22Client({
    origin,
    key,
    fetcher,
    jitter,
    now: () => clock,
  });
  await check(user, "doc:one", "read");
  clock = 59999;
  expect(await check(user, "doc:one", "read")).toMatchObject({
    cached: true,
    allowed: true,
  });
  expect(fetcher).toHaveBeenCalledTimes(5);
  expect(
    await check({ ...user, actorId: "bob" }, "doc:one", "read"),
  ).toBeNull();
  expect(await check({ ...user, tenantId: "b" }, "doc:one", "read")).toBeNull();
  expect(await check(user, "doc:two", "read")).toBeNull();
  clock = 60000;
  expect(await check(user, "doc:one", "read")).toBeNull();
  expect(await check(user, "doc:one", "edit")).toBeNull();
});
it("evicts after a live revocation, refuses invalid proofs and never retries 401", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response())
    .mockResolvedValueOnce(response("NO_PERMISSION"))
    .mockRejectedValueOnce(Error("down"))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(
      Response.json({ permissionship: "PERMISSIONSHIP_HAS_PERMISSION" }),
    );
  const check = createR22Client({ origin, key, fetcher, jitter });
  expect((await check(user, "doc:one", "read"))?.allowed).toBe(true);
  expect((await check(user, "doc:one", "edit"))?.allowed).toBe(false);
  expect(await check(user, "doc:one", "read")).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(5);
  expect(await check(user, "doc:one", "read")).toBeNull();
});
it("opens after five failures, probes after 15 seconds and recovers by tenant", async () => {
  let clock = 0;
  const fetcher = vi.fn<typeof fetch>().mockRejectedValue(Error("timeout"));
  const check = createR22Client({
    origin,
    key,
    fetcher,
    jitter,
    now: () => clock,
  });
  for (let i = 0; i < 6; i++)
    expect(await check(user, "repo:one", "edit")).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(20);
  fetcher.mockImplementation(async () => response());
  expect(
    (await check({ ...user, tenantId: "b" }, "repo:one", "edit"))?.allowed,
  ).toBe(true);
  clock = 14999;
  expect(await check(user, "repo:one", "edit")).toBeNull();
  clock = 15000;
  expect((await check(user, "repo:one", "edit"))?.allowed).toBe(true);
  expect((await check(user, "repo:one", "edit"))?.allowed).toBe(true);
});
it("does not switch automatically to local mode or send credentials to insecure origins", async () => {
  for (const url of [
    "http://external.test",
    "https://user@auth.test",
    "https://example.test/query",
    "https://example.test?x",
  ])
    expect(() => createR22Client({ origin: url, key })).toThrow();
  try {
    vi.stubEnv("R11_R22_ORIGIN", "");
    vi.stubEnv("R11_R22_TOKEN", "");
    vi.stubEnv("R11_R22_MODE", "");
    expect(await checkR22(user, "workspace:self", "edit")).toBeNull();
    vi.stubEnv("R11_R22_MODE", "standalone");
    expect((await checkR22(user, "workspace:self", "edit"))?.allowed).toBe(
      true,
    );
    expect((await checkR22(user, "doc:one", "edit"))?.allowed).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("discards a slow read grant after a newer denial", async () => {
  let finish!: (r: Response) => void;
  const old = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const fetcher = vi
    .fn<typeof fetch>()
    .mockReturnValueOnce(old)
    .mockResolvedValueOnce(response("NO_PERMISSION"))
    .mockRejectedValue(Error("offline"));
  const check = createR22Client({ origin, key, fetcher, jitter });
  const first = check(user, "doc:race", "read");
  expect((await check(user, "doc:race", "edit"))?.allowed).toBe(false);
  finish(response());
  expect(await first).toBeNull();
  expect(await check(user, "doc:race", "read")).toBeNull();
});
