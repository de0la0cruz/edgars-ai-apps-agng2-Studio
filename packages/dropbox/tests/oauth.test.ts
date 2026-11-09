import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  OAuthStateError,
  assertValidOAuthState,
  derivePkceChallenge,
  generateOAuthState,
  generatePkceVerifier,
  hashOAuthState,
  validateDropboxAuthorizationUrl,
  validateDropboxRedirectUri,
} from "../src/oauth";

const deterministicBytes = (size: number) => Uint8Array.from({ length: size }, (_, index) => index);

describe("Dropbox OAuth helpers", () => {
  it("generates and verifies opaque single-use state material", () => {
    const state = generateOAuthState(deterministicBytes);
    const stateHash = hashOAuthState(state);
    expect(state).toHaveLength(43);
    expect(stateHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(() =>
      assertValidOAuthState({
        receivedState: state,
        expectedStateHash: stateHash,
        expiresAt: "2026-01-01T00:10:00.000Z",
        now: new Date("2026-01-01T00:00:00.000Z"),
      }),
    ).not.toThrow();
  });

  it("rejects changed and expired state without revealing which check failed", () => {
    const state = generateOAuthState(deterministicBytes);
    const input = {
      expectedStateHash: hashOAuthState(state),
      expiresAt: "2026-01-01T00:00:00.000Z",
      now: new Date("2026-01-01T00:00:01.000Z"),
    };
    expect(() => assertValidOAuthState({ ...input, receivedState: state })).toThrow(
      OAuthStateError,
    );
    expect(() =>
      assertValidOAuthState({
        ...input,
        receivedState: generateOAuthState((size) => new Uint8Array(size).fill(7)),
        expiresAt: "2026-01-01T00:10:00.000Z",
      }),
    ).toThrow(OAuthStateError);
  });

  it("derives an RFC 7636 S256 challenge", () => {
    const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(derivePkceChallenge(verifier)).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(generatePkceVerifier(deterministicBytes)).toHaveLength(86);
  });

  it("validates every security-relevant Dropbox authorization URL field", () => {
    const state = generateOAuthState(deterministicBytes);
    const verifier = generatePkceVerifier(deterministicBytes);
    const url = new URL("https://www.dropbox.com/oauth2/authorize");
    url.searchParams.set("redirect_uri", "https://corpus.example/api/dropbox/callback");
    url.searchParams.set("response_type", "code");
    url.searchParams.set("token_access_type", "offline");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("code_challenge", derivePkceChallenge(verifier));
    expect(
      validateDropboxAuthorizationUrl({
        authorizationUrl: url.toString(),
        redirectUri: "https://corpus.example/api/dropbox/callback",
        state,
        codeVerifier: verifier,
      }),
    ).toContain("token_access_type=offline");

    url.hostname = "dropbox.com";
    expect(
      validateDropboxAuthorizationUrl({
        authorizationUrl: url.toString(),
        redirectUri: "https://corpus.example/api/dropbox/callback",
        state,
        codeVerifier: verifier,
      }),
    ).toContain("token_access_type=offline");

    url.hostname = "api.dropbox.com";
    expect(() =>
      validateDropboxAuthorizationUrl({
        authorizationUrl: url.toString(),
        redirectUri: "https://corpus.example/api/dropbox/callback",
        state,
        codeVerifier: verifier,
      }),
    ).toThrow();

    url.hostname = "www.dropbox.com";
    url.searchParams.set(
      "code_challenge",
      createHash("sha256").update("wrong").digest("base64url"),
    );
    expect(() =>
      validateDropboxAuthorizationUrl({
        authorizationUrl: url.toString(),
        redirectUri: "https://corpus.example/api/dropbox/callback",
        state,
        codeVerifier: verifier,
      }),
    ).toThrow();
  });

  it("permits HTTP only for exact local-development hosts", () => {
    expect(validateDropboxRedirectUri("http://localhost:3000/callback")).toBe(
      "http://localhost:3000/callback",
    );
    expect(() => validateDropboxRedirectUri("http://corpus.example/callback")).toThrow();
    expect(() => validateDropboxRedirectUri("https://user@corpus.example/callback")).toThrow();
  });
});
