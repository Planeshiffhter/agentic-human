import { createBatch11RouteHandlers } from "@/lib/r11/batch11/route-factory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createBatch11RouteHandlers("f54");

export const { GET, POST, PATCH, DELETE } = handlers;
