// The daemon runs on Node 22 with web platform request APIs.
const { fetch, URL, AbortController, AbortSignal, crypto } = globalThis;

// One bounded turn of a pool worker. A task title is data, never a command.
// The trusted handler must fence side effects by (task ID, fence), and stop
// on abort. A lost response retries the identical operation once.
/**
 * @param {{origin:string, workspace:string, apiKey:string, pool:string, workerId:string,
 * handle:(task:{id:string,title:string,fence:number,signal:AbortSignal})=>Promise<void>,
 * signal?:AbortSignal, fetcher?:(url:URL, init:RequestInit)=>Promise<Response>}} options
 */
export async function runBoardTask({
  origin,
  workspace,
  apiKey,
  workerId,
  pool,
  handle,
  signal,
  fetcher = fetch,
}) {
  const url = new URL(origin);
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      )) ||
    !apiKey ||
    !workerId ||
    !pool ||
    !workspace ||
    typeof handle !== "function"
  )
    throw new Error("Invalid daemon configuration");
  url.pathname = "/api/v2/r11/task-board";
  const controller = new AbortController();
  const live = signal
    ? AbortSignal.any([signal, controller.signal])
    : controller.signal;
  async function request(command) {
    const headers = { "x-api-key": apiKey, "x-workspace-id": workspace };
    const target = new URL(url);
    if (command) {
      headers["content-type"] = "application/json";
      headers["idempotency-key"] = crypto.randomUUID();
    } else target.searchParams.set("pool", pool);
    const init = {
      method: command ? "PATCH" : "GET",
      headers,
      redirect: "error",
      cache: "no-store",
      body: command ? JSON.stringify(command) : undefined,
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      live.throwIfAborted();
      let response;
      try {
        response = await fetcher(target, {
          ...init,
          signal: AbortSignal.any([live, AbortSignal.timeout(3500)]),
        });
        if (response.ok) return await response.json();
      } catch (e) {
        if (attempt === 0 && !live.aborted) continue;
        throw e;
      }
      await response.body?.cancel();
      if (response.status >= 500 && attempt === 0) continue;
      throw Object.assign(new Error("Task board refused " + init.method), {
        status: response.status,
      });
    }
  }
  const page = await request();
  if (page.tenantId !== workspace || !Array.isArray(page.items))
    throw new Error("Invalid task page");
  const task = page.items[0];
  if (!task) return "empty";
  if (task.tenantId !== workspace || task.payloadJson.agentPool !== pool)
    throw new Error("Invalid task scope");
  let version = task.version;
  let token;
  async function apply(action) {
    const result = await request({
      id: task.id,
      workerId,
      action,
      schemaVersion: 1,
      expectedVersion: version,
      ...(token ? { leaseToken: token } : {}),
    });
    const row = result.item;
    if (
      row.id !== task.id ||
      row.tenantId !== workspace ||
      row.version !== version + 1
    )
      throw new Error("Invalid task receipt");
    if (action === "claim" || action === "renew") {
      const lease = row.payloadJson.lease;
      if (
        row.status !== "active" ||
        lease?.workerId !== workerId ||
        lease.expiresAt <= Date.now() + 4500
      )
        throw new Error("Inactive lease");
      if (action === "claim") {
        if (!/^[a-f0-9]{64}$/.test(result.leaseToken))
          throw new Error("Missing lease token");
        token = result.leaseToken;
      }
    } else if (row.status !== (action === "complete" ? "completed" : "queued"))
      throw new Error("Unexpected status");
    version = row.version;
    return row;
  }
  let claimed;
  try {
    claimed = await apply("claim");
  } catch (e) {
    if (e.status === 409 || e.status === 429) return "busy";
    throw e;
  }
  let inflight,
    stopped = false,
    renewalError;
  const timer = globalThis.setInterval(() => {
    if (stopped || live.aborted || inflight) return;
    inflight = apply("renew")
      .catch((e) => {
        renewalError = e;
        controller.abort(e);
      })
      .finally(() => {
        inflight = undefined;
      });
  }, 10000);
  let failed = false;
  try {
    live.throwIfAborted();
    await handle({
      id: task.id,
      title: claimed.payloadJson.taskTitle,
      fence: claimed.payloadJson.lease.fence,
      signal: live,
    });
  } catch (e) {
    failed = true;
    throw e;
  } finally {
    stopped = true;
    globalThis.clearInterval(timer);
    await inflight;
    if (failed && !live.aborted)
      await apply("release").catch(() => {
        /* Expiry recovers a failed release. */
      });
  }
  if (renewalError) throw renewalError;
  live.throwIfAborted();
  await apply("complete");
  return "completed";
}
