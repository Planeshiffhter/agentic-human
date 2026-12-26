import { R11OverviewHub } from "@/features/r11-prod/r11-overview-hub";

export default async function R11ProdOverviewPage({
  params,
}: {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}) {
  const { workspaceSlug } = await params;
  return <R11OverviewHub workspaceSlug={workspaceSlug} />;
}
