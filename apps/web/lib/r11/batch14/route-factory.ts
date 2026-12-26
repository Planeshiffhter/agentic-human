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
  BATCH14_FEATURE_META,
  Batch14PatchSchema,
  type Batch14ResilienceController,
  buildBatch14CloudEvent,
  evaluateAiProvenance,
  evaluateFormalVerification,
  evaluateGitFabricAdapter,
  evaluateRebacPathPolicy,
  evaluateSweBenchHarness,
  F66CreateSchema,
  F67CreateSchema,
  F68CreateSchema,
  F69CreateSchema,
  F70CreateSchema,
  formatBatch14SseStream,
  type Batch14FeatureId,
} from "./domain";
import { PgBatch14Repository } from "./repository";

export interface Batch14RouteDeps {
  readonly repo: PgBatch14Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret?: string;
  readonly resilience?: Batch14ResilienceController;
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

async function getDefaultDeps(): Promise<Batch14RouteDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch14Repository(db),
    authLookup: createPgAuthLookup(db),
  };
}

function resolveSigningSecret(deps: Batch14RouteDeps): string {
  return deps.signingSecret ?? getValidatedSigningSecret();
}

async function evaluateFeatureCreate(
  featureId: Batch14FeatureId,
  rawBody: unknown,
  tenantId: string,
  signingSecret: string,
  signal: AbortSignal
): Promise<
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
    }> {
  try {
    switch (featureId) {
      case "R11-F66": {
        const parsed = F66CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F66 payload",
          };
        }
        const result = await evaluateFormalVerification(parsed.data, tenantId, signal);
        return {
          ok: true,
          idempotencyKey: canonicalChecksum(parsed.data),
          status: result.verdict,
          payloadJson: result,
          slaSummary: { verdict: result.verdict, cases: result.cases, proofArtifactSha256: result.proofArtifactSha256 },
        };
      }
      case "R11-F67": {
        const parsed = F67CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F67 payload",
          };
        }
        const evalResult = evaluateSweBenchHarness(parsed.data, tenantId);
        if (!evalResult.leakageFree) {
          return {
            ok: false,
            status: 400,
            code: "BENCHMARK_LEAKAGE_DETECTED",
            message:
              "SWE-Bench eval commit date must be strictly after modelCutoffDate to prevent contamination",
          };
        }
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f67-${parsed.data.modelId}-${evalResult.benchmarkDigestSha256.slice(0, 12)}`,
          status: "completed",
          payloadJson: {
            repoSlug: parsed.data.repoSlug,
            modelId: parsed.data.modelId,
            modelCutoffDate: parsed.data.modelCutoffDate,
            evalCommitDate: parsed.data.evalCommitDate,
            tasksTotal: parsed.data.tasksTotal,
            tasksResolved: parsed.data.tasksResolved,
            weeklyScheduleEnabled: parsed.data.weeklyScheduleEnabled,
            ...evalResult,
          },
          slaSummary: {
            resolveRatePct: evalResult.resolveRatePct,
            leakageFree: evalResult.leakageFree,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F68": {
        const parsed = F68CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F68 payload",
          };
        }
        const evalResult = evaluateGitFabricAdapter(
          parsed.data,
          tenantId,
          signingSecret
        );
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f68-${parsed.data.provider}-${evalResult.parityDigestSha256.slice(0, 12)}`,
          status: evalResult.slaCompliant ? "active" : "paused",
          payloadJson: {
            provider: parsed.data.provider,
            repoSlug: parsed.data.repoSlug,
            supportedCapabilities: parsed.data.supportedCapabilities,
            contractTestsPassed: parsed.data.contractTestsPassed,
            parityScorePct: evalResult.parityScorePct,
            encryptedScopedToken: evalResult.encryptedScopedToken,
            parityDigestSha256: evalResult.parityDigestSha256,
            slaCompliant: evalResult.slaCompliant,
          },
          slaSummary: {
            provider: parsed.data.provider,
            parityScorePct: evalResult.parityScorePct,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F69": {
        const parsed = F69CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F69 payload",
          };
        }
        const evalResult = evaluateAiProvenance(
          parsed.data,
          tenantId,
          signingSecret
        );
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f69-${parsed.data.commitSha.slice(0, 10)}-${evalResult.slsaAttestationHmac.slice(0, 12)}`,
          status: "completed",
          payloadJson: {
            repoSlug: parsed.data.repoSlug,
            prNumber: parsed.data.prNumber,
            commitSha: parsed.data.commitSha,
            modelId: parsed.data.modelId,
            aiLinesAdded: parsed.data.aiLinesAdded,
            humanLinesAdded: parsed.data.humanLinesAdded,
            slsaLevel: parsed.data.slsaLevel,
            sbomDependenciesCount: parsed.data.sbomDependenciesCount,
            ...evalResult,
          },
          slaSummary: {
            aiSharePct: evalResult.aiSharePct,
            slsaLevel: parsed.data.slsaLevel,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F70": {
        const parsed = F70CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F70 payload",
          };
        }
        const evalResult = evaluateRebacPathPolicy(
          parsed.data,
          tenantId,
          signingSecret
        );
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f70-${evalResult.decisionSealHmac.slice(0, 16)}`,
          status: evalResult.decision === "allow" ? "active" : "paused",
          payloadJson: {
            repoSlug: parsed.data.repoSlug,
            branch: parsed.data.branch,
            requestedPath: parsed.data.requestedPath,
            toolName: parsed.data.toolName,
            deniedPathPrefixes: parsed.data.deniedPathPrefixes,
            deniedTools: parsed.data.deniedTools,
            policyEvalLatencyMs: parsed.data.policyEvalLatencyMs,
            ...evalResult,
          },
          slaSummary: {
            decision: evalResult.decision,
            symlinkTraversalDetected: evalResult.symlinkTraversalDetected,
            policyEvalLatencyMs: parsed.data.policyEvalLatencyMs,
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

export function createBatch14RouteHandlers(
  featureId: Batch14FeatureId,
  injectedDeps?: Batch14RouteDeps
) {
  if (injectedDeps) return makeHandlers(featureId, injectedDeps);
  return withR11Runtime(featureId, makeHandlers(featureId));
}

function makeHandlers(featureId: Batch14FeatureId, injectedDeps?: Batch14RouteDeps) {
  const meta = BATCH14_FEATURE_META[featureId];
  const immutable = featureId === "R11-F66";
  const resolveDeps = async (): Promise<Batch14RouteDeps> =>
    injectedDeps ?? getDefaultDeps();

  async function runGuardAndResilience(
    request: Request,
    requiredRole: R11Role
  ): Promise<
    | {
        readonly ok: true;
        readonly deps: Batch14RouteDeps;
        readonly resilience: Batch14ResilienceController | undefined;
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
      const gate = await runGuardAndResilience(request, immutable ? "member" : "viewer");
      if (!gate.ok) return gate.response;

      const { deps, resilience, resilienceKey, tenantId, actorId } = gate;
      try {
        const url = new URL(request.url);
        const limit = Number(url.searchParams.get("limit") ?? "50");
        if (!Number.isInteger(limit) || limit < 1 || limit > 200) return jsonResponse({ error: "INVALID_LIMIT" }, 400);
        const records = await deps.repo.listByTenant(featureId, tenantId, limit);
        if (immutable && records.some(record => record.auditChecksum !== canonicalChecksum({
          featureId, tenantId, idempotencyKey: record.idempotencyKey, payloadJson: record.payloadJson,
        }) || record.status !== record.payloadJson.verdict)) return jsonResponse({ error: "CORRUPT_RECEIPT" }, 409);
        const latencyMs = Number((performance.now() - start).toFixed(3));
        resilience?.recordSuccess(resilienceKey);

        await deps.repo.recordUsageLedger({
          tenantId,
          featureId,
          operation: "list",
          units: immutable ? 0 : 1,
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
            buildBatch14CloudEvent({
              featureId,
              tenantId,
              action: "snapshot",
              recordId: rec.id,
              data: { status: rec.status, version: rec.version },
            })
          );
          const body = formatBatch14SseStream(
            events.length > 0
              ? events
              : [
                  buildBatch14CloudEvent({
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
        if (immutable) {
          if (!request.headers.get("idempotency-key")?.trim()) return jsonResponse({ error: "MISSING_KEY" }, 400);
          const reader = request.body?.getReader();
          if (!reader) return jsonResponse({ error: "EMPTY_CONTRACT" }, 400);
          const chunks: Uint8Array[] = [];
          let size = 0;
          const timer = setTimeout(() => { void reader.cancel().catch(() => undefined); }, 3000);
          const deadline = performance.now() + 3000;
          try {
            for (;;) {
              const part = await reader.read();
              if (performance.now() >= deadline) return jsonResponse({ error: "UPLOAD_TIMEOUT" }, 408);
              if (part.done) break;
              size += part.value.length;
              if (size > 32768) {
                void reader.cancel().catch(() => undefined);
                return jsonResponse({ error: "CONTRACT_TOO_LARGE" }, 413);
              }
              chunks.push(part.value);
            }
            rawBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } finally {
            clearTimeout(timer);
            reader.releaseLock();
          }
        } else rawBody = await request.json();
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

      const secret = resolveSigningSecret(deps);
      const evaluated = await evaluateFeatureCreate(featureId, rawBody, tenantId, secret, request.signal);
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
        if (immutable && replayed && (record.status !== record.payloadJson.verdict ||
            canonicalChecksum(record.payloadJson.contract ?? null) !== canonicalChecksum(evaluated.payloadJson.contract) ||
            record.auditChecksum !== canonicalChecksum({ featureId, tenantId, idempotencyKey, payloadJson: record.payloadJson }))) {
          return jsonResponse({ error: "IDEMPOTENCY_CONFLICT" }, 409);
        }
        const summary = immutable ? {
          verdict: record.status, cases: record.payloadJson.cases,
          proofArtifactSha256: record.payloadJson.proofArtifactSha256,
        } : evaluated.slaSummary;
        const latencyMs = Number((performance.now() - start).toFixed(3));
        resilience?.recordSuccess(resilienceKey);

        await deps.repo.recordUsageLedger({
          tenantId,
          featureId,
          operation: "create",
          units: replayed ? 0 : 1,
          latencyMs,
          actorId,
          metadata: { recordId: record.id, replayed, ...summary },
        });

        const cloudEvent = buildBatch14CloudEvent({
          featureId,
          tenantId,
          action: replayed ? "replayed" : "created",
          recordId: record.id,
          data: summary,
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
      if (immutable) return jsonResponse({ error: "IMMUTABLE_RECEIPT" }, 405);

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

      const parsed = Batch14PatchSchema.safeParse(rawBody);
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
      if (immutable) return jsonResponse({ error: "IMMUTABLE_RECEIPT" }, 405);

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
