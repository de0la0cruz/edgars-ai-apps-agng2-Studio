import { NextResponse, type NextRequest } from "next/server";

const publicPaths = [
  "/sign-in",
  "/api/session/mock",
  "/api/auth",
  "/api/runtime",
  "/api/health",
  "/api/dropbox/webhook",
  "/api/dropbox/oauth/callback",
];

export function proxy(request: NextRequest): NextResponse {
  // The installed Studio browser is a distinct local-owner application. Its
  // handlers authenticate the owner capability; legacy mock cookies have no
  // authority, and mock workspace routes are unavailable in this mode.
  if (process.env.AGNG_CERG_LOCAL_OWNER === "true") {
    const origin = process.env.CERG_WEB_ORIGIN ?? "http://127.0.0.1:3000";
    let host: string;
    try {
      const configured = new URL(origin);
      if (
        configured.protocol !== "http:" ||
        configured.hostname !== "127.0.0.1" ||
        configured.origin !== origin
      )
        throw new Error("Invalid local origin");
      host = configured.host;
    } catch {
      return NextResponse.json(
        { error: "Local Studio configuration is invalid." },
        { status: 503 },
      );
    }
    if (request.headers.get("host") !== host) {
      return NextResponse.json({ error: "Use the Studio launcher on this Mac." }, { status: 403 });
    }
    const path = request.nextUrl.pathname;
    if (
      path === "/" ||
      path === "/studio" ||
      path === "/api/cerg" ||
      path.startsWith("/api/cerg/")
    ) {
      return NextResponse.next();
    }
    if (path.startsWith("/api/")) {
      return NextResponse.json(
        { error: "This route is unavailable in live Studio." },
        { status: 404 },
      );
    }
    return NextResponse.redirect(new URL("/studio", origin));
  }
  // The dedicated loopback shell uses its own run-scoped capability. These
  // exact API handlers independently enforce that capability, tenant and CSRF.
  // Forwarding here grants no access to any other workspace route.
  if (
    process.env.AGNG_ATHEOLOGY_LOCAL_OWNER === "true" &&
    request.headers.get("host") === "127.0.0.1:3210" &&
    [
      "/owner-console/atheology",
      "/api/owner-console/atheology",
      "/api/owner-console/atheology/session",
    ].includes(request.nextUrl.pathname)
  ) {
    return NextResponse.next();
  }
  if (publicPaths.some((path) => request.nextUrl.pathname.startsWith(path))) {
    return NextResponse.next();
  }
  const mock = process.env.MOCK_EXTERNAL_SERVICES !== "false";
  const hasSession = mock
    ? request.cookies.get("agng_mock_session")?.value === "authenticated"
    : Boolean(
        request.cookies.get("agng.session_token")?.value ??
        request.cookies.get("__Secure-agng.session_token")?.value,
      );
  if (hasSession) return NextResponse.next();

  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const signIn = new URL("/sign-in", request.url);
  signIn.searchParams.set("returnTo", request.nextUrl.pathname);
  return NextResponse.redirect(signIn);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
