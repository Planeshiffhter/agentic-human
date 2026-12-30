import { presenceRoutes } from "@/lib/r11/batch1/presence";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const { GET, POST, PATCH, DELETE } = presenceRoutes;
export function OPTIONS() {
  return new Response(null, { status: 204, headers: { allow: "GET, POST, DELETE, OPTIONS" } });
}
