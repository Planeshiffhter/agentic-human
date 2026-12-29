import process from "node:process";
import console from "node:console";
import { URL } from "node:url";
import { pathToFileURL } from "node:url";
// One bounded drain per invocation. Schedule independently for each tenant.
// This client never holds the receiver's credentials or direct database access.
export async function drain(env, fetcher = globalThis.fetch) {
  const origin = env.R11_APP_ORIGIN ?? "";
  const token = env.R11_BRIDGE_TOKEN ?? "";
  const workspace = env.R11_BRIDGE_WORKSPACE ?? "";
  const url = new URL(origin);
  if (
    origin !== url.origin ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && url.hostname === "127.0.0.1")) ||
    !token ||
    !workspace
  )
    throw Error("Invalid workflow configuration");
  const api = origin + "/api/v2/r11/cloudevents-bridge";
  async function send(method, body) {
    const result = await fetcher(api + (method === "GET" ? "?pending=1" : ""), {
      method,
      redirect: "error",
      cache: "no-store",
      signal: globalThis.AbortSignal.timeout(5000),
      headers: {
        "x-api-key": token,
        "x-workspace-id": workspace,
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (result.status !== 200) {
      await result.body?.cancel();
      throw Error("Export failed with status " + result.status);
    }
    const data = await result.json();
    if (data.tenantId !== workspace) throw Error("Invalid export scope");
    return data;
  }
  const batch = await send("GET");
  if (!Array.isArray(batch.records) || batch.records.length > 20)
    throw Error("Invalid batch");
  let delivered = 0;
  for (let row of batch.records) {
    if (row.tenantId !== workspace) throw Error("Invalid event scope");
    const id = row.id;
    if (typeof id !== "string" || !Number.isInteger(row.version))
      throw Error("Invalid event");
    for (const action of ["claim", "deliver"]) {
      const expectedVersion = row.version;
      const data = await send("PATCH", {
        schemaVersion: 1,
        id,
        expectedVersion,
        action,
      });
      row = data.record;
      if (
        row.id !== id ||
        row.tenantId !== workspace ||
        row.version !== expectedVersion + 1 ||
        row.status !== (action === "claim" ? "retrying" : "delivered")
      )
        throw Error("Missing acknowledgement");
    }
    if (!row.payload.receiptId) throw Error("Missing receipt");
    delivered++;
  }
  return delivered;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    const count = await drain(process.env);
    console.log("Delivered workflow events", count);
  } catch {
    console.error(
      "Telemetry drain interrupted. Undelivered events remain queued.",
    );
    process.exitCode = 1;
  }
}
