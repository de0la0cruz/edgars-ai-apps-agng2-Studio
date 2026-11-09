import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  DropboxWebhookVerificationError,
  createDropboxWebhookChallengeResponse,
  verifyAndParseDropboxWebhook,
  verifyDropboxWebhookSignature,
} from "../src/webhook";

describe("Dropbox webhook verification", () => {
  const secret = "unit-test-app-secret";
  const rawBody = new TextEncoder().encode(
    JSON.stringify({ list_folder: { accounts: ["dbid:account-1"] } }),
  );
  const signature = createHmac("sha256", secret).update(rawBody).digest("hex");

  it("verifies the exact raw bytes before parsing", () => {
    expect(() =>
      verifyDropboxWebhookSignature({ rawBody, signature, appSecret: secret }),
    ).not.toThrow();
    expect(verifyAndParseDropboxWebhook({ rawBody, signature, appSecret: secret })).toEqual({
      list_folder: { accounts: ["dbid:account-1"] },
    });
  });

  it("rejects missing, malformed, or mismatched signatures", () => {
    expect(() =>
      verifyDropboxWebhookSignature({ rawBody, signature: undefined, appSecret: secret }),
    ).toThrow(DropboxWebhookVerificationError);
    expect(() =>
      verifyDropboxWebhookSignature({ rawBody, signature: "not-hex", appSecret: secret }),
    ).toThrow(DropboxWebhookVerificationError);
    expect(() =>
      verifyDropboxWebhookSignature({ rawBody, signature, appSecret: "different-secret" }),
    ).toThrow(DropboxWebhookVerificationError);
  });

  it("does not parse even authenticated malformed JSON as an event", () => {
    const malformed = new TextEncoder().encode("not-json");
    const validSignature = createHmac("sha256", secret).update(malformed).digest("hex");
    expect(() =>
      verifyAndParseDropboxWebhook({
        rawBody: malformed,
        signature: validSignature,
        appSecret: secret,
      }),
    ).toThrow(DropboxWebhookVerificationError);
  });

  it("returns a non-sniffable plain-text verification response", () => {
    expect(createDropboxWebhookChallengeResponse("abc_123-xyz")).toEqual({
      body: "abc_123-xyz",
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "x-content-type-options": "nosniff",
      },
    });
    expect(() => createDropboxWebhookChallengeResponse("<script>")).toThrow();
  });
});
