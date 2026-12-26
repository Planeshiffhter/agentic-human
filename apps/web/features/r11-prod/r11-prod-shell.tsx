"use client";

import { installedFeatures } from "./installed-tabs";
import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Batch1Workbench } from "./batch1-workbench";
import { Batch2Workbench } from "./batch2-workbench";
import { Batch3Workbench } from "./batch3-workbench";
import { Batch4Workbench } from "./batch4-workbench";
import { Batch5Workbench } from "./batch5-workbench";
import { Batch6Workbench } from "./batch6-workbench";
import { Batch7Workbench } from "./batch7-workbench";
import { Batch8Workbench } from "./batch8-workbench";
import { Batch9Workbench } from "./batch9-workbench";
import { Batch10Workbench } from "./batch10-workbench";
import { Batch11Workbench } from "./batch11-workbench";
import { Batch12Workbench } from "./batch12-workbench";
import { Batch13Workbench } from "./batch13-workbench";
import { Batch14Workbench } from "./batch14-workbench";
import { Batch15Workbench } from "./batch15-workbench";
import { Batch16Workbench } from "./batch16-workbench";

type BatchKey =
  | "batch1"
  | "batch2"
  | "batch3"
  | "batch4"
  | "batch5"
  | "batch6"
  | "batch7"
  | "batch8"
  | "batch9"
  | "batch10"
  | "batch11"
  | "batch12"
  | "batch13"
  | "batch14"
  | "batch15"
  | "batch16";

export function R11ProdShell({ initialBatch = "batch16" }: { readonly initialBatch?: BatchKey }) {
  const [selectedBatch, setSelectedBatch] = useState<BatchKey>(initialBatch);
  const params = useParams<{ workspaceSlug?: string }>();
  const workspaceSlug = typeof params?.workspaceSlug === "string" ? params.workspaceSlug : "";

  const installed = new Set(installedFeatures().map((feature) => `batch${feature.batch}`));
  const tabs: readonly { key: BatchKey; label: string }[] = [
    { key: "batch1", label: "Batch 1 (R11-F01–F05)" },
    { key: "batch2", label: "Batch 2 (R11-F06–F10)" },
    { key: "batch3", label: "Batch 3 (R11-F11–F15)" },
    { key: "batch4", label: "Batch 4 (R11-F16–F20)" },
    { key: "batch5", label: "Batch 5 (R11-F21–F25)" },
    { key: "batch6", label: "Batch 6 (R11-F26–F30)" },
    { key: "batch7", label: "Batch 7 (R11-F31–F35)" },
    { key: "batch8", label: "Batch 8 (R11-F36–F40)" },
    { key: "batch9", label: "Batch 9 (R11-F41–F45)" },
    { key: "batch10", label: "Batch 10 (R11-F46–F50)" },
    { key: "batch11", label: "Batch 11 (R11-F51–F55)" },
    { key: "batch12", label: "Batch 12 (R11-F56–F60)" },
    { key: "batch13", label: "Batch 13 (R11-F61–F65)" },
    { key: "batch14", label: "Batch 14 (R11-F66–F70)" },
    { key: "batch15", label: "Batch 15 (R11-F71–F75)" },
    { key: "batch16", label: "Batch 16 (R11-F76–F80)" },
  ];

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-2 px-6 pt-4">
        {workspaceSlug ? (
          <Link
            href={`/${workspaceSlug}/r11-prod`}
            className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted"
          >
            Overview (80 Features)
          </Link>
        ) : null}
        {tabs.filter((tab) => installed.has(tab.key)).map((tab) => (
          <button
            key={tab.key}
            type="button"
            aria-pressed={selectedBatch === tab.key}
            onClick={() => setSelectedBatch(tab.key)}
            className={
              selectedBatch === tab.key
                ? "rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
                : "rounded-md border px-3 py-1.5 text-sm font-medium"
            }
          >
            {tab.label}
          </button>
        ))}
      </div>
      {selectedBatch === "batch1" ? (
        <Batch1Workbench />
      ) : selectedBatch === "batch2" ? (
        <Batch2Workbench />
      ) : selectedBatch === "batch3" ? (
        <Batch3Workbench />
      ) : selectedBatch === "batch4" ? (
        <Batch4Workbench />
      ) : selectedBatch === "batch5" ? (
        <Batch5Workbench />
      ) : selectedBatch === "batch6" ? (
        <Batch6Workbench />
      ) : selectedBatch === "batch7" ? (
        <Batch7Workbench />
      ) : selectedBatch === "batch8" ? (
        <Batch8Workbench />
      ) : selectedBatch === "batch9" ? (
        <Batch9Workbench />
      ) : selectedBatch === "batch10" ? (
        <Batch10Workbench />
      ) : selectedBatch === "batch11" ? (
        <Batch11Workbench />
      ) : selectedBatch === "batch12" ? (
        <Batch12Workbench />
      ) : selectedBatch === "batch13" ? (
        <Batch13Workbench />
      ) : selectedBatch === "batch14" ? (
        <Batch14Workbench />
      ) : selectedBatch === "batch15" ? (
        <Batch15Workbench />
      ) : (
        <Batch16Workbench />
      )}
    </div>
  );
}
