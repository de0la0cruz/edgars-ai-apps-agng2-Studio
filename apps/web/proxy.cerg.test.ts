import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";

afterEach(() => vi.unstubAllEnvs());

function request(path: string, host = "127.0.0.1:3000", cookie = "") {
  return new NextRequest(`http://${host}${path}`, { headers: { host, cookie } });
}

describe("live Studio routing", () => {
  it("reaches the dedicated shell and handlers without granting mock access", () => {
    vi.stubEnv("AGNG_CERG_LOCAL_OWNER", "true");
    vi.stubEnv("CERG_WEB_ORIGIN", "http://127.0.0.1:3000");
    expect(proxy(request("/studio")).headers.get("x-middleware-next")).toBe("1");
    expect(proxy(request("/api/cerg/session")).headers.get("x-middleware-next")).toBe("1");
    expect(
      proxy(request("/api/session/mock", undefined, "agng_mock_session=authenticated")).status,
    ).toBe(404);
    expect(proxy(request("/api/state", undefined, "agng_mock_session=authenticated")).status).toBe(
      404,
    );
    expect(proxy(request("/corpus")).headers.get("location")).toBe("http://127.0.0.1:3000/studio");
  });

  it("fails closed for untrusted hosts and non-loopback configuration", () => {
    vi.stubEnv("AGNG_CERG_LOCAL_OWNER", "true");
    vi.stubEnv("CERG_WEB_ORIGIN", "http://127.0.0.1:3000");
    expect(proxy(request("/studio", "attacker.example:3000")).status).toBe(403);
    vi.stubEnv("CERG_WEB_ORIGIN", "http://0.0.0.0:3000");
    expect(proxy(request("/studio")).status).toBe(503);
  });

  it("preserves the separate legacy mode when live Studio is disabled", () => {
    vi.stubEnv("AGNG_CERG_LOCAL_OWNER", "false");
    vi.stubEnv("MOCK_EXTERNAL_SERVICES", "true");
    expect(proxy(request("/api/state")).status).toBe(401);
    expect(
      proxy(request("/api/state", undefined, "agng_mock_session=authenticated")).headers.get(
        "x-middleware-next",
      ),
    ).toBe("1");
  });
});
