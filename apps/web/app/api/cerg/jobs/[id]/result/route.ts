import type { NextRequest } from "next/server";
import { cergHandler } from "../../../../../../lib/cerg-api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return cergHandler(request, "result", id);
}
