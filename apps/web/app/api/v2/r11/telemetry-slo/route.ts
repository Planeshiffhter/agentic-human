import { createBatch3RouteHandlers } from "@/lib/r11/batch3/route-factory";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

const handlers = createBatch3RouteHandlers("f11");
export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
