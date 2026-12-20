import { createBatch2RouteHandlers } from "@/lib/r11/batch2/route-factory";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

const handlers = createBatch2RouteHandlers("f06");
export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
