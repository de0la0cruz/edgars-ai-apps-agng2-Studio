import { createHash, randomBytes as nodeRandomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export const oauthStateSchema = z.string().regex(/^[A-Za-z0-9_-]{43,256}$/u);
export const oauthStateHashSchema = z.string().regex(/^[a-f0-9]{64}$/u);
export const pkceVerifierSchema = z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/u);
export const pkceChallengeSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);

export class OAuthStateError extends Error {
  constructor() {
    super("The Dropbox OAuth state is invalid, expired, or already consumed.");
    this.name = "OAuthStateError";
  }
}

export type RandomBytes = (size: number) => Uint8Array;

const dropboxAuthorizationHosts = new Set(["dropbox.com", "www.dropbox.com"]);

export function generateOAuthState(random: RandomBytes = nodeRandomBytes): string {
  return Buffer.from(random(32)).toString("base64url");
}

export function hashOAuthState(state: string): string {
  return createHash("sha256").update(oauthStateSchema.parse(state), "utf8").digest("hex");
}

export function assertValidOAuthState(input: {
  receivedState: string;
  expectedStateHash: string;
  expiresAt: string | Date;
  now?: Date;
}): void {
  const now = input.now ?? new Date();
  const expiresAt =
    input.expiresAt instanceof Date
      ? input.expiresAt
      : new Date(z.iso.datetime().parse(input.expiresAt));
  if (Number.isNaN(expiresAt.valueOf()) || expiresAt.valueOf() <= now.valueOf()) {
    throw new OAuthStateError();
  }

  let receivedHash: Buffer;
  let expectedHash: Buffer;
  try {
    receivedHash = Buffer.from(hashOAuthState(input.receivedState), "hex");
    expectedHash = Buffer.from(oauthStateHashSchema.parse(input.expectedStateHash), "hex");
  } catch {
    throw new OAuthStateError();
  }
  if (receivedHash.length !== expectedHash.length || !timingSafeEqual(receivedHash, expectedHash)) {
    throw new OAuthStateError();
  }
}

export function generatePkceVerifier(random: RandomBytes = nodeRandomBytes): string {
  return pkceVerifierSchema.parse(Buffer.from(random(64)).toString("base64url"));
}

export function derivePkceChallenge(verifier: string): string {
  return pkceChallengeSchema.parse(
    createHash("sha256").update(pkceVerifierSchema.parse(verifier), "ascii").digest("base64url"),
  );
}

export function validateDropboxAuthorizationUrl(input: {
  authorizationUrl: string;
  redirectUri: string;
  state: string;
  codeVerifier: string;
}): string {
  const parsed = new URL(input.authorizationUrl);
  const expectedRedirect = validateDropboxRedirectUri(input.redirectUri);
  if (
    parsed.protocol !== "https:" ||
    !dropboxAuthorizationHosts.has(parsed.hostname) ||
    parsed.pathname !== "/oauth2/authorize" ||
    parsed.searchParams.get("redirect_uri") !== expectedRedirect ||
    parsed.searchParams.get("response_type") !== "code" ||
    parsed.searchParams.get("token_access_type") !== "offline" ||
    parsed.searchParams.get("state") !== oauthStateSchema.parse(input.state) ||
    parsed.searchParams.get("code_challenge_method") !== "S256" ||
    parsed.searchParams.get("code_challenge") !== derivePkceChallenge(input.codeVerifier)
  ) {
    throw new Error("Dropbox produced an invalid OAuth authorization URL.");
  }
  return parsed.toString();
}

export function validateDropboxRedirectUri(redirectUri: string): string {
  const parsed = new URL(z.url().parse(redirectUri));
  const localDevelopment =
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if (parsed.protocol !== "https:" && !localDevelopment) {
    throw new Error("Dropbox OAuth redirects must use HTTPS outside local development.");
  }
  if (parsed.username !== "" || parsed.password !== "" || parsed.hash !== "") {
    throw new Error("The Dropbox OAuth redirect URI is invalid.");
  }
  return parsed.toString();
}
