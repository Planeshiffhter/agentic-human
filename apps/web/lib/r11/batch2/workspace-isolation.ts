import { z } from "zod";
import {
  canonicalChecksum,
  constantTimeEqualHex,
  hmacSha256Hex,
} from "../crypto";
import { F08CreateSchema } from "./domain";
import type { Batch2Record } from "./repository";

// Server-owned, constant-time policy. No imports, memory, growth, calls or
// loops. Compile once, instantiate separately for each authorized export.
// wat2wasm source for the v1 and v2 capability check:
// (module (func (export "approve") (param i32 i32 i32 i32) (result i32)
//   (i32.and (i32.eq (i32.and (local.get 0) (local.get 1)) (local.get 1))
//            (i32.le_u (local.get 2) (local.get 3)))))
const encoded =
  "AGFzbQEAAAABCQFgBH9/f38BfwMCAQAHCwEHYXBwcm92ZQAAChIBEAAgACABcSABRiACIANNcQs=";
let policy: WebAssembly.Module | undefined;
const capabilities = [
  "tenant:kv:read",
  "tenant:events:emit",
  "tenant:export",
] as const;
const modes = z.enum(["active", "isolated", "suspended"]);
export const isolationCreate = F08CreateSchema.extend({
  schemaVersion: z.literal(1).default(1),
  isolateName: z.string().trim().min(1).max(160),
  capabilities: z
    .array(z.enum(capabilities))
    .max(capabilities.length)
    .refine((list) => new Set(list).size === list.length),
}).strict();
export const isolationPatch = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
  status: modes,
  payloadPatch: z.strictObject({}).default({}),
});
export const isolationDelete = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  id: z.uuid(),
  expectedVersion: z.number().int().positive(),
});
export const isolationDownload = z.strictObject({
  export: z.uuid(),
  version: z.coerce.number().int().positive(),
});

export function verifyIsolation(row: Batch2Record, tenantId: string) {
  const { idempotencyKey, payload, status, version } = row;
  const digest = canonicalChecksum({
    tenantId,
    idempotencyKey,
    payload,
    status,
    version,
  });
  return (
    row.tenantId === tenantId && constantTimeEqualHex(digest, row.auditChecksum)
  );
}

const cache = new Map<string, { text: string; expires: number }>();
const limit = 8192;
export function isolationExport(
  row: Batch2Record,
  tenantId: string,
  version: number,
  secret: string,
) {
  // Callers have already authenticated and locked a current row from the
  // workspace transaction. Never use the cache to decide access or version.
  if (!verifyIsolation(row, tenantId))
    return { error: "INVALID_STATE", status: 409 } as const;
  if (row.version !== version)
    return { error: "VERSION_CONFLICT", status: 409 } as const;
  const config = isolationCreate
    .extend({ initialStatus: modes.optional() })
    .safeParse({ ...row.payload, status: row.status });
  if (
    !config.success ||
    config.data.status === "suspended" ||
    config.data.lifecycleStage !== "execute"
  )
    return { error: "EXPORT_DENIED", status: 403 } as const;
  const {
    abiVersion,
    isolateName,
    runtimeKind,
    capabilities: grants,
    cpuQuotaMs,
    memoryLimitMb,
  } = config.data;
  const namespace = "r11/f08/" + canonicalChecksum([tenantId, row.id]);
  const manifest = {
    schemaVersion: 1,
    tenantId,
    namespace,
    id: row.id,
    version,
    abiVersion,
    runtimeKind,
    isolateName,
    checksum: row.auditChecksum,
    capabilities: grants,
  };
  const body = JSON.stringify(manifest);
  const started = performance.now();
  policy ??= new WebAssembly.Module(
    Uint8Array.from(Buffer.from(encoded, "base64")),
  );
  const { approve } = new WebAssembly.Instance(policy).exports;
  const mask = grants.reduce((v, c) => v | (1 << capabilities.indexOf(c)), 0);
  const required = 1 << capabilities.indexOf("tenant:export");
  if (
    typeof approve !== "function" ||
    !approve(
      mask,
      required,
      Buffer.byteLength(body),
      Math.min(limit, memoryLimitMb * 1024 * 1024),
    )
  )
    return { error: "EXPORT_DENIED", status: 403 } as const;
  if (performance.now() - started > cpuQuotaMs)
    return { error: "ISOLATE_TIMEOUT", status: 503 } as const;
  const signature = hmacSha256Hex("R11-F08.export.v1/" + body, secret);
  const key = namespace + "/" + signature;
  const previous = cache.get(key);
  if (previous && previous.expires > Date.now())
    return { text: previous.text } as const;
  if (cache.size >= 128) cache.delete(cache.keys().next().value!);
  const text = JSON.stringify({ ...manifest, signature });
  cache.set(key, { text, expires: Date.now() + 30_000 });
  return { text } as const;
}
