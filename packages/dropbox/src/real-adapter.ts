import { Dropbox, DropboxAuth } from "dropbox";
import type { DropboxAuthOptions } from "dropbox";
import { z } from "zod";
import { BaseDropboxAdapter } from "./base-adapter";
import type { DropboxAdapterLimits, DropboxRawTransport } from "./base-adapter";
import { invalidResponseError, mapDropboxError } from "./errors";
import {
  assertValidOAuthState,
  generateOAuthState,
  hashOAuthState,
  oauthStateSchema,
  pkceVerifierSchema,
  validateDropboxAuthorizationUrl,
  validateDropboxRedirectUri,
} from "./oauth";
import type { RandomBytes } from "./oauth";
import { DROPBOX_REQUIRED_SCOPES, sdkOAuthTokenResultSchema, sdkResponseSchema } from "./types";
import type { DropboxOAuthCallback, DropboxOAuthTokenSet, DropboxOAuthTransaction } from "./types";

interface DropboxAuthLike {
  getAuthenticationUrl(
    redirectUri: string,
    state: string,
    authType: "code",
    tokenAccessType: "offline",
    scope: string[],
    includeGrantedScopes: "none",
    usePkce: true,
  ): Promise<unknown>;
  getCodeVerifier(): string;
  setCodeVerifier(codeVerifier: string): void;
  getAccessTokenFromCode(redirectUri: string, code: string): Promise<unknown>;
}

export interface RealDropboxAdapterDependencies {
  authFactory?: (options: DropboxAuthOptions) => DropboxAuthLike;
  transport?: DropboxRawTransport;
  randomBytes?: RandomBytes;
  now?: () => Date;
}

export interface RealDropboxAdapterOptions {
  appKey: string;
  appSecret: string;
  redirectUri: string;
  accessToken?: string;
  refreshToken?: string;
  accessTokenExpiresAt?: Date;
  fetch?: typeof fetch;
  oauthStateTtlMs?: number;
  limits?: DropboxAdapterLimits;
  dependencies?: RealDropboxAdapterDependencies;
}

interface ResolvedRealOptions {
  appKey: string;
  appSecret: string;
  redirectUri: string;
  oauthStateTtlMs: number;
  accessToken?: string;
  refreshToken?: string;
  accessTokenExpiresAt?: Date;
  fetch?: typeof fetch;
}

export class RealDropboxAdapter extends BaseDropboxAdapter {
  readonly #options: ResolvedRealOptions;
  readonly #authFactory: (options: DropboxAuthOptions) => DropboxAuthLike;
  readonly #randomBytes: RandomBytes | undefined;
  readonly #now: () => Date;

  constructor(options: RealDropboxAdapterOptions) {
    const resolved = resolveOptions(options);
    const authFactory = options.dependencies?.authFactory ?? defaultAuthFactory;
    const serviceAuth = authFactory(buildAuthOptions(resolved));
    const transport = options.dependencies?.transport ?? createSdkTransport(serviceAuth);
    super(transport, options.limits);
    this.#options = resolved;
    this.#authFactory = authFactory;
    this.#randomBytes = options.dependencies?.randomBytes;
    this.#now = options.dependencies?.now ?? (() => new Date());
  }

  async beginOAuth(stateInput?: string): Promise<DropboxOAuthTransaction> {
    const state =
      stateInput === undefined
        ? generateOAuthState(this.#randomBytes)
        : oauthStateSchema.parse(stateInput);
    const auth = this.#authFactory({
      clientId: this.#options.appKey,
      ...(this.#options.fetch === undefined ? {} : { fetch: this.#options.fetch }),
    });
    try {
      const authorizationUrlRaw = await auth.getAuthenticationUrl(
        this.#options.redirectUri,
        state,
        "code",
        "offline",
        [...DROPBOX_REQUIRED_SCOPES],
        "none",
        true,
      );
      const authorizationUrl = z.url().parse(authorizationUrlRaw);
      const codeVerifier = pkceVerifierSchema.parse(auth.getCodeVerifier());
      validateDropboxAuthorizationUrl({
        authorizationUrl,
        redirectUri: this.#options.redirectUri,
        state,
        codeVerifier,
      });
      return {
        authorizationUrl,
        state,
        stateHash: hashOAuthState(state),
        codeVerifier,
        expiresAt: new Date(this.#now().valueOf() + this.#options.oauthStateTtlMs).toISOString(),
      };
    } catch (error) {
      if (error instanceof z.ZodError) throw invalidResponseError("oauth_authorize", error);
      throw mapDropboxError(error, "oauth_authorize");
    }
  }

  async exchangeOAuthCode(callback: DropboxOAuthCallback): Promise<DropboxOAuthTokenSet> {
    assertValidOAuthState({
      receivedState: callback.receivedState,
      expectedStateHash: callback.expectedStateHash,
      expiresAt: callback.stateExpiresAt,
      now: this.#now(),
    });
    const code = z.string().min(1).max(4_096).parse(callback.code);
    const codeVerifier = pkceVerifierSchema.parse(callback.codeVerifier);
    const auth = this.#authFactory({
      clientId: this.#options.appKey,
      ...(this.#options.fetch === undefined ? {} : { fetch: this.#options.fetch }),
    });
    auth.setCodeVerifier(codeVerifier);
    try {
      const response = await auth.getAccessTokenFromCode(this.#options.redirectUri, code);
      const token = sdkResponseSchema(sdkOAuthTokenResultSchema).parse(response).result;
      return {
        accessToken: token.access_token,
        refreshToken: token.refresh_token,
        accessTokenExpiresAt: new Date(
          this.#now().valueOf() + token.expires_in * 1_000,
        ).toISOString(),
        accountId: token.account_id,
        uid: token.uid,
        scopes: token.scope?.split(" ").filter((scope) => scope.length > 0) ?? [],
      };
    } catch (error) {
      if (error instanceof z.ZodError) throw invalidResponseError("oauth_exchange", error);
      throw mapDropboxError(error, "oauth_exchange");
    }
  }
}

function resolveOptions(options: RealDropboxAdapterOptions): ResolvedRealOptions {
  return {
    appKey: z.string().min(1).max(512).parse(options.appKey),
    appSecret: z.string().min(1).max(4_096).parse(options.appSecret),
    redirectUri: validateDropboxRedirectUri(options.redirectUri),
    oauthStateTtlMs: z
      .number()
      .int()
      .min(60_000)
      .max(15 * 60_000)
      .parse(options.oauthStateTtlMs ?? 10 * 60_000),
    ...(options.accessToken === undefined
      ? {}
      : { accessToken: z.string().min(1).max(16_384).parse(options.accessToken) }),
    ...(options.refreshToken === undefined
      ? {}
      : { refreshToken: z.string().min(1).max(16_384).parse(options.refreshToken) }),
    ...(options.accessTokenExpiresAt === undefined
      ? {}
      : { accessTokenExpiresAt: z.date().parse(options.accessTokenExpiresAt) }),
    fetch: createDropboxSdkFetch(options.fetch ?? globalThis.fetch),
  };
}

/**
 * Dropbox SDK 10.x calls the node-fetch-specific `Response.buffer()` method
 * for content downloads. Node's native fetch intentionally exposes only
 * `arrayBuffer()`, so add the narrow compatibility method while preserving
 * the native response and fetch implementation used by Next.js and Node 24.
 */
export function createDropboxSdkFetch(fetchImplementation: typeof fetch): typeof fetch {
  return async (...arguments_: Parameters<typeof fetch>) => {
    const response = await fetchImplementation(...arguments_);
    const compatible = response as Response & { buffer?: () => Promise<Uint8Array> };
    if (typeof compatible.buffer !== "function") {
      Object.defineProperty(compatible, "buffer", {
        configurable: true,
        enumerable: false,
        value: async () => new Uint8Array(await response.arrayBuffer()),
      });
    }
    return compatible;
  };
}

function buildAuthOptions(options: ResolvedRealOptions): DropboxAuthOptions {
  return {
    clientId: options.appKey,
    clientSecret: options.appSecret,
    ...(options.accessToken === undefined ? {} : { accessToken: options.accessToken }),
    ...(options.refreshToken === undefined ? {} : { refreshToken: options.refreshToken }),
    ...(options.accessTokenExpiresAt === undefined
      ? {}
      : { accessTokenExpiresAt: options.accessTokenExpiresAt }),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  };
}

function defaultAuthFactory(options: DropboxAuthOptions): DropboxAuthLike {
  return new DropboxAuth(options);
}

function createSdkTransport(auth: DropboxAuthLike): DropboxRawTransport {
  // Dropbox's published types contain gaps around refresh promises and download bytes.
  // All arguments and responses therefore stay behind this deliberately narrow boundary.
  const sdk = new Dropbox({ auth: auth as DropboxAuth });
  return {
    usersGetCurrentAccount: () => sdk.usersGetCurrentAccount(),
    filesListFolder: (input) => sdk.filesListFolder(input as never),
    filesListFolderContinue: (input) => sdk.filesListFolderContinue(input as never),
    filesDownload: (input) => sdk.filesDownload(input as never),
    filesUpload: (input) => sdk.filesUpload(input as never),
    filesUploadSessionStart: (input) => sdk.filesUploadSessionStart(input),
    filesUploadSessionAppendV2: (input) => sdk.filesUploadSessionAppendV2(input as never),
    filesUploadSessionFinish: (input) => sdk.filesUploadSessionFinish(input as never),
    authTokenRevoke: () => sdk.authTokenRevoke(),
  };
}
