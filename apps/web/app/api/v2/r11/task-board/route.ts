import { taskCommands } from "@/lib/r11/batch1/task-lease";
import { createBatch1RouteHandlers } from "@/lib/r11/batch1/route-factory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createBatch1RouteHandlers("f02");
export const { POST, OPTIONS } = handlers;
export const { GET, PATCH, DELETE } = taskCommands;
