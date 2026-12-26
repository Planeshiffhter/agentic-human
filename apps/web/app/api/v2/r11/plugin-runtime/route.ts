import { createBatch7RouteHandlers } from "@/lib/r11/batch7/route-factory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createBatch7RouteHandlers("f32");

export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
