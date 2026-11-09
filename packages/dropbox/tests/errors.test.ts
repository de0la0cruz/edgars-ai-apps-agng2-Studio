import { describe, expect, it } from "vitest";
import { mapDropboxError } from "../src/errors";

describe("Dropbox error mapping", () => {
  it("retains rate-limit retry metadata without exposing response bodies", () => {
    const error = mapDropboxError(
      {
        status: 429,
        headers: { "retry-after": "3", "x-dropbox-request-id": "request-123" },
        error: { error: { ".tag": "too_many_requests" } },
      },
      "list_folder",
    );
    expect(error).toMatchObject({
      code: "rate_limited",
      retryable: true,
      retryAfterMs: 3_000,
      requestId: "request-123",
    });
    expect(error.message).not.toContain("request-123");
  });

  it.each([
    [{ status: 409, error: { error: { ".tag": "reset" } } }, "cursor_invalid"],
    [
      { status: 409, error: { error: { ".tag": "path", path: { ".tag": "conflict" } } } },
      "path_conflict",
    ],
    [
      {
        status: 409,
        error: { error: { ".tag": "path", path: { ".tag": "no_write_permission" } } },
      },
      "read_only",
    ],
    [{ status: 503, error: {} }, "transient"],
  ] as const)("maps %# to %s", (input, code) => {
    expect(mapDropboxError(input, "test").code).toBe(code);
  });
});
