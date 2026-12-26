"use client";

import { useSearchParams } from "next/navigation";
import { R11_PRODUCTION_CATALOG } from "@/lib/r11/catalog";

export function installedFeatures() {
  const ids = new Set((process.env.R11_INSTALLED_IDS ?? "").split(","));
  return R11_PRODUCTION_CATALOG.filter(({ featureId }) => ids.has(featureId));
}

export function useInstalledTabs<T extends { readonly endpoint: string }>(all: readonly T[]) {
  const requested = useSearchParams()?.get("feature");
  const features = installedFeatures();
  const tabs = all.filter((tab) => features.some((feature) => feature.restPath === tab.endpoint));
  const path = features.find((feature) => feature.featureId === requested)?.restPath;
  const initial = tabs.find((tab) => tab.endpoint === path) ?? tabs[0];
  return { tabs, initial };
}

export function UnavailableBatch() {
  return <p className="p-6 text-sm" role="status">No features in this batch are installed.</p>;
}
