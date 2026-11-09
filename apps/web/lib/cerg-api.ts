import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  CERG_COOKIE,
  CERG_CSRF_COOKIE,
  assertCergLocalRequest,
  issueCergSession,
  requireCergSession,
} from "./cerg-access";
import { cergBridge, type CergBridge } from "./cerg-server";
import { CergError } from "./cerg-storage";

export function cergResponse(value: unknown, status = 200): NextResponse {
  return NextResponse.json(value, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      Pragma: "no-cache",
      Vary: "Cookie",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
function errorResponse(error: unknown): NextResponse {
  if (error instanceof CergError)
    return cergResponse({ error: error.message, code: error.code, retryable: false }, error.status);
  if (error instanceof z.ZodError)
    return cergResponse(
      { error: "Request validation failed.", code: "INVALID_REQUEST", retryable: false },
      400,
    );
  return cergResponse(
    {
      error: "Local Studio could not complete this request.",
      code: "LOCAL_REQUEST_FAILED",
      retryable: false,
    },
    503,
  );
}
const rates = new Map<string, { count: number; until: number }>();
function limit(key: string, maximum: number): void {
  const now = Date.now();
  const current = rates.get(key);
  if (!current || current.until < now) rates.set(key, { count: 1, until: now + 60_000 });
  else if (++current.count > maximum)
    throw new CergError(429, "RATE_LIMIT", "Wait briefly before another local request.");
}
async function body(request: NextRequest, cap: number): Promise<unknown> {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new CergError(400, "JSON_REQUIRED", "Send a JSON request.");
  if (!request.body) throw new CergError(400, "JSON_REQUIRED", "A JSON body is required.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    total += chunk.value.byteLength;
    if (total > cap) {
      await reader.cancel();
      throw new CergError(413, "BODY_LIMIT", "The request is too large.");
    }
    chunks.push(chunk.value);
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new CergError(400, "INVALID_JSON", "The request must be valid UTF-8 JSON.");
  }
}
export async function cergSession(
  request: NextRequest,
  bridge: CergBridge = cergBridge(),
): Promise<NextResponse> {
  try {
    const mutation = request.method === "POST";
    assertCergLocalRequest(request, mutation);
    limit("session", 20);
    if (!mutation) return cergResponse(await requireCergSession(request, bridge.state));
    const input = z
      .object({ capability: z.string().regex(/^[A-Za-z0-9_-]{43}$/u) })
      .strict()
      .parse(await body(request, 512));
    const value = await issueCergSession(input.capability, bridge.state);
    const response = cergResponse(value.session);
    const cookie = { sameSite: "strict" as const, secure: false, path: "/", maxAge: 8 * 60 * 60 };
    response.cookies.set(CERG_COOKIE, value.cookie, { ...cookie, httpOnly: true });
    response.cookies.set(CERG_CSRF_COOKIE, value.session.csrfToken, { ...cookie, httpOnly: false });
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
export type CergAction =
  | "runtime"
  | "sources"
  | "jobs"
  | "job"
  | "result"
  | "recovery"
  | "transport-recovery";
export async function cergHandler(
  request: NextRequest,
  action: CergAction,
  id?: string,
  bridge: CergBridge = cergBridge(),
): Promise<NextResponse> {
  try {
    const mutation = request.method === "POST";
    await requireCergSession(request, bridge.state, mutation);
    limit(mutation ? "start" : action, mutation ? 6 : 120);
    if (action === "runtime" && !mutation) return cergResponse(await bridge.runtime());
    if (action === "sources" && !mutation) return cergResponse(await bridge.sources());
    if (action === "jobs" && !mutation) return cergResponse(await bridge.jobs());
    if (action === "jobs" && mutation) {
      const result = await bridge.start((await body(request, 24_576)) as never);
      return cergResponse(result, result.reused ? 200 : 202);
    }
    if (action === "job" && id && !mutation) return cergResponse({ job: await bridge.job(id) });
    if (action === "result" && id && !mutation) return cergResponse(await bridge.result(id));
    if (action === "transport-recovery" && id && !mutation)
      return cergResponse(await bridge.transportRecoveryEligibility(id));
    if (action === "transport-recovery" && id && mutation) {
      const result = await bridge.startTransportRecovery(id, (await body(request, 2048)) as never);
      return cergResponse(result, result.reused ? 200 : 202);
    }
    if (action === "recovery" && id && !mutation)
      return cergResponse(await bridge.recoveryEligibility(id));
    if (action === "recovery" && id && mutation) {
      const result = await bridge.startRecovery(id, (await body(request, 2048)) as never);
      return cergResponse(result, result.reused ? 200 : 202);
    }
    throw new CergError(405, "METHOD_NOT_ALLOWED", "This operation is not available.");
  } catch (error) {
    return errorResponse(error);
  }
}
