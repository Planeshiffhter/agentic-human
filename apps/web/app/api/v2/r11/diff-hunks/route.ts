import { createBatch10RouteHandlers } from "@/lib/r11/batch10/route-factory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createBatch10RouteHandlers("f50");

export const { GET, POST, PATCH, DELETE } = handlers;
