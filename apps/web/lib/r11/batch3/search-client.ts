import { z } from "zod";
const hit = z.strictObject({
  id: z.uuid(),
  revision: z.string().regex(/^[0-9]{1,20}$/),
});
const mode = z.enum(["bm25", "quantized_ann"]);
const reply = z.strictObject({
  schemaVersion: z.literal(1),
  tenantId: z.uuid(),
  mode,
  hits: z.array(hit).max(100),
});
export const ranks = z.strictObject({
  lexical: z.array(hit).max(100),
  vector: z.array(hit).max(100),
});
type Ranks = z.infer<typeof ranks>;
type Query = {
  workspace: string;
  projects: string[];
  queryText: string;
  actor: string;
  signal: AbortSignal;
};
export function searchSettings() {
  return {
    origin: process.env.R11_R24_ORIGIN ?? "",
    token: process.env.R11_R24_TOKEN ?? "",
    fetcher: globalThis.fetch,
  };
}
async function readList(res: Response) {
  const reader = res.body?.getReader();
  if (!reader) throw Error("Missing R24 response");
  let count = 0,
    body = "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((count += value.byteLength) > 32768) throw Error("Oversize response");
      body += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return reply.parse(JSON.parse(body + decoder.decode()));
}
export async function requestRanks(
  input: Query,
  config = searchSettings(),
): Promise<Ranks> {
  const { origin, token, fetcher } = config;
  const url = new URL(origin);
  if (
    origin !== url.origin ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && url.hostname === "127.0.0.1")
    ) ||
    !/^[!-~]{1,4096}$/.test(token) ||
    input.projects.length > 4096
  )
    throw Error("Search configuration");
  const stop = new AbortController();
  const deadline = AbortSignal.any([
    input.signal,
    stop.signal,
    AbortSignal.timeout(4800),
  ]);
  const filter = {
    workspaceId: input.workspace,
    actorId: input.actor,
    projectIds: input.projects,
    includeUnassigned: true,
  };
  async function run(kind: z.infer<typeof mode>) {
    const body = JSON.stringify({
      schemaVersion: 1,
      mode: kind,
      filter,
      queryText: input.queryText,
      limit: 100,
    });
    for (let n = 0; n < 4; n++) {
      if (n)
        await new Promise<void>((resolve) =>
          setTimeout(resolve, Math.random() * 20 + 10 * 2 ** n),
        );
      deadline.throwIfAborted();
      const response = await fetcher(origin + "/v1/search", {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
          "x-workspace-id": input.workspace,
        },
        signal: AbortSignal.any([deadline, AbortSignal.timeout(1500)]),
        cache: "no-store",
        redirect: "error",
      });
      if (response.status !== 200) {
        await response.body?.cancel();
        if (response.status >= 500 || response.status === 429) continue;
        throw Error("Rejected search");
      }
      const list = await readList(response);
      deadline.throwIfAborted();
      if (list.mode !== kind || list.tenantId !== input.workspace)
        throw Error("Search scope mismatch");
      return list.hits;
    }
    throw Error("R24 unavailable");
  }
  try {
    const [lexical, vector] = await Promise.all([
      run("bm25"),
      run("quantized_ann"),
    ]);
    return { lexical, vector };
  } finally {
    stop.abort();
  }
}
type Source = { id: string; revision: string; title: string };
// Recheck both lists against one fresh authoritative snapshot, compacting
// the ranks after exclusions. Never trust a title or snippet from the index.
export function fuse(raw: Ranks, sources: Map<string, Source>, limit: number) {
  const allowed = (list: Ranks["lexical"]) => {
    const seen = new Set<string>();
    return list.filter((item) => {
      if (seen.has(item.id) || sources.get(item.id)?.revision !== item.revision)
        return false;
      seen.add(item.id);
      return true;
    });
  };
  const lexical = allowed(raw.lexical),
    vector = allowed(raw.vector);
  const scores = new Map<string, number>();
  for (const list of [lexical, vector])
    list.forEach(({ id }, idx) =>
      scores.set(id, (scores.get(id) ?? 0) + 1 / (61 + idx)),
    );
  const results = Array.from(scores, ([id, score]) => ({
    ...sources.get(id)!,
    rrfScore: score,
  }))
    .sort((a, b) => b.rrfScore - a.rrfScore || a.id.localeCompare(b.id))
    .slice(0, limit);
  return { lexical, vector, results };
}
