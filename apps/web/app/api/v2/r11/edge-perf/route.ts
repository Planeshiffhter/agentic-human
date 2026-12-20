import { createBatch5RouteHandlers } from "@/lib/r11/batch5/route-factory";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

const handlers = createBatch5RouteHandlers("f21");
export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
