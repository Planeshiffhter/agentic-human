import { randomUUID } from "node:crypto";
import { test, expect } from "@playwright/test";
import { TestApiClient, API_BASE } from "./fixtures";
test("Measure live Go, collab and PostgreSQL checkpoint latency", async () => {
  const origin = process.env.R11_COLLAB_ORIGIN;
  if (!origin)
    throw Error("Set R11_COLLAB_ORIGIN to the test collaboration endpoint");
  const client = new TestApiClient(),
    id = randomUUID();
  await client.login("pod-" + id + "@multica.ai", "Pod test");
  try {
    const ws = await client.ensureWorkspace(
      "Pod load",
      "pod-" + id.slice(0, 10),
    );
    await client.markUserOnboarded();
    const setup = async () => {
      const doc = await client.createDoc("Load test", "Live shared text");
      const r = await fetch(
        API_BASE + "/api/docs/" + doc.id + "/collab-ticket",
        {
          method: "POST",
          headers: {
            cookie: "multica_auth=" + client.getToken(),
            "x-workspace-id": ws.id,
            "x-csrf-token": client.getSessionCsrf()!,
          },
        },
      );
      expect(r.status).toBe(200);
      const ticket = await r.json();
      const headers = {
        "x-workspace-id": ws.id,
        "x-document": ticket.document,
        authorization: "Bearer " + ticket.token,
      };
      const url = origin + "/internal/checkpoint";
      const request = async () => {
        const r = await fetch(url, {
          method: "POST",
          headers,
          redirect: "error",
          signal: AbortSignal.timeout(4000),
        });
        if (!r.ok) throw new Error("status " + r.status);
        return (await r.json()).stateSha256;
      };
      const saved = await request();
      expect(saved).toMatch(/^[a-f0-9]{64}$/);
      return { request, saved };
    };
    const docs: Awaited<ReturnType<typeof setup>>[] = [];
    for (let i = 0; i < 12; i++) docs.push(await setup());
    const times: number[] = [];
    const start = performance.now();
    await Promise.all(
      docs.map(async ({ request, saved }) => {
        for (let i = 0; i < 50; i++) {
          const t = performance.now();
          if ((await request()) !== saved) throw new Error("proof divergence");
          times.push(performance.now() - t);
        }
      }),
    );
    const ms = performance.now() - start;
    expect(times).toHaveLength(600);
    console.info(
      JSON.stringify({
        completed: times.length,
        ms,
        throughput: (times.length * 1000) / ms,
        p95: times.sort((a, b) => a - b)[569],
      }),
    );
  } finally {
    await client.cleanup();
  }
});
