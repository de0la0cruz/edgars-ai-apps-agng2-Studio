import type { NextRequest } from "next/server";
import { cergHandler } from "../../../../lib/cerg-api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  return cergHandler(request, "jobs");
}
export async function POST(request: NextRequest) {
  return cergHandler(request, "jobs");
}
