import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import {
  ATHEOLOGY_LOCAL_COOKIE,
  ATHEOLOGY_LOCAL_PRINCIPAL,
  assertAtheologyLocalRequest,
  atheologyLocalMode,
  issueAtheologyLocalSession,
  verifyAtheologyLocalSession,
} from "../../../../../lib/agng-atheology-local-access";
import {
  assertMutationRequest,
  enforceRateLimit,
  jsonError,
  privateNoStore,
  readJsonBody,
} from "../../../../../lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    if (!atheologyLocalMode())
      return privateNoStore(NextResponse.json({ localOwnerMode: false, authenticated: false }));
    assertAtheologyLocalRequest(request);
    try {
      await verifyAtheologyLocalSession(request.cookies.get(ATHEOLOGY_LOCAL_COOKIE)?.value);
      return privateNoStore(
        NextResponse.json({
          localOwnerMode: true,
          authenticated: true,
          principal: ATHEOLOGY_LOCAL_PRINCIPAL,
        }),
      );
    } catch {
      return privateNoStore(NextResponse.json({ localOwnerMode: true, authenticated: false }));
    }
  } catch (error) {
    return privateNoStore(jsonError(error));
  }
}

export async function POST(request: NextRequest) {
  try {
    assertAtheologyLocalRequest(request, true);
    assertMutationRequest(request);
    enforceRateLimit(request, "atheology-local-unlock", 6);
    const { capability } = z
      .object({ capability: z.string().regex(/^[A-Za-z0-9_-]{43}$/u) })
      .strict()
      .parse(await readJsonBody(request, 256));
    const session = await issueAtheologyLocalSession(capability);
    const response = privateNoStore(
      NextResponse.json({ authenticated: true, principal: ATHEOLOGY_LOCAL_PRINCIPAL }),
    );
    response.cookies.set(ATHEOLOGY_LOCAL_COOKIE, session, {
      httpOnly: true,
      sameSite: "strict",
      secure: false,
      path: "/api/owner-console/atheology",
      maxAge: 8 * 60 * 60,
    });
    return response;
  } catch (error) {
    return privateNoStore(jsonError(error));
  }
}

export async function DELETE(request: NextRequest) {
  try {
    assertAtheologyLocalRequest(request, true);
    assertMutationRequest(request);
    const response = privateNoStore(NextResponse.json({ authenticated: false }));
    response.cookies.set(ATHEOLOGY_LOCAL_COOKIE, "", {
      httpOnly: true,
      sameSite: "strict",
      secure: false,
      path: "/api/owner-console/atheology",
      maxAge: 0,
    });
    return response;
  } catch (error) {
    return privateNoStore(jsonError(error));
  }
}
