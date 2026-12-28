import { graphKey, queryGraph, readGraphBody } from "./graph";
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
  BATCH13_FEATURE_META,
  Batch13PatchSchema,
  type Batch13ResilienceController,
  buildBatch13CloudEvent,
  evaluateAdversarialCritic,
  evaluateCodebaseArchMap,
  evaluateDeterministicReplay,
  evaluateMutationGate,
  evaluatePrReviewRemediation,
  F61CreateSchema,
  F62CreateSchema,
  F63CreateSchema,
  F64CreateSchema,
  F65CreateSchema,
  formatBatch13SseStream,
  type Batch13FeatureId,
} from "./domain";
import { PgBatch13Repository } from "./repository";

export interface Batch13RouteDeps {
  readonly repo: PgBatch13Repository;
  readonly authLookup: AuthLookupPort;
  readonly signingSecret?: string;
  readonly resilience?: Batch13ResilienceController;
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

async function getDefaultDeps(): Promise<Batch13RouteDeps> {
  const db = await getR11PgExecutor();
  return {
    repo: new PgBatch13Repository(db),
    authLookup: createPgAuthLookup(db),
  };
}

function resolveSigningSecret(deps: Batch13RouteDeps): string {
  return deps.signingSecret ?? getValidatedSigningSecret();
}

function evaluateFeatureCreate(
  featureId: Batch13FeatureId,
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
      case "R11-F61": {
        const parsed = F61CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F61 payload",
          };
        }
        const evalResult = evaluatePrReviewRemediation(
          parsed.data,
          tenantId,
          signingSecret
        );
        if (!evalResult.reviewerR22Verified) {
          return {
            ok: false,
            status: 400,
            code: "UNVERIFIED_REVIEWER_REJECTED",
            message:
              "PR review remediation requires R22 reviewer identity verification",
          };
        }
        if (evalResult.loopGuardTriggered) {
          return {
            ok: false,
            status: 400,
            code: "MAX_AUTO_ROUNDS_EXCEEDED",
            message: `Automated remediation loop capped at ${evalResult.maxAutoRounds} rounds to prevent infinite commit loops`,
          };
        }
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f61-${parsed.data.prNumber}-r${parsed.data.roundNumber}-${evalResult.patchReceiptHmac.slice(0, 12)}`,
          status: "active",
          payloadJson: {
            repoSlug: parsed.data.repoSlug,
            prNumber: parsed.data.prNumber,
            reviewerId: parsed.data.reviewerId,
            roundNumber: parsed.data.roundNumber,
            commentToPushSec: parsed.data.commentToPushSec,
            addressedCommentIds: parsed.data.addressedCommentIds,
            ...evalResult,
          },
          slaSummary: {
            commentToPushSec: parsed.data.commentToPushSec,
            roundNumber: parsed.data.roundNumber,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F62": {
        const parsed = F62CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F62 payload",
          };
        }
        const evalResult = evaluateCodebaseArchMap(parsed.data, tenantId);
        return {
          ok: true,
          idempotencyKey: graphKey(parsed.data.repoSlug),
          status: "active",
          payloadJson: { ...parsed.data, ...evalResult },
          slaSummary: { ...evalResult, commitSha: parsed.data.commitSha },
        };
      }
      case "R11-F63": {
        const parsed = F63CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F63 payload",
          };
        }
        const evalResult = evaluateAdversarialCritic(
          parsed.data,
          tenantId,
          signingSecret
        );
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f63-pr${parsed.data.prNumber}-${evalResult.cisoSignoffHmac.slice(0, 12)}`,
          status: evalResult.mergeBlocked ? "paused" : "completed",
          payloadJson: {
            repoSlug: parsed.data.repoSlug,
            prNumber: parsed.data.prNumber,
            seededVulnCount: parsed.data.seededVulnCount,
            findings: parsed.data.findings,
            ...evalResult,
          },
          slaSummary: {
            verifiedFindingsCount: evalResult.verifiedFindingsCount,
            dismissedFalseAlarmsCount: evalResult.dismissedFalseAlarmsCount,
            vulnCatchRatePct: evalResult.vulnCatchRatePct,
            mergeBlocked: evalResult.mergeBlocked,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F64": {
        const parsed = F64CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F64 payload",
          };
        }
        const evalResult = evaluateMutationGate(parsed.data, tenantId);
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f64-${parsed.data.runner}-${evalResult.ciReportSha256.slice(0, 12)}`,
          status: evalResult.slaCompliant ? "completed" : "active",
          payloadJson: {
            repoSlug: parsed.data.repoSlug,
            runner: parsed.data.runner,
            totalMutants: parsed.data.totalMutants,
            killedMutants: parsed.data.killedMutants,
            synthesizedEdgeTests: parsed.data.synthesizedEdgeTests,
            ...evalResult,
          },
          slaSummary: {
            mutationScorePct: evalResult.mutationScorePct,
            survivingMutants: evalResult.survivingMutants,
            diffScopedOnly: evalResult.diffScopedOnly,
            slaCompliant: evalResult.slaCompliant,
          },
        };
      }
      case "R11-F65": {
        const parsed = F65CreateSchema.safeParse(rawBody);
        if (!parsed.success) {
          return {
            ok: false,
            status: 400,
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Invalid R11-F65 payload",
          };
        }
        if (!parsed.data.vcrMockRecorded) {
          return {
            ok: false,
            status: 400,
            code: "VCR_MOCK_REQUIRED",
            message:
              "Deterministic replay requires a recorded VCR mock cassette to guarantee 100% reproducibility",
          };
        }
        const evalResult = evaluateDeterministicReplay(
          parsed.data,
          tenantId,
          signingSecret
        );
        return {
          ok: true,
          idempotencyKey:
            parsed.data.idempotencyKey ??
            `f65-${parsed.data.snapshotId}-${evalResult.immutableTraceHash.slice(0, 12)}`,
          status: evalResult.slaCompliant ? "completed" : "active",
          payloadJson: {
            repoSlug: parsed.data.repoSlug,
            snapshotId: parsed.data.snapshotId,
            vcrMockRecorded: parsed.data.vcrMockRecorded,
            deterministicRerunPct: evalResult.deterministicRerunPct,
            bisectedCulpritCommit: evalResult.bisectedCulpritCommit,
            immutableTraceHash: evalResult.immutableTraceHash,
            encryptedVcrCassette: evalResult.encryptedVcrCassette,
            slaCompliant: evalResult.slaCompliant,
          },
          slaSummary: {
            deterministicRerunPct: evalResult.deterministicRerunPct,
            bisectedCulpritCommit: evalResult.bisectedCulpritCommit,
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

export function createBatch13RouteHandlers(
  featureId: Batch13FeatureId,
  injectedDeps?: Batch13RouteDeps
) {
  if (injectedDeps) return makeHandlers(featureId, injectedDeps);
  return withR11Runtime(featureId, makeHandlers(featureId));
}

function makeHandlers(featureId: Batch13FeatureId, injectedDeps?: Batch13RouteDeps) {
  const meta = BATCH13_FEATURE_META[featureId];
  const graph = featureId === "R11-F62";
  const resolveDeps = async (): Promise<Batch13RouteDeps> =>
    injectedDeps ?? getDefaultDeps();

  async function runGuardAndResilience(
    request: Request,
    requiredRole: R11Role
  ): Promise<
    | {
        readonly ok: true;
        readonly deps: Batch13RouteDeps;
        readonly resilience: Batch13ResilienceController | undefined;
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
      const gate = await runGuardAndResilience(request, graph ? "member" : "viewer");
      if (!gate.ok) return gate.response;

      const { deps, resilience, resilienceKey, tenantId, actorId } = gate;
      try {
        const url = new URL(request.url);
        if (graph && ["symbol", "repoSlug", "commitSha"].some(key => url.searchParams.has(key))) {
          return await queryGraph(url.searchParams, deps.repo, tenantId, actorId);
        }
        const limit = Number(url.searchParams.get("limit") ?? "50");
        const records = await deps.repo.listByTenant(featureId, tenantId, limit);
        const latencyMs = Number((performance.now() - start).toFixed(3));
        resilience?.recordSuccess(resilienceKey);

        await deps.repo.recordUsageLedger({
          tenantId,
          featureId,
          operation: "list",
          units: graph ? 0 : 1,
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
            buildBatch13CloudEvent({
              featureId,
              tenantId,
              action: "snapshot",
              recordId: rec.id,
              data: { status: rec.status, version: rec.version },
            })
          );
          const body = formatBatch13SseStream(
            events.length > 0
              ? events
              : [
                  buildBatch13CloudEvent({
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
      const gate = await runGuardAndResilience(request, graph ? "admin" : "member");
      if (!gate.ok) return gate.response;

      const { deps, resilience, resilienceKey, tenantId, actorId } = gate;
      let rawBody: unknown;
      try {
        rawBody = graph ? await readGraphBody(request) : await request.json();
        if (rawBody instanceof Response) return rawBody;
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
      const evaluated = evaluateFeatureCreate(featureId, rawBody, tenantId, secret);
      if (!evaluated.ok) {
        return jsonResponse(
          { error: { code: evaluated.code, message: evaluated.message } },
          evaluated.status
        );
      }

      const token = request.headers.get("idempotency-key")?.trim();
      if (graph && !token) return jsonResponse({ error: "RETRY_KEY_REQUIRED" }, 400);
      const idempotencyKey = graph ? evaluated.idempotencyKey : token || evaluated.idempotencyKey;
      if (graph) evaluated.payloadJson.retry = canonicalChecksum({ token, actorId });
      try {
        const auditChecksum = canonicalChecksum({
          featureId,
          tenantId,
          idempotencyKey,
          payloadJson: evaluated.payloadJson,
        });
        const incoming = { tenantId, idempotencyKey, status: evaluated.status, payloadJson: evaluated.payloadJson, auditChecksum };
        const prior = graph ? await deps.repo.graph(tenantId, idempotencyKey, true) : null;
        let result;
        if (prior && prior.payloadJson.retry !== evaluated.payloadJson.retry) {
          if (prior.version !== evaluated.payloadJson.expectedVersion || prior.payloadJson.commitSha === evaluated.payloadJson.commitSha) {
            return jsonResponse({ error: "STALE_SNAPSHOT" }, 409);
          }
          const update = await deps.repo.updateOptimistic(featureId, { ...incoming, id: prior.id, expectedVersion: prior.version });
          if (update.kind !== "ok") return jsonResponse({ error: "STALE_SNAPSHOT" }, 409);
          result = { record: update.record, replayed: false };
        } else {
          if (graph && !prior && evaluated.payloadJson.expectedVersion !== 0) return jsonResponse({ error: "STALE_SNAPSHOT" }, 409);
          result = await deps.repo.createIdempotent(featureId, incoming);
        }
        const { record, replayed } = result;
        if (graph && replayed && record.auditChecksum !== auditChecksum) return jsonResponse({ error: "RETRY_CONFLICT" }, 409);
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

        const cloudEvent = buildBatch13CloudEvent({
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
      if (graph) return jsonResponse({ error: "SUBMIT_VERSIONED_SNAPSHOT" }, 405);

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

      const parsed = Batch13PatchSchema.safeParse(rawBody);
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
      if (graph) return jsonResponse({ error: "SUBMIT_VERSIONED_SNAPSHOT" }, 405);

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
