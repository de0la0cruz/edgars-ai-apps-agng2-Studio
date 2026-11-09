import { NextResponse, type NextRequest } from "next/server";

import {
  atheologyRequestSchema,
  atheologyVisibilitySchema,
  projectAtheologyRun,
} from "../../../../lib/agng-atheology-definition";
import {
  AtheologyError,
  generateAtheologyInteractive,
  loadAtheologyRun,
} from "../../../../lib/agng-atheology-server";
import {
  ATHEOLOGY_LOCAL_COOKIE,
  assertAtheologyLocalRequest,
  atheologyDurableQuota,
  atheologyLocalMode,
  verifyAtheologyLocalSession,
} from "../../../../lib/agng-atheology-local-access";
import { getAuth, getDatabaseHandle, requireProductionSession } from "../../../../lib/auth";
import {
  assertMutationRequest,
  enforceRateLimit,
  isMockMode,
  jsonError,
  privateNoStore,
  readJsonBody,
} from "../../../../lib/http";
import { requireWorkspaceOwner } from "../../../../lib/owner-authorization";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function owner(request: NextRequest) {
  if (atheologyLocalMode()) {
    assertAtheologyLocalRequest(request, request.method !== "GET");
    return verifyAtheologyLocalSession(request.cookies.get(ATHEOLOGY_LOCAL_COOKIE)?.value);
  }
  if (isMockMode())
    throw new AtheologyError(
      401,
      "The real Atheology reading package requires Owner authentication.",
    );
  const identity = await requireProductionSession(request);
  await requireWorkspaceOwner(getDatabaseHandle().db, identity.tenantId, identity.userId);
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session || session.user.id !== identity.userId)
    throw new AtheologyError(401, "Owner authentication expired.");
  return { ...identity, sessionId: session.session.id, mock: false };
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const identity = await owner(request);
    const perspective = atheologyVisibilitySchema.parse(
      request.nextUrl.searchParams.get("perspective") ?? "public",
    );
    if (identity.mock && perspective === "private")
      throw new AtheologyError(403, "Private Theology requires the real owner session.");
    const run = await loadAtheologyRun(identity.tenantId);
    return privateNoStore(
      NextResponse.json({
        run: projectAtheologyRun(run, perspective),
        mock: identity.mock,
        perspective,
        ...(await atheologyDurableQuota.status(
          `${identity.tenantId}:${identity.userId}`,
          identity.sessionId,
        )),
      }),
    );
  } catch (error) {
    return privateNoStore(jsonError(error));
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  let release: (() => Promise<void>) | undefined;
  try {
    assertMutationRequest(request);
    const identity = await owner(request);
    enforceRateLimit(
      request,
      `agng-atheology-interactive:${identity.tenantId}:${identity.userId}`,
      6,
    );
    const input = atheologyRequestSchema.parse(await readJsonBody(request, 8_192));
    if (identity.mock && input.perspective === "private")
      throw new AtheologyError(403, "Private Theology requires the real owner session.");
    const run = await loadAtheologyRun(identity.tenantId);
    release = await atheologyDurableQuota.reserve(
      `${identity.tenantId}:${identity.userId}`,
      identity.sessionId,
      input.requestId,
    );
    const result = await generateAtheologyInteractive(run, input, {
      signal: request.signal,
      mock: identity.mock,
    });
    await release();
    release = undefined;
    return privateNoStore(
      NextResponse.json({
        result,
        ...(await atheologyDurableQuota.status(
          `${identity.tenantId}:${identity.userId}`,
          identity.sessionId,
        )),
      }),
    );
  } catch (error) {
    return privateNoStore(jsonError(error));
  } finally {
    await release?.();
  }
}
