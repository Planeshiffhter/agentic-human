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
  BATCH12_FEATURE_META,
  Batch12PatchSchema,
  type Batch12ResilienceController,
  buildBatch12CloudEvent,
  evaluateAstConflictResolver,
  evaluateCrossRepoRefactor,
  evaluateEgressFirewall,
  evaluateSovereignK8sRunner,
  evaluateStackedPrQueue,
  F56CreateSchema,
  F57CreateSchema,
  F58CreateSchema,
  F59CreateSchema,
  F60CreateSchema,
  formatBatch12SseStream,
  type Batch12FeatureId,
} from "./domain";
import { PgBatch12Repository } from "./repository";

export interface Batch12RouteDeps {
  readonly repo: PgBatch12Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret?: string;
  readonly resilience?: Batch12ResilienceController;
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

async function getDefaultDeps(): Promise<Batch12RouteDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch12Repository(db),
    authLookup: createPgAuthLookup(db),
  };
}

function resolveSigningSecret(deps: Batch12RouteDeps): string {
  return deps.signingSecret ?? getValidatedSigningSecret();
}

function evaluateFeatureCreate(
  featureId: Batch12FeatureId,
  rawBody: unknown,
  tenantId: string,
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
      case "R11-F56": {
        const parsed = F56CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F56 payload",
          };
        }
        const evalResult = evaluateEgressFirewall(
          parsed.data,
          tenantId,
          signingSecret
        );
        if (evalResult.dlpBlocked) {
          return {
            ok: false,
            status: 400,
            code: "DLP_EXFILTRATION_BLOCKED",
            message:
              "Outbound payload matched R38 DLP exfiltration policy and was blocked",
          };
        }
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f56-${parsed.data.sandboxId}-${evalResult.policyDigest.slice(0, 12)}`,
          status: "active",
          payloadJson: {
            sandboxId: parsed.data.sandboxId,
            allowedDomains: parsed.data.allowedDomains,
            mtlsCertPemFingerprint: parsed.data.mtlsCertPemFingerprint,
            ...evalResult,
          },
          slaSummary: {
            unapprovedBlockRatePct: evalResult.unapprovedBlockRatePct,
            blockedCount: evalResult.blockedDestinations.length,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F57": {
        const parsed = F57CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F57 payload",
          };
        }
        const evalResult = evaluateSovereignK8sRunner(
          parsed.data,
          tenantId,
          signingSecret
        );
        if (!evalResult.slaCompliant) {
          return {
            ok: false,
            status: 400,
            code: "AIR_GAP_VIOLATION",
            message:
              "Sovereign runner requires a local/RFC1918 model endpoint and 0 external egress rules",
          };
        }
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f57-${parsed.data.clusterName}-${evalResult.manifestSha256.slice(0, 12)}`,
          status: "active",
          payloadJson: {
            clusterName: parsed.data.clusterName,
            helmChartVersion: parsed.data.helmChartVersion,
            modelRuntime: parsed.data.modelRuntime,
            localModelEndpoint: parsed.data.localModelEndpoint,
            nestedVirtAvailable: parsed.data.nestedVirtAvailable,
            ...evalResult,
          },
          slaSummary: {
            effectiveRuntimeClass: evalResult.effectiveRuntimeClass,
            airGapPassRatePct: evalResult.airGapPassRatePct,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F58": {
        const parsed = F58CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F58 payload",
          };
        }
        const evalResult = evaluateAstConflictResolver(parsed.data, tenantId);
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f58-${evalResult.deterministicAstDigest.slice(0, 16)}`,
          status: evalResult.mergeGateReady ? "completed" : "active",
          payloadJson: {
            repoSlug: parsed.data.repoSlug,
            filePath: parsed.data.filePath,
            language: parsed.data.language,
            testsReRunPassed: parsed.data.testsReRunPassed,
            ...evalResult,
          },
          slaSummary: {
            autoResolvedPct: evalResult.autoResolvedPct,
            mandatoryTestRerun: evalResult.mandatoryTestRerun,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F59": {
        const parsed = F59CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F59 payload",
          };
        }
        const evalResult = evaluateStackedPrQueue(
          parsed.data,
          tenantId,
          signingSecret
        );
        if (evalResult.unsignedCommitIds.length > 0) {
          return {
            ok: false,
            status: 400,
            code: "UNSIGNED_COMMIT_REJECTED",
            message: `Unsigned commits rejected by GPG/SSH policy: ${evalResult.unsignedCommitIds.join(", ")}`,
          };
        }
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f59-${evalResult.queueReceiptHmac.slice(0, 16)}`,
          status: "active",
          payloadJson: {
            repoSlug: parsed.data.repoSlug,
            baseBranch: parsed.data.baseBranch,
            signedCommitsRequired: parsed.data.signedCommitsRequired,
            ...evalResult,
          },
          slaSummary: {
            maxSliceLoc: evalResult.maxSliceLoc,
            stackDepth: evalResult.stackOrder.length,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F60": {
        const parsed = F60CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F60 payload",
          };
        }
        const evalResult = evaluateCrossRepoRefactor(
          parsed.data,
          tenantId,
          signingSecret
        );
        if (evalResult.unauthorizedRepos.length > 0) {
          return {
            ok: false,
            status: 400,
            code: "CROSS_REPO_R22_DENIED",
            message: `Missing R22 cross-repo authorization for: ${evalResult.unauthorizedRepos.join(", ")}`,
          };
        }
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f60-${evalResult.planChecksum.slice(0, 16)}`,
          status: "active",
          payloadJson: {
            refactorPlanName: parsed.data.refactorPlanName,
            contractVersion: parsed.data.contractVersion,
            breakingChange: parsed.data.breakingChange,
            r16FeatureFlagGuard: evalResult.r16FeatureFlagGuard,
            orderedWaves: evalResult.orderedWaves,
            syncedMultiPrPct: evalResult.syncedMultiPrPct,
            slaCompliant: evalResult.slaCompliant,
            encryptedContractManifest: evalResult.encryptedContractManifest,
            planChecksum: evalResult.planChecksum,
          },
          slaSummary: {
            syncedMultiPrPct: evalResult.syncedMultiPrPct,
            repoCount: evalResult.orderedWaves.length,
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
      message: err instanceof Error ? err.message : "Domain invariant failed",
    };
  }
}

export function createBatch12RouteHandlers(
  featureId: Batch12FeatureId,
  injectedDeps?: Batch12RouteDeps
) {
  if (injectedDeps) return makeHandlers(featureId, injectedDeps);
  return withR11Runtime(featureId, makeHandlers(featureId));
}

function makeHandlers(featureId: Batch12FeatureId, injectedDeps?: Batch12RouteDeps) {
  const meta = BATCH12_FEATURE_META[featureId];
  const resolveDeps = async (): Promise<Batch12RouteDeps> => injectedDeps ?? getDefaultDeps();

  async function runGuardAndResilience(
    request: Request,
    requiredRole: R11Role
  ): Promise<
    | {
        readonly ok: true;
        readonly deps: Batch12RouteDeps;
        readonly resilience: Batch12ResilienceController | undefined;
        readonly resilienceKey: string;
        readonly tenantId: string;
        readonly actorId: string;
      }
    | { readonly ok: false; readonly response: Response }
  > {
    const deps = await resolveDeps();
    const url = new URL(request.url);
    const targetTenantId =
      url.searchParams.get("tenantId") ??
      request.headers.get("x-workspace-id") ??
      undefined;

    const auth = await enforceR11AuthGuard(request, {
      requiredRole,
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
      const gate = await runGuardAndResilience(request, "viewer");
      if (!gate.ok) return gate.response;

      const { deps, resilience, resilienceKey, tenantId, actorId } = gate;
      try {
        const url = new URL(request.url);
        const limit = Number(url.searchParams.get("limit") ?? "50");
        const records = await deps.repo.listByTenant(featureId, tenantId, limit);
        const latencyMs = Number((performance.now() - start).toFixed(3));
        resilience?.recordSuccess(resilienceKey);

        await deps.repo.recordUsageLedger({
          tenantId,
          featureId,
          operation: "list",
          units: 1,
          latencyMs,
          actorId,
          metadata: { count: records.length },
        });

        const accept = request.headers.get("accept") ?? "";
        if (
          url.searchParams.get("stream") === "sse" ||
          accept.includes("text/event-stream")
        ) {
          const events = records.map((rec) =>
            buildBatch12CloudEvent({
              featureId,
              tenantId,
              action: "snapshot",
              recordId: rec.id,
              data: { status: rec.status, version: rec.version },
            })
          );
          const body = formatBatch12SseStream(
            events.length > 0
              ? events
              : [
                  buildBatch12CloudEvent({
                    featureId,
                    tenantId,
                    action: "heartbeat",
                    recordId: "stream",
                    data: { count: 0 },
                  }),
                ]
          );
          return new Response(body, {
            status: 200,
            headers: {
              "Content-Type": "text/event-stream; charset=utf-8",
              "Cache-Control": "no-store",
            },
          });
        }

        return jsonResponse({
          featureId,
          contract: meta.contract,
          tenantId,
          latencyMs,
          records,
        });
      } catch (err) {
        resilience?.recordFailure(resilienceKey);
        return jsonResponse(
          {
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : "Database error",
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
          { error: { code: "INVALID_JSON", message: "Request body must be valid JSON" } },
          400
        );
      }

      const secret = resolveSigningSecret(deps);
      const evaluated = evaluateFeatureCreate(featureId, rawBody, tenantId, secret);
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
          payloadJson: evaluated.payloadJson,
        });
        const { record, replayed } = await deps.repo.createIdempotent(featureId, {
          tenantId,
          idempotencyKey,
          status: evaluated.status,
          payloadJson: evaluated.payloadJson,
          auditChecksum,
        });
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

        const cloudEvent = buildBatch12CloudEvent({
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
              message: err instanceof Error ? err.message : "Failed to persist record",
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
          { error: { code: "INVALID_JSON", message: "Request body must be valid JSON" } },
          400
        );
      }

      const parsed = Batch12PatchSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: parsed.error.issues[0]?.message ?? "Invalid PATCH payload",
            },
          },
          400
        );
      }

      try {
        const existing = await deps.repo.getById(featureId, tenantId, parsed.data.id);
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
          metadata: { recordId: updated.record.id, version: updated.record.version },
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
              message: err instanceof Error ? err.message : "Failed to update record",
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
          { error: { code: "VALIDATION_ERROR", message: "Missing required id query parameter" } },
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
              message: err instanceof Error ? err.message : "Failed to delete record",
            },
          },
          503
        );
      }
    },
  };
}
