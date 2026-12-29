import { z } from "zod";
import { sha256Hex } from "../crypto";

type Check = {
  tenantId: string;
  actorId: string;
  permission: "read" | "edit" | "delete";
};
const result = z.object({
  permissionship: z.enum([
    "PERMISSIONSHIP_HAS_PERMISSION",
    "PERMISSIONSHIP_NO_PERMISSION",
    "PERMISSIONSHIP_CONDITIONAL_PERMISSION",
  ]),
  checkedAt: z.object({ token: z.string().min(1).max(4096) }),
});
const denied = new Map<string, number>();
// Check the R08 owner relationship via the Authzed JSON gateway. Never cache
// an allow. A revocation must take effect even if the key is still held.
export async function checkVault({
  tenantId,
  actorId,
  permission,
}: Check): Promise<boolean | null> {
  const origin = process.env.R11_R08_ORIGIN;
  const token = process.env.R11_R08_TOKEN;
  if (!origin || !token || !/^[!-~]{1,4096}$/.test(token)) return null;
  try {
    const url = new URL(origin);
    if (
      url.origin !== origin ||
      (url.protocol !== "https:" &&
        !(
          process.env.R11_TEST_LOOPBACK === "1" &&
          url.protocol === "http:" &&
          url.hostname === "127.0.0.1"
        ))
    )
      return null;
    const key = sha256Hex(
      JSON.stringify([origin, tenantId, actorId, permission]),
    );
    if ((denied.get(key) ?? 0) > Date.now()) return false;
    const signal = AbortSignal.timeout(1200);
    const res = await fetch(origin + "/v1/permissions/check", {
      method: "POST",
      cache: "no-store",
      redirect: "error",
      signal,
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + token,
      },
      body: JSON.stringify({
        consistency: { fullyConsistent: true },
        resource: {
          objectType: "r11_vault",
          objectId: tenantId + "/" + actorId,
        },
        permission,
        subject: { object: { objectType: "user", objectId: actorId } },
      }),
    });
    if (res.status !== 200) {
      await res.body?.cancel();
      return null;
    }
    const parsed = result.safeParse(await res.json());
    if (signal.aborted || !parsed.success) return null;
    if (parsed.data.permissionship === "PERMISSIONSHIP_HAS_PERMISSION")
      return true;
    if (denied.size >= 1024) denied.delete(denied.keys().next().value!);
    denied.set(key, Date.now() + 1000);
    return false;
  } catch {
    return null;
  }
}
