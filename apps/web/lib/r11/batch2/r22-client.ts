import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sha256Hex } from "../crypto";
import type { AuthenticatedPrincipal } from "../auth-guard";

export type Permission = "read" | "edit" | "delete";
export type Decision = { allowed: boolean; revision: string; cached: boolean };
export type CheckPermission = (
  principal: AuthenticatedPrincipal,
  object: string,
  permission: Permission,
) => Promise<Decision | null>;

const responseSchema = z.object({
  permissionship: z.enum([
    "PERMISSIONSHIP_HAS_PERMISSION",
    "PERMISSIONSHIP_NO_PERMISSION",
    "PERMISSIONSHIP_CONDITIONAL_PERMISSION",
  ]),
  checkedAt: z.object({ token: z.string().trim().min(1).max(4096) }),
});
const maxEntries = 1024;
function remember<T>(map: Map<string, T>, key: string, value: T) {
  map.delete(key);
  if (map.size >= maxEntries) map.delete(map.keys().next().value!);
  map.set(key, value);
}

type Circuit = {
  failures: number[];
  nextProbe: number;
  tokens: number;
  last: number;
};
type Options = {
  origin: string;
  key: string;
  now?: () => number;
  fetcher?: typeof fetch;
  jitter?: () => Promise<void>;
};
const delay = () =>
  new Promise<void>((resolve) =>
    setTimeout(resolve, 8 + Math.floor(Math.random() * 12)),
  );

// R22 owns the relationships. This adapter uses the JSON transcoding of
// authzed.api.v1.PermissionsService/CheckPermission at its trusted gateway.
export function createR22Client({
  origin,
  key,
  now = Date.now,
  fetcher = fetch,
  jitter = delay,
}: Options): CheckPermission {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && url.hostname === "127.0.0.1")) ||
    !/^[!-~]{1,4096}$/.test(key)
  )
    throw new Error("Invalid R22 configuration");
  const cache = new Map<string, { until: number; revision: string }>();
  const circuit = new Map<string, Circuit>();
  const latest = new Map<string, symbol>();
  return async ({ tenantId, actorId }, object, permission) => {
    const stamp = now();
    const identity = JSON.stringify([tenantId, actorId, object]);
    const generation = Symbol();
    remember(latest, identity, generation);
    const fallback = () => {
      const last = cache.get(identity);
      if (permission === "read" && last && last.until > now())
        return { allowed: true, cached: true, revision: last.revision };
      return null;
    };
    // A write is never authorized from cache. Invalidate even when it fails.
    if (permission !== "read") cache.delete(identity);
    const state = circuit.get(tenantId) ?? {
      failures: [],
      nextProbe: 0,
      tokens: 60,
      last: stamp,
    };
    remember(circuit, tenantId, state);
    state.failures = state.failures.filter((t) => t > stamp - 30000);
    const probing = state.failures.length >= 5;
    if (probing && stamp < state.nextProbe) return fallback();
    if (probing) state.nextProbe = stamp + 15000;
    const rate = 60 / (1 + state.failures.length);
    state.tokens = Math.min(
      60,
      state.tokens + (Math.max(0, stamp - state.last) * rate) / 1000,
    );
    state.last = stamp;
    if (state.tokens < 1) return fallback();
    state.tokens--;
    const id = randomUUID();
    const body = JSON.stringify({
      consistency: { fullyConsistent: true },
      resource: {
        objectType: "r11_resource",
        objectId: tenantId + "/" + object.replace(":", "/"),
      },
      permission,
      subject: { object: { objectType: "user", objectId: actorId } },
    });
    const deadline = AbortSignal.timeout(1500);
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt) await jitter();
      if (deadline.aborted) break;
      try {
        const response = await fetcher(origin + "/v1/permissions/check", {
          method: "POST",
          redirect: "error",
          cache: "no-store",
          headers: {
            authorization: "Bearer " + key,
            "content-type": "application/json",
            "x-request-id": id,
          },
          body,
          signal: AbortSignal.any([deadline, AbortSignal.timeout(330)]),
        });
        if (response.status !== 200) {
          await response.body?.cancel();
          if (response.status === 429 || response.status >= 500) continue;
          cache.delete(identity);
          return null;
        }
        const data = responseSchema.safeParse(
          await response.json().catch(() => null),
        );
        if (!data.success) {
          cache.delete(identity);
          return null;
        }
        if (probing) {
          state.failures = [];
          state.nextProbe = 0;
        }
        const allowed =
          data.data.permissionship === "PERMISSIONSHIP_HAS_PERMISSION";
        const revision = sha256Hex(data.data.checkedAt.token);
        if (!allowed) cache.delete(identity);
        else if (permission === "read") {
          // A late read must not restore a grant after a newer denial.
          if (latest.get(identity) !== generation) return null;
          remember(cache, identity, { until: stamp + 60000, revision });
        }
        return { allowed, cached: false, revision };
      } catch {
        if (deadline.aborted) break;
      }
    }
    state.failures.push(now());
    if (state.failures.length >= 5) state.nextProbe = now() + 15000;
    return fallback();
  };
}

let active: { origin: string; key: string; check: CheckPermission } | undefined;
export const checkR22: CheckPermission = async (
  principal,
  object,
  permission,
) => {
  const origin = process.env.R11_R22_ORIGIN;
  const key = process.env.R11_R22_TOKEN;
  if (!origin && !key && process.env.R11_R22_MODE === "standalone") {
    // The local membership lock authorizes only the selected workspace itself.
    return {
      allowed: object === "workspace:self",
      cached: false,
      revision: "standalone",
    };
  }
  if (!origin || !key || process.env.R11_R22_MODE === "standalone") {
    active = undefined;
    return null;
  }
  if (!active || active.origin !== origin || active.key !== key)
    active = { origin, key, check: createR22Client({ origin, key }) };
  return active.check(principal, object, permission);
};
