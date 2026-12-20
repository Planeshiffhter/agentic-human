import { createBatch13RouteHandlers } from "@/lib/r11/batch13/route-factory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST, PATCH, DELETE } = createBatch13RouteHandlers("R11-F65");
