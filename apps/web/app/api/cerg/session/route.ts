import type { NextRequest } from "next/server";
import { cergSession } from "../../../../lib/cerg-api";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  return cergSession(request);
}
export async function POST(request: NextRequest) {
  return cergSession(request);
}
