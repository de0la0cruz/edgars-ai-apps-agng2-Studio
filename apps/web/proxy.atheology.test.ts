import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { proxy } from "./proxy";

afterEach(() => vi.unstubAllEnvs());

function request(path: string, host = "127.0.0.1:3210") {
  return new NextRequest(`http://${host}${path}`, { headers: { host } });
}

describe("Atheology exact local proxy forwarding", () => {
  it("forwards only the three named routes to their local authentication handlers", () => {
    vi.stubEnv("AGNG_ATHEOLOGY_LOCAL_OWNER", "true");
    vi.stubEnv("MOCK_EXTERNAL_SERVICES", "true");
    for (const pathname of [
      "/owner-console/atheology",
      "/api/owner-console/atheology",
      "/api/owner-console/atheology/session",
    ]) {
      expect(proxy(request(pathname)).headers.get("x-middleware-next")).toBe("1");
    }
    for (const pathname of [
      "/api/owner-console/atheology/artifact",
      "/api/owner-console/atheology/session/anything",
      "/api/owner-console/agng2",
      "/api/state",
    ]) {
      expect(proxy(request(pathname)).status).toBe(401);
    }
    expect(proxy(request("/owner-console/agng2")).status).toBe(307);
    expect(proxy(request("/owner-console/atheology-elsewhere")).status).toBe(307);
  });
  it("retains the existing gate without opt-in or with another host or port", () => {
    vi.stubEnv("MOCK_EXTERNAL_SERVICES", "true");
    vi.stubEnv("AGNG_ATHEOLOGY_LOCAL_OWNER", "false");
    expect(proxy(request("/owner-console/atheology")).status).toBe(307);
    expect(proxy(request("/api/owner-console/atheology")).status).toBe(401);
    vi.stubEnv("AGNG_ATHEOLOGY_LOCAL_OWNER", "true");
    for (const host of ["127.0.0.1:3000", "localhost:3210", "example.com:3210"]) {
      expect(proxy(request("/owner-console/atheology", host)).status).toBe(307);
      expect(proxy(request("/api/owner-console/atheology", host)).status).toBe(401);
    }
  });
});
