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
  BATCH15_FEATURE_META,
  Batch15PatchSchema,
  type Batch15ResilienceController,
  buildBatch15CloudEvent,
  evaluateChatSwarmBridge,
  evaluateDepMigrationSwarm,
  evaluateOncallTriage,
  evaluatePlaneEpicSync,
  evaluateVisualE2e,
  F71CreateSchema,
  F72CreateSchema,
  F73CreateSchema,
  F74CreateSchema,
  F75CreateSchema,
  formatBatch15SseStream,
  type Batch15FeatureId,
} from "./domain";
import { PgBatch15Repository } from "./repository";

export interface Batch15RouteDeps {
  readonly repo: PgBatch15Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret?: string;
  readonly resilience?: Batch15ResilienceController;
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

async function getDefaultDeps(): Promise<Batch15RouteDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch15Repository(db),
    authLookup: createPgAuthLookup(db),
  };
}

function resolveSigningSecret(deps: Batch15RouteDeps): string {
  return deps.signingSecret ?? getValidatedSigningSecret();
}

function evaluateFeatureCreate(
  featureId: Batch15FeatureId,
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
      case "R11-F71": {
        const parsed = F71CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F71 payload",
          };
        }
        const evalResult = evaluateDepMigrationSwarm(parsed.data, tenantId);
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f71-${parsed.data.packageName}-${evalResult.lockfileDigestSha256.slice(0, 12)}`,
          status: evalResult.slaCompliant ? "completed" : "active",
          payloadJson: {
            repoSlug: parsed.data.repoSlug,
            ecosystem: parsed.data.ecosystem,
            packageName: parsed.data.packageName,
            fromVersion: parsed.data.fromVersion,
            toVersion: parsed.data.toVersion,
            cveIds: parsed.data.cveIds,
            breakingChange: parsed.data.breakingChange,
            stagedCanaryPr: parsed.data.stagedCanaryPr,
            lockfileDiffVerified: parsed.data.lockfileDiffVerified,
            greenUpgradePrRatePct: parsed.data.greenUpgradePrRatePct,
            ...evalResult,
          },
          slaSummary: {
            canaryRequired: evalResult.canaryRequired,
            greenUpgradePrRatePct: parsed.data.greenUpgradePrRatePct,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F72": {
        const parsed = F72CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F72 payload",
          };
        }
        const evalResult = evaluateChatSwarmBridge(
          parsed.data,
          tenantId,
          signingSecret
        );
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f72-${parsed.data.channelId}-${parsed.data.messageId}`,
          status: evalResult.slaCompliant ? "completed" : "active",
          payloadJson: {
            channelId: parsed.data.channelId,
            messageId: parsed.data.messageId,
            promptText: parsed.data.promptText,
            inheritedAclRoles: parsed.data.inheritedAclRoles,
            spawnLatencyMs: parsed.data.spawnLatencyMs,
            autoSpecClarifierApplied: parsed.data.autoSpecClarifierApplied,
            ...evalResult,
          },
          slaSummary: {
            spawnLatencyMs: parsed.data.spawnLatencyMs,
            clarifierTriggered: evalResult.clarifierTriggered,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F73": {
        const parsed = F73CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F73 payload",
          };
        }
        const evalResult = evaluatePlaneEpicSync(
          parsed.data,
          tenantId,
          signingSecret
        );
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f73-${parsed.data.epicId}-seq${parsed.data.webhookSequence}`,
          status: evalResult.slaCompliant ? "active" : "paused",
          payloadJson: {
            planeProjectId: parsed.data.planeProjectId,
            epicId: parsed.data.epicId,
            swarmRunId: parsed.data.swarmRunId,
            direction: parsed.data.direction,
            syncLatencyMs: parsed.data.syncLatencyMs,
            webhookSequence: parsed.data.webhookSequence,
            lastReconciledSequence: parsed.data.lastReconciledSequence,
            reconcileCronEnabled: parsed.data.reconcileCronEnabled,
            ...evalResult,
          },
          slaSummary: {
            syncLatencyMs: parsed.data.syncLatencyMs,
            webhookGapDetected: evalResult.webhookGapDetected,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F74": {
        const parsed = F74CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F74 payload",
          };
        }
        if (parsed.data.autoDeployRequested) {
          return {
            ok: false,
            status: 400,
            code: "AUTO_DEPLOY_FORBIDDEN",
            message:
              "R11-F74 on-call triage enforces draft-PR only mode; auto-deploy is forbidden",
          };
        }
        const evalResult = evaluateOncallTriage(
          parsed.data,
          tenantId,
          signingSecret
        );
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f74-${evalResult.stackHashSha256.slice(0, 16)}`,
          status: evalResult.slaCompliant ? "completed" : "active",
          payloadJson: {
            alertSource: parsed.data.alertSource,
            serviceName: parsed.data.serviceName,
            draftPrOnly: parsed.data.draftPrOnly,
            triageLatencyMs: parsed.data.triageLatencyMs,
            duplicateAlertCount: parsed.data.duplicateAlertCount,
            ...evalResult,
          },
          slaSummary: {
            alertStormDeduped: evalResult.alertStormDeduped,
            autoDeployBlocked: evalResult.autoDeployBlocked,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F75": {
        const parsed = F75CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F75 payload",
          };
        }
        const evalResult = evaluateVisualE2e(
          parsed.data,
          tenantId,
          signingSecret
        );
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f75-${evalResult.snapshotDigestSha256.slice(0, 16)}`,
          status: evalResult.slaCompliant ? "completed" : "active",
          payloadJson: {
            previewUrl: parsed.data.previewUrl,
            routePath: parsed.data.routePath,
            selectorStrategy: parsed.data.selectorStrategy,
            uiBugCatchRatePct: parsed.data.uiBugCatchRatePct,
            assertionsPassed: parsed.data.assertionsPassed,
            assertionsTotal: parsed.data.assertionsTotal,
            visualDiffScorePct: parsed.data.visualDiffScorePct,
            ...evalResult,
          },
          slaSummary: {
            assertionPassRatePct: evalResult.assertionPassRatePct,
            flakySelectorAvoided: evalResult.flakySelectorAvoided,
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

export function createBatch15Handlers(
  featureId: Batch15FeatureId,
  injectedDeps?: Batch15RouteDeps
) {
  if (injectedDeps) return makeHandlers(featureId, injectedDeps);
  return withR11Runtime(featureId, makeHandlers(featureId));
}

function makeHandlers(featureId: Batch15FeatureId, injectedDeps?: Batch15RouteDeps) {
  const meta = BATCH15_FEATURE_META[featureId];

  async function runGuardAndResilience(
    request: Request,
    minRole: R11Role
  ): Promise<
    | {
        readonly ok: true;
        readonly deps: Batch15RouteDeps;
        readonly resilience: Batch15ResilienceController | undefined;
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
            buildBatch15CloudEvent({
              featureId,
              tenantId,
              action: "snapshot",
              recordId: r.id,
              data: { status: r.status, version: r.version },
            })
          );
          return new Response(formatBatch15SseStream(events), {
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

        const cloudEvent = buildBatch15CloudEvent({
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

      const parsed = Batch15PatchSchema.safeParse(rawBody);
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
