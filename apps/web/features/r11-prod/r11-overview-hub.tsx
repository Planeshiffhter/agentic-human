"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { R11_PRODUCTION_CATALOG, type R11CatalogEntry } from "@/lib/r11/catalog";

import { parseWithFallback } from "@multica/core/api/schema";
import { z } from "zod";

const HealthSchema = z.object({
  status: z.enum(["healthy", "degraded"]),
  database: z.object({
    status: z.enum(["connected", "unavailable"]),
    probeLatencyMs: z.number().nonnegative(),
    error: z.string().optional(),
  }),
  installedIds: z.array(z.string()).default([]),
  batchesRegistered: z.number().int().nonnegative(),
  featuresTotal: z.number().int().nonnegative(),
  checkedAt: z.iso.datetime(),
});

type HealthPayload = z.infer<typeof HealthSchema>;

export function R11OverviewHub({ workspaceSlug }: { readonly workspaceSlug: string }) {
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [loadingHealth, setLoadingHealth] = useState(true);
  const [query, setQuery] = useState("");
  const [selectedBatch, setSelectedBatch] = useState<number | "all">("all");

  const loadHealth = useCallback(async () => {
    setLoadingHealth(true);
    try {
      const res = await fetch("/api/v2/r11/health", {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      const data = parseWithFallback<HealthPayload | null>(
        await res.json(), HealthSchema, null, { endpoint: "/api/v2/r11/health" }
      );
      if (!data || (data.status === "healthy" && (!res.ok || data.database.status !== "connected"))) {
        throw new Error("Invalid health response");
      }
      setHealth(data);
    } catch {
      setHealth({
        status: "degraded",
        database: { status: "unavailable", probeLatencyMs: 0, error: "Network probe failed" },
        installedIds: [],
        batchesRegistered: 16,
        featuresTotal: R11_PRODUCTION_CATALOG.length,
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setLoadingHealth(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  const filtered = useMemo<readonly R11CatalogEntry[]>(() => {
    const q = query.trim().toLowerCase();
    return R11_PRODUCTION_CATALOG.filter((item) => {
      if (selectedBatch !== "all" && item.batch !== selectedBatch) return false;
      if (!q) return true;
      return (
        item.featureId.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.contract.toLowerCase().includes(q) ||
        item.restPath.toLowerCase().includes(q)
      );
    });
  }, [query, selectedBatch]);

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 pb-12">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">
            R11 Production Control Plane (R11-F01–R11-F80)
          </h1>
          <p className="text-sm text-muted-foreground">
            The health check measures database connectivity. Each feature requires its own deployed route.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            data-testid="r11-overview-health-badge"
            className="rounded-full border px-3 py-1 text-xs font-medium"
          >
            {loadingHealth
              ? "Probing DB..."
              : health?.status === "healthy"
                ? `Healthy (DB ${health.database.probeLatencyMs}ms)`
                : "Degraded (DB Unavailable)"}
          </span>
          <button
            type="button"
            onClick={() => void loadHealth()}
            className="rounded-md border px-3 py-1 text-xs font-medium"
          >
            Re-check Health
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border p-4">
          <div className="text-xs text-muted-foreground">Catalog entries</div>
          <div className="mt-1 text-2xl font-semibold">{R11_PRODUCTION_CATALOG.length} / 80</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            16 batches across two roadmaps
          </div>
        </div>
        <div className="rounded-lg border p-4">
          <div className="text-xs text-muted-foreground">PostgreSQL Connectivity</div>
          <div className="mt-1 text-2xl font-semibold capitalize">
            {loadingHealth ? "Checking" : (health?.database.status ?? "unavailable")}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {health?.database.error ?? "Live SELECT 1 readiness probe"}
          </div>
        </div>
        <div className="rounded-lg border p-4">
          <div className="text-xs text-muted-foreground">REST & Roadmap Alias Routes</div>
          <div className="mt-1 text-2xl font-semibold">{health?.installedIds.length ?? 0} of 80 route pairs installed</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            80 /api/v2/r11/* + 80 /api/v2/agentic_human/* + /health
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label="Filter R11 features"
          placeholder="Search by R11-F01, title, contract, or route..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="min-w-64 flex-1 rounded-md border bg-background px-3 py-1.5 text-xs"
        />
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedBatch("all")}
            className={
              selectedBatch === "all"
                ? "rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
                : "rounded-md border px-2.5 py-1 text-xs font-medium"
            }
          >
            All (80)
          </button>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setSelectedBatch(b)}
              className={
                selectedBatch === b
                  ? "rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
                  : "rounded-md border px-2.5 py-1 text-xs font-medium"
              }
            >
              B{b}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {filtered.map((item) => (
          <article
            key={item.featureId}
            className="flex flex-col justify-between gap-2 rounded-lg border p-4"
          >
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold">
                  {item.featureId} • Batch {item.batch} (#{item.issueTracker})
                </span>
                <span className="rounded-full border px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                  {item.contract}
                </span>
              </div>
              <h2 className="text-sm font-semibold">{item.title}</h2>
              <p className="text-xs text-muted-foreground">{item.slaLabel}</p>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
              <code className="text-[11px] text-muted-foreground">{item.restPath}</code>
              {health?.installedIds.includes(item.featureId) ? (
                <Link
                  href={`/${workspaceSlug}/r11-prod/batch${item.batch}?feature=${item.featureId}`}
                  className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted"
                >
                  Open Batch {item.batch} Workbench
                </Link>
              ) : (
                <span className="px-2.5 py-1 text-xs text-muted-foreground">
                  {loadingHealth ? "Checking routes…" : health?.status === "healthy" ? "Not installed" : "Route status unavailable"}
                </span>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
