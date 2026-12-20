import { createBatch14RouteHandlers } from "@/lib/r11/batch14/route-factory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const { GET, POST, PATCH, DELETE } = createBatch14RouteHandlers("R11-F70");
