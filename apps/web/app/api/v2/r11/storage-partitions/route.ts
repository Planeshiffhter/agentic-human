import { createBatch4RouteHandlers } from "@/lib/r11/batch4/route-factory";

export const runtime = "nodejs";

export const dynamic = "force-dynamic";

const handlers = createBatch4RouteHandlers("f17");
export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
