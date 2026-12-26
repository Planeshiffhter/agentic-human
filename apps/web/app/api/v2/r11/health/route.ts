import { buildR11HealthResponse } from "@/lib/r11/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return buildR11HealthResponse();
}
