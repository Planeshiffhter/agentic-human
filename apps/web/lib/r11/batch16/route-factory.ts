import { withR11Runtime } from "../runtime";
import { performance } from "node:perf_hooks";
import {
  createPgAuthLookup,
  enforceR11AuthGuard,
  type AuthLookupPort,
  type R11Role,
} from "../auth-guard";
import { canonicalChecksum, getValidatedSigningSecret } from "../crypto";
import { getR11PgExecutor } from "../db";
import {
  BATCH16_FEATURE_META,
  Batch16PatchSchema,
  type Batch16ResilienceController,
  buildBatch16CloudEvent,
  evaluateAutonomousNlExecution,
  evaluateFinopsVelocity,
  evaluateOpenWeightEconomics,
  evaluateOssBountySwarm,
  evaluateSwarmMarketplacePack,
  F76CreateSchema,
  F77CreateSchema,
  F78CreateSchema,
  F79CreateSchema,
  F80CreateSchema,
  formatBatch16SseStream,
  type Batch16FeatureId,
} from "./domain";
import { PgBatch16Repository } from "./repository";

export interface Batch16RouteDeps {
  readonly repo: PgBatch16Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret?: string;
  readonly resilience?: Batch16ResilienceController;
}


function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function getDefaultDeps(): Promise<Batch16RouteDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch16Repository(db),
    authLookup: createPgAuthLookup(db),
  };
}

function resolveSigningSecret(deps: Batch16RouteDeps): string {
  return deps.signingSecret ?? getValidatedSigningSecret();
}

function evaluateFeatureCreate(
  featureId: Batch16FeatureId,
  rawBody: unknown,
  tenantId: string,
  actorId: string,
  signingSecret: string
):
  | {
      readonly ok: true;
      readonly idempotencyKey: string;
      readonly status: string;
      readonly payloadJson: Record<string, unknown>;
      readonly slaSummary: Record<string, unknown>;
    }
  | {
      readonly ok: false;
      readonly status: 400;
      readonly code: string;
      readonly message: string;
    } {
  try {
    switch (featureId) {
      case "R11-F76": {
        const parsed = F76CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F76 payload",
          };
        }
        const evalResult = evaluateFinopsVelocity(parsed.data, tenantId);
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f76-${parsed.data.orgSlug}-${parsed.data.periodLabel}`,
          status: evalResult.slaCompliant ? "completed" : "active",
          payloadJson: {
            orgSlug: parsed.data.orgSlug,
            periodLabel: parsed.data.periodLabel,
            mergedPrCount: parsed.data.mergedPrCount,
            revertedPrCount: parsed.data.revertedPrCount,
            totalSpendUsd: parsed.data.totalSpendUsd,
            baselineProprietaryCostPerPrUsd:
              parsed.data.baselineProprietaryCostPerPrUsd,
            ...evalResult,
          },
          slaSummary: {
            costPerMergedPrUsd: evalResult.costPerMergedPrUsd,
            revertRatePct: evalResult.revertRatePct,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F77": {
        const parsed = F77CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F77 payload",
          };
        }
        if (parsed.data.executionRuntime !== "firecracker") {
          return {
            ok: false,
            status: 400,
            code: "UNSAFE_PLUGIN_RUNTIME",
            message:
              "R11-F77 marketplace agent packs must execute strictly inside Firecracker microVMs",
          };
        }
        const evalResult = evaluateSwarmMarketplacePack(
          parsed.data,
          tenantId,
          signingSecret
        );
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f77-${parsed.data.packSlug}-${parsed.data.sdkVersion}`,
          status: evalResult.slaCompliant ? "active" : "paused",
          payloadJson: {
            packSlug: parsed.data.packSlug,
            domain: parsed.data.domain,
            sdkVersion: parsed.data.sdkVersion,
            executionRuntime: parsed.data.executionRuntime,
            bundleSha256: parsed.data.bundleSha256,
            catalogPackCount: parsed.data.catalogPackCount,
            ...evalResult,
          },
          slaSummary: {
            firecrackerEnforced: evalResult.firecrackerEnforced,
            catalogPackCount: parsed.data.catalogPackCount,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F78": {
        const parsed = F78CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F78 payload",
          };
        }
        const evalResult = evaluateOssBountySwarm(
          parsed.data,
          tenantId,
          signingSecret
        );
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f78-${parsed.data.cveId}-${evalResult.federatedRoomSealHmac.slice(0, 12)}`,
          status: evalResult.slaCompliant ? "completed" : "active",
          payloadJson: {
            upstreamRepo: parsed.data.upstreamRepo,
            cveId: parsed.data.cveId,
            federatedOrgs: parsed.data.federatedOrgs,
            cleanRoomForkIsolated: parsed.data.cleanRoomForkIsolated,
            repoGuidelinesPassed: parsed.data.repoGuidelinesPassed,
            turnaroundMs: parsed.data.turnaroundMs,
            bountyUsd: parsed.data.bountyUsd,
            ...evalResult,
          },
          slaSummary: {
            within24hSla: evalResult.within24hSla,
            cleanRoomForkIsolated: parsed.data.cleanRoomForkIsolated,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F79": {
        const parsed = F79CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F79 payload",
          };
        }
        const evalResult = evaluateOpenWeightEconomics(parsed.data, tenantId);
        if (!evalResult.commercialSafeLicense) {
          return {
            ok: false,
            status: 400,
            code: "QUARANTINED_MODEL_LICENSE",
            message:
              "R11-F79 blocks quarantined or non-commercial-safe model weights (Apache-2.0 or MIT required)",
          };
        }
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f79-${evalResult.economicsDigestSha256.slice(0, 16)}`,
          status: evalResult.slaCompliant ? "completed" : "active",
          payloadJson: {
            modelName: parsed.data.modelName,
            weightLicense: parsed.data.weightLicense,
            gpuTier: parsed.data.gpuTier,
            cachedInputTokens: parsed.data.cachedInputTokens,
            outputTokens: parsed.data.outputTokens,
            blendedCostPerPrUsd: parsed.data.blendedCostPerPrUsd,
            proprietaryBaselineUsd: parsed.data.proprietaryBaselineUsd,
            ...evalResult,
          },
          slaSummary: {
            grossMarginPct: evalResult.grossMarginPct,
            commercialSafeLicense: evalResult.commercialSafeLicense,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F80": {
        const parsed = F80CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F80 payload",
          };
        }
        if (parsed.data.maxConcurrentAgents > 5 || !parsed.data.daemonSandbox) {
          return {
            ok: false,
            status: 400,
            code: "GUARDRAIL_VIOLATION",
            message:
              "R11-F80 requires maxConcurrentAgents <= 5 and daemonSandbox = true",
          };
        }
        const evalResult = evaluateAutonomousNlExecution(
          parsed.data,
          tenantId,
          actorId,
          signingSecret
        );
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f80-${evalResult.promptDigestSha256.slice(0, 16)}`,
          status: evalResult.slaCompliant ? "completed" : "active",
          payloadJson: {
            customerPersona: parsed.data.customerPersona,
            naturalLanguagePrompt: parsed.data.naturalLanguagePrompt,
            mcpTools: parsed.data.mcpTools,
            maxConcurrentAgents: parsed.data.maxConcurrentAgents,
            daemonSandbox: parsed.data.daemonSandbox,
            hitlApprovalRequired: parsed.data.hitlApprovalRequired,
            roomTokenCapUsd: parsed.data.roomTokenCapUsd,
            ...evalResult,
          },
          slaSummary: {
            guardrailsSatisfied: evalResult.guardrailsSatisfied,
            hitlApprovalRequired: parsed.data.hitlApprovalRequired,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
    }
  } catch (err) {
    return {
      ok: false,
      status: 400,
      code: "DOMAIN_INVARIANT_ERROR",
      message: err instanceof Error ? err.message : "Domain validation failed",
    };
  }
}

export function createBatch16Handlers(
  featureId: Batch16FeatureId,
  injectedDeps?: Batch16RouteDeps
) {
  if (injectedDeps) return makeHandlers(featureId, injectedDeps);
  return withR11Runtime(featureId, makeHandlers(featureId));
}

function makeHandlers(featureId: Batch16FeatureId, injectedDeps?: Batch16RouteDeps) {
  const meta = BATCH16_FEATURE_META[featureId];

  async function runGuardAndResilience(
    request: Request,
    minRole: R11Role
  ): Promise<
    | {
        readonly ok: true;
        readonly deps: Batch16RouteDeps;
        readonly resilience: Batch16ResilienceController | undefined;
        readonly resilienceKey: string;
        readonly tenantId: string;
        readonly actorId: string;
      }
    | { readonly ok: false; readonly response: Response }
  > {
    const deps = injectedDeps ?? (await getDefaultDeps());
    const url = new URL(request.url);
    const targetTenantId =
      url.searchParams.get("tenantId") ??
      request.headers.get("x-workspace-id") ??
      request.headers.get("x-r11-workspace-id") ??
      undefined;

    const auth = await enforceR11AuthGuard(request, {
      requiredRole: minRole,
      targetTenantId,
      lookup: deps.authLookup,
      signingSecret: deps.signingSecret,
    });
    if (!auth.ok) {
      return { ok: false, response: auth.response };
    }

    const resilience = deps.resilience;
    const resilienceKey = `${auth.principal.tenantId}:${featureId}`;

    if (resilience?.isCircuitOpen(resilienceKey)) {
      return {
        ok: false,
        response: jsonResponse(
          {
            error: {
              code: "CIRCUIT_OPEN",
              message: `Circuit breaker open for ${featureId}`,
            },
          },
          503
        ),
      };
    }

    if (resilience && !resilience.consumeRateLimit(resilienceKey)) {
      return {
        ok: false,
        response: jsonResponse(
          {
            error: {
              code: "RATE_LIMITED",
              message: `Rate limit exceeded for ${featureId}`,
            },
          },
          429
        ),
      };
    }

    return {
      ok: true,
      deps,
      resilience,
      resilienceKey,
      tenantId: auth.principal.tenantId,
      actorId: auth.principal.actorId,
    };
  }

  return {
    async GET(request: Request): Promise<Response> {
      const start = performance.now();
      const gate = await runGuardAndResilience(request, "member");
      if (!gate.ok) return gate.response;

      const { deps, resilience, resilienceKey, tenantId, actorId } = gate;
      const url = new URL(request.url);
      const id = url.searchParams.get("id");
      const stream = url.searchParams.get("stream") === "1";

      try {
        if (id) {
          const item = await deps.repo.getById(featureId, tenantId, id);
          if (!item) {
            return jsonResponse(
              { error: { code: "NOT_FOUND", message: "Record not found" } },
              404
            );
          }
          const latencyMs = Number((performance.now() - start).toFixed(3));
          resilience?.recordSuccess(resilienceKey);
          return jsonResponse({
            featureId,
            contract: meta.contract,
            latencyMs,
            record: item,
          });
        }

        const records = await deps.repo.listByTenant(featureId, tenantId, 50);
        const latencyMs = Number((performance.now() - start).toFixed(3));
        resilience?.recordSuccess(resilienceKey);

        await deps.repo.recordUsageLedger({
          tenantId,
          featureId,
          operation: "list",
          units: 1,
          latencyMs,
          actorId,
          metadata: { count: records.length, stream },
        });

        if (stream) {
          const events = records.map((r) =>
            buildBatch16CloudEvent({
              featureId,
              tenantId,
              action: "snapshot",
              recordId: r.id,
              data: { status: r.status, version: r.version },
            })
          );
          return new Response(formatBatch16SseStream(events), {
            status: 200,
            headers: {
              "Content-Type": "text/event-stream; charset=utf-8",
              "Cache-Control": "no-cache, no-transform",
              Connection: "keep-alive",
            },
          });
        }

        return jsonResponse({
          featureId,
          contract: meta.contract,
          route: meta.route,
          aliasRoute: meta.aliasRoute,
          latencyMs,
          count: records.length,
          records,
        });
      } catch (err) {
        resilience?.recordFailure(resilienceKey);
        return jsonResponse(
          {
            error: {
              code: "PERSISTENCE_ERROR",
              message:
                err instanceof Error ? err.message : "Failed to query records",
            },
          },
          503
        );
      }
    },

    async POST(request: Request): Promise<Response> {
      const start = performance.now();
      const gate = await runGuardAndResilience(request, "member");
      if (!gate.ok) return gate.response;

      const { deps, resilience, resilienceKey, tenantId, actorId } = gate;
      let rawBody: unknown;
      try {
        rawBody = await request.json();
      } catch {
        return jsonResponse(
          {
            error: {
              code: "INVALID_JSON",
              message: "Request body must be valid JSON",
            },
          },
          400
        );
      }

      let signingSecret: string;
      try {
        signingSecret = resolveSigningSecret(deps);
      } catch (err) {
        return jsonResponse(
          {
            error: {
              code: "MISSING_SIGNING_SECRET",
              message:
                err instanceof Error
                  ? err.message
                  : "Signing secret is not configured",
            },
          },
          500
        );
      }

      const evaluated = evaluateFeatureCreate(
        featureId,
        rawBody,
        tenantId,
        actorId,
        signingSecret
      );
      if (!evaluated.ok) {
        return jsonResponse(
          { error: { code: evaluated.code, message: evaluated.message } },
          evaluated.status
        );
      }

      const idempotencyKey = request.headers.get("idempotency-key")?.trim() || evaluated.idempotencyKey;
      try {
        const auditChecksum = canonicalChecksum({
          featureId,
          tenantId,
          idempotencyKey,
          status: evaluated.status,
          payloadJson: evaluated.payloadJson,
        });

        const { record, replayed } = await deps.repo.createIdempotent(
          featureId,
          {
            tenantId,
            idempotencyKey,
            status: evaluated.status,
            payloadJson: evaluated.payloadJson,
            auditChecksum,
          }
        );

        const latencyMs = Number((performance.now() - start).toFixed(3));
        resilience?.recordSuccess(resilienceKey);

        await deps.repo.recordUsageLedger({
          tenantId,
          featureId,
          operation: "create",
          units: replayed ? 0 : 1,
          latencyMs,
          actorId,
          metadata: { recordId: record.id, replayed, ...evaluated.slaSummary },
        });

        const cloudEvent = buildBatch16CloudEvent({
          featureId,
          tenantId,
          action: replayed ? "replayed" : "created",
          recordId: record.id,
          data: evaluated.slaSummary,
        });

        return jsonResponse(
          {
            featureId,
            contract: meta.contract,
            replayed,
            latencyMs,
            record,
            cloudEvent,
          },
          replayed ? 200 : 201
        );
      } catch (err) {
        resilience?.recordFailure(resilienceKey);
        return jsonResponse(
          {
            error: {
              code: "PERSISTENCE_ERROR",
              message:
                err instanceof Error ? err.message : "Failed to persist record",
            },
          },
          503
        );
      }
    },

    async PATCH(request: Request): Promise<Response> {
      const start = performance.now();
      const gate = await runGuardAndResilience(request, "member");
      if (!gate.ok) return gate.response;

      const { deps, resilience, resilienceKey, tenantId, actorId } = gate;
      let rawBody: unknown;
      try {
        rawBody = await request.json();
      } catch {
        return jsonResponse(
          {
            error: {
              code: "INVALID_JSON",
              message: "Request body must be valid JSON",
            },
          },
          400
        );
      }

      const parsed = Batch16PatchSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message:
                parsed.error.issues[0]?.message ?? "Invalid PATCH payload",
            },
          },
          400
        );
      }

      try {
        const existing = await deps.repo.getById(
          featureId,
          tenantId,
          parsed.data.id
        );
        if (!existing) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: "Record not found" } },
            404
          );
        }

        const nextPayload = parsed.data.notes
          ? { ...existing.payloadJson, operatorNotes: parsed.data.notes }
          : existing.payloadJson;

        const auditChecksum = canonicalChecksum({
          featureId,
          tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          status: parsed.data.status ?? existing.status,
          payloadJson: nextPayload,
        });

        const updated = await deps.repo.updateOptimistic(featureId, {
          tenantId,
          id: parsed.data.id,
          expectedVersion: parsed.data.expectedVersion,
          status: parsed.data.status,
          payloadJson: nextPayload,
          auditChecksum,
        });

        if (updated.kind === "not_found") {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: "Record not found" } },
            404
          );
        }
        if (updated.kind === "conflict") {
          return jsonResponse(
            {
              error: {
                code: "VERSION_CONFLICT",
                message: `Optimistic lock conflict: current version is ${updated.currentVersion}`,
              },
              currentVersion: updated.currentVersion,
            },
            409
          );
        }

        const latencyMs = Number((performance.now() - start).toFixed(3));
        resilience?.recordSuccess(resilienceKey);

        await deps.repo.recordUsageLedger({
          tenantId,
          featureId,
          operation: "update",
          units: 1,
          latencyMs,
          actorId,
          metadata: {
            recordId: updated.record.id,
            version: updated.record.version,
          },
        });

        return jsonResponse({
          featureId,
          contract: meta.contract,
          latencyMs,
          record: updated.record,
        });
      } catch (err) {
        resilience?.recordFailure(resilienceKey);
        return jsonResponse(
          {
            error: {
              code: "PERSISTENCE_ERROR",
              message:
                err instanceof Error ? err.message : "Failed to update record",
            },
          },
          503
        );
      }
    },

    async DELETE(request: Request): Promise<Response> {
      const start = performance.now();
      const gate = await runGuardAndResilience(request, "admin");
      if (!gate.ok) return gate.response;

      const { deps, resilience, resilienceKey, tenantId, actorId } = gate;
      const url = new URL(request.url);
      const id = url.searchParams.get("id");
      if (!id) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Missing required id query parameter",
            },
          },
          400
        );
      }

      try {
        const deleted = await deps.repo.deleteById(featureId, tenantId, id);
        if (!deleted) {
          return jsonResponse(
            { error: { code: "NOT_FOUND", message: "Record not found" } },
            404
          );
        }
        const latencyMs = Number((performance.now() - start).toFixed(3));
        resilience?.recordSuccess(resilienceKey);

        await deps.repo.recordUsageLedger({
          tenantId,
          featureId,
          operation: "delete",
          units: 1,
          latencyMs,
          actorId,
          metadata: { recordId: id },
        });

        return jsonResponse({
          featureId,
          contract: meta.contract,
          deleted: true,
          id,
          latencyMs,
        });
      } catch (err) {
        resilience?.recordFailure(resilienceKey);
        return jsonResponse(
          {
            error: {
              code: "PERSISTENCE_ERROR",
              message:
                err instanceof Error ? err.message : "Failed to delete record",
            },
          },
          503
        );
      }
    },
  };
}
