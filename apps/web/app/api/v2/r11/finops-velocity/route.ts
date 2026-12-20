import { createBatch16Handlers } from "@/lib/r11/batch16/route-factory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createBatch16Handlers("R11-F76");
export const GET = handlers.GET;
export const POST = handlers.POST;
export const PATCH = handlers.PATCH;
export const DELETE = handlers.DELETE;
