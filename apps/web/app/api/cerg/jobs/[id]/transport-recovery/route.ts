import type { NextRequest } from "next/server";
import { cergHandler } from "../../../../../../lib/cerg-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return cergHandler(request, "transport-recovery", (await context.params).id);
}
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return cergHandler(request, "transport-recovery", (await context.params).id);
}
