import { createBatch1RouteHandlers } from "@/lib/r11/batch1/route-factory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createBatch1RouteHandlers("f01");
export const { GET, POST, PATCH, DELETE, OPTIONS } = handlers;
