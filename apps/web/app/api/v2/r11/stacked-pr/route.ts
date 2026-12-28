import { createBatch12RouteHandlers } from "@/lib/r11/batch12/route-factory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createBatch12RouteHandlers("R11-F59");
export const { GET, POST, PATCH, DELETE } = handlers;
