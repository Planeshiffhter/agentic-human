import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  canonicalChecksum,
  encryptAes256Gcm,
  sha256Hex,
} from "../crypto";
import type { Batch4FeatureKey } from "./repository";

export interface Batch4FeatureMeta {
  readonly key: Batch4FeatureKey;
  readonly featureId: string;
  readonly name: string;
  readonly eventType: string;
  readonly contract: string;
  readonly routePath: string;
  readonly aliasPath: string;
}

export const BATCH4_FEATURES: Readonly<Record<Batch4FeatureKey, Batch4FeatureMeta>> = {
  f16: {
    key: "f16",
    featureId: "R11-F16",
    name: "Frozen v1.0 OpenAPI/gRPC & Typed Client SDKs",
    eventType: "com.kestrel.r11.frozen_v1_0_openapi_grpc_typed_client_sdks.v1",
    contract: "internal.core.v1",
    routePath: "/api/v2/r11/sdk-v1",
    aliasPath: "/api/v2/agentic_human/frozen-v1-0-openapi-grpc-typed-client-sdks",
  },
  f17: {
    key: "f17",
    featureId: "R11-F17",
    name: "Postgres/Object-Store Partitioning & Backup",
    eventType: "com.kestrel.r11.postgres_object_store_partitioning_backup.v1",
    contract: "internal.core.v1",
    routePath: "/api/v2/r11/storage-partitions",
    aliasPath: "/api/v2/agentic_human/postgres-object-store-partitioning-backup",
  },
  f18: {
    key: "f18",
    featureId: "R11-F18",
    name: "R08 Zero-Knowledge E2EE Sensitive Vault Mode",
    eventType: "com.kestrel.r11.r08_zero_knowledge_e2ee_sensitive_vault_mode.v1",
    contract: "contracts.auth.rebac.grpc.v1",
    routePath: "/api/v2/r11/e2ee-vault",
    aliasPath: "/api/v2/agentic_human/r08-zero-knowledge-e2ee-sensitive-vault-mode",
  },
  f19: {
    key: "f19",
    featureId: "R11-F19",
    name: "Zero-Friction Importer & Interactive Templates",
    eventType: "com.kestrel.r11.zero_friction_importer_interactive_templates.v1",
    contract: "internal.core.v1",
    routePath: "/api/v2/r11/onboarding-importer",
    aliasPath: "/api/v2/agentic_human/zero-friction-importer-interactive-templates",
  },
  f20: {
    key: "f20",
    featureId: "R11-F20",
    name: "Stripe/Usage Metering & Self-Serve Billing",
    eventType: "com.kestrel.r11.stripe_usage_metering_self_serve_billing.v1",
    contract: "contracts.telemetry.otel.v1",
    routePath: "/api/v2/r11/billing-metering",
    aliasPath: "/api/v2/agentic_human/stripe-usage-metering-self-serve-billing",
  },
};

export const F16CreateSchema = z.object({
  sdkLanguage: z.enum(["typescript", "go", "python", "rust"]).default("typescript"),
  contractVersion: z.literal("v1.0").default("v1.0"),
  scopes: z.array(z.string().min(1).max(64)).min(1).max(20),
  grantName: z.string().min(1).max(160),
  status: z.enum(["active", "frozen", "revoked"]).default("frozen"),
});

export const F17CreateSchema = z.object({
  tableName: z.string().min(1).max(120),
  bucketCount: z.number().int().min(2).max(256).default(16),
  periodMonth: z.string().regex(/^\d{4}-\d{2}$/),
  retentionDays: z.number().int().min(7).max(3650).default(90),
  backupObjectPrefix: z.string().min(1).max(256).default("s3://r11-backups"),
  status: z.enum(["active", "planned", "backed_up"]).default("planned"),
});

export const F18CreateSchema = z.object({
  vaultLabel: z.string().min(1).max(160),
  secretPayload: z.string().min(1).max(8000),
  accessScope: z.enum(["owner_only", "admin_group", "break_glass"]).default("owner_only"),
  status: z.enum(["active", "sealed", "rotated"]).default("sealed"),
});

export const F19CreateSchema = z.object({
  templateName: z.string().min(1).max(160),
  sourceFormat: z.enum(["json", "markdown", "csv", "linear"]).default("json"),
  completedSteps: z.array(z.string().min(1).max(80)).max(20).default([]),
  totalSteps: z.number().int().min(1).max(20).default(4),
  importedItemCount: z.number().int().min(0).max(5000).default(0),
  status: z.enum(["active", "in_progress", "completed"]).default("in_progress"),
});

export const F20CreateSchema = z.strictObject({
  planTier: z.enum(["free", "pro", "team", "enterprise"]).default("pro"),
  billingPeriod: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  usageUnits: z.number().int().min(0).max(10_000_000),
  seatCount: z.number().int().min(1).max(10_000).default(1),
  status: z.enum(["active", "within_quota", "overage"]).default("active"),
});

export const Batch4PatchSchema = z.object({
  id: z.string().min(1).max(128),
  expectedVersion: z.number().int().min(1),
  status: z.enum([
    "active",
    "frozen",
    "revoked",
    "planned",
    "backed_up",
    "sealed",
    "rotated",
    "in_progress",
    "completed",
    "within_quota",
    "overage",
  ]),
  payloadPatch: z.record(z.string(), z.unknown()).default({}),
});

export const Batch4DeleteSchema = z.object({
  id: z.string().min(1).max(128),
});

/**
 * R11-F16: Generate frozen v1.0 contract checksum + non-reversible key lookup hash.
 */
export function buildFrozenSdkGrant(input: {
  readonly tenantId: string;
  readonly grantName: string;
  readonly sdkLanguage: string;
  readonly contractVersion: string;
  readonly scopes: readonly string[];
}): {
  readonly keyPrefix: string;
  readonly lookupHash: string;
  readonly schemaChecksum: string;
} {
  const rawMaterial = `r11_v1_${randomUUID().replace(/-/g, "")}`;
  return {
    keyPrefix: rawMaterial.slice(0, 12),
    lookupHash: sha256Hex(rawMaterial),
    schemaChecksum: canonicalChecksum({
      contract: input.contractVersion,
      sdkLanguage: input.sdkLanguage,
      scopes: [...input.scopes].sort(),
      tenantId: input.tenantId,
      grantName: input.grantName,
    }),
  };
}

/**
 * R11-F17: Deterministic tenant-hash + time-range partition planner.
 */
export function computeStoragePartitionPlan(input: {
  readonly tenantId: string;
  readonly tableName: string;
  readonly bucketCount: number;
  readonly periodMonth: string;
  readonly backupObjectPrefix: string;
}): {
  readonly hashBucket: number;
  readonly partitionName: string;
  readonly backupManifestUri: string;
  readonly manifestChecksum: string;
} {
  const digest = sha256Hex(`${input.tenantId}:${input.tableName}`);
  const hashBucket = parseInt(digest.slice(0, 8), 16) % Math.max(2, input.bucketCount);
  const safeMonth = input.periodMonth.replace("-", "_");
  const safeTable = input.tableName.toLowerCase().replace(/[^a-z0-9_]/g, "_");
  const partitionName = `${safeTable}_p${String(hashBucket).padStart(3, "0")}_${safeMonth}`;
  const backupManifestUri = `${input.backupObjectPrefix.replace(/\/$/, "")}/${partitionName}/manifest.json`;
  return {
    hashBucket,
    partitionName,
    backupManifestUri,
    manifestChecksum: sha256Hex(`${partitionName}:${input.tenantId}`),
  };
}

/**
 * R11-F18: Zero-Knowledge E2EE vault sealing via AES-256-GCM.
 */
export function sealVaultSecret(secretPayload: string, signingSecret: string): {
  readonly ciphertext: string;
  readonly integritySha256: string;
  readonly byteLength: number;
} {
  return {
    ciphertext: encryptAes256Gcm(secretPayload, signingSecret),
    integritySha256: sha256Hex(secretPayload),
    byteLength: Buffer.byteLength(secretPayload, "utf8"),
  };
}

/**
 * R11-F19: Progressive disclosure onboarding progress calculator.
 */
export function computeOnboardingProgress(
  completedSteps: readonly string[],
  totalSteps: number
): {
  readonly uniqueCompleted: number;
  readonly progressPercent: number;
  readonly isComplete: boolean;
} {
  const uniqueCompleted = new Set(completedSteps).size;
  const clamped = Math.min(uniqueCompleted, totalSteps);
  const progressPercent = Math.round((clamped / Math.max(1, totalSteps)) * 100);
  return {
    uniqueCompleted: clamped,
    progressPercent,
    isComplete: clamped >= totalSteps,
  };
}

/**
 * R11-F20: Windowed billing entitlement and overage calculator.
 */
const PLAN_QUOTAS: Readonly<Record<"free" | "pro" | "team" | "enterprise", { readonly includedUnits: number; readonly overagePer1kUsd: number }>> = {
  free: { includedUnits: 5_000, overagePer1kUsd: 0 },
  pro: { includedUnits: 100_000, overagePer1kUsd: 2.5 },
  team: { includedUnits: 500_000, overagePer1kUsd: 1.75 },
  enterprise: { includedUnits: 5_000_000, overagePer1kUsd: 1.0 },
};

export function evaluateBillingEntitlement(
  planTier: "free" | "pro" | "team" | "enterprise",
  usageUnits: number
): {
  readonly includedUnits: number;
  readonly overageUnits: number;
  readonly estimatedOverageUsd: number;
  readonly status: "within_quota" | "overage";
} {
  const plan = PLAN_QUOTAS[planTier];
  const overageUnits = Math.max(0, usageUnits - plan.includedUnits);
  const estimatedOverageUsd =
    Math.round(((overageUnits / 1000) * plan.overagePer1kUsd) * 100) / 100;
  return {
    includedUnits: plan.includedUnits,
    overageUnits,
    estimatedOverageUsd,
    status: overageUnits > 0 ? "overage" : "within_quota",
  };
}

export interface CloudEventEnvelope {
  readonly specversion: "1.0";
  readonly id: string;
  readonly source: string;
  readonly type: string;
  readonly time: string;
  readonly datacontenttype: "application/json";
  readonly subject: string;
  readonly data: Record<string, unknown>;
}

export function buildBatch4CloudEvent(
  feature: Batch4FeatureKey,
  tenantId: string,
  recordId: string,
  data: Record<string, unknown>
): CloudEventEnvelope {
  const meta = BATCH4_FEATURES[feature];
  return {
    specversion: "1.0",
    id: randomUUID(),
    source: `urn:kestrel:r11:${meta.featureId.toLowerCase()}`,
    type: meta.eventType,
    time: new Date().toISOString(),
    datacontenttype: "application/json",
    subject: `${tenantId}/${recordId}`,
    data: {
      ...data,
      checksum: canonicalChecksum(data),
    },
  };
}

export function buildBatch4SseStream(
  feature: Batch4FeatureKey,
  tenantId: string,
  records: readonly Record<string, unknown>[]
): Response {
  const meta = BATCH4_FEATURES[feature];
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(
        encoder.encode(
          `event: connected\ndata: ${JSON.stringify({
            featureId: meta.featureId,
            tenantId,
            count: records.length,
          })}\n\n`
        )
      );
      for (const rec of records) {
        controller.enqueue(encoder.encode(`event: record\ndata: ${JSON.stringify(rec)}\n\n`));
      }
      controller.enqueue(
        encoder.encode(`event: done\ndata: ${JSON.stringify({ status: "complete" })}\n\n`)
      );
      controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    },
  });
}

export class Batch4ResilienceController {
  private readonly buckets = new Map<string, { tokens: number; lastRefillMs: number }>();
  private readonly failureWindows = new Map<string, number[]>();
  private readonly maxTokens: number;
  private readonly refillPerSec: number;
  private readonly breakerThreshold: number;
  private readonly breakerWindowMs: number;

  constructor(options?: {
    maxTokens?: number;
    refillPerSec?: number;
    breakerThreshold?: number;
    breakerWindowMs?: number;
  }) {
    this.maxTokens = options?.maxTokens ?? 60;
    this.refillPerSec = options?.refillPerSec ?? 2;
    this.breakerThreshold = options?.breakerThreshold ?? 5;
    this.breakerWindowMs = options?.breakerWindowMs ?? 30_000;
  }

  consumeRateLimit(tenantId: string, nowMs = Date.now()): boolean {
    const existing = this.buckets.get(tenantId) ?? {
      tokens: this.maxTokens,
      lastRefillMs: nowMs,
    };
    const elapsedSec = Math.max(0, (nowMs - existing.lastRefillMs) / 1000);
    const refilled = Math.min(this.maxTokens, existing.tokens + elapsedSec * this.refillPerSec);
    if (refilled < 1) {
      this.buckets.set(tenantId, { tokens: refilled, lastRefillMs: nowMs });
      return false;
    }
    this.buckets.set(tenantId, { tokens: refilled - 1, lastRefillMs: nowMs });
    return true;
  }

  recordFailure(scopeKey: string, nowMs = Date.now()): boolean {
    const cutoff = nowMs - this.breakerWindowMs;
    const recent = (this.failureWindows.get(scopeKey) ?? []).filter((ts) => ts >= cutoff);
    recent.push(nowMs);
    this.failureWindows.set(scopeKey, recent);
    return recent.length >= this.breakerThreshold;
  }

  isDegraded(scopeKey: string, nowMs = Date.now()): boolean {
    const cutoff = nowMs - this.breakerWindowMs;
    const recent = (this.failureWindows.get(scopeKey) ?? []).filter((ts) => ts >= cutoff);
    this.failureWindows.set(scopeKey, recent);
    return recent.length >= this.breakerThreshold;
  }
}
