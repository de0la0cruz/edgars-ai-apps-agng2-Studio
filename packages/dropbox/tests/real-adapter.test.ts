import { describe, expect, it } from "vitest";
import type { DropboxAuthOptions } from "dropbox";
import type { DropboxRawTransport } from "../src/base-adapter";
import { derivePkceChallenge } from "../src/oauth";
import { createDropboxSdkFetch, RealDropboxAdapter } from "../src/real-adapter";

const fixedVerifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

function createTransport(overrides: Partial<DropboxRawTransport> = {}): DropboxRawTransport {
  const unsupported = (): Promise<never> =>
    Promise.reject(new Error("Unexpected fake Dropbox call"));
  return {
    usersGetCurrentAccount: () =>
      Promise.resolve({
        status: 200,
        result: {
          account_id: "dbid:real-boundary-test",
          name: { display_name: "Boundary Test" },
        },
      }),
    filesListFolder: () =>
      Promise.resolve({
        status: 200,
        result: { entries: [], cursor: "cursor-1", has_more: false },
      }),
    filesListFolderContinue: unsupported,
    filesDownload: unsupported,
    filesUpload: unsupported,
    filesUploadSessionStart: unsupported,
    filesUploadSessionAppendV2: unsupported,
    filesUploadSessionFinish: unsupported,
    authTokenRevoke: () => Promise.resolve({ status: 200, result: undefined }),
    ...overrides,
  };
}

function createAdapter(
  transport: DropboxRawTransport,
  observeAuthOptions?: (options: DropboxAuthOptions) => void,
) {
  return new RealDropboxAdapter({
    appKey: "mock-app-key",
    appSecret: "mock-app-secret-not-real",
    redirectUri: "https://corpus.example/api/dropbox/callback",
    dependencies: {
      now: () => new Date("2026-01-01T00:00:00.000Z"),
      randomBytes: (size) => new Uint8Array(size).fill(3),
      transport,
      authFactory: (options) => {
        observeAuthOptions?.(options);
        let verifier = fixedVerifier;
        return {
          getAuthenticationUrl(
            redirectUri,
            state,
            authType,
            tokenAccessType,
            scope,
            includeGrantedScopes,
            usePkce,
          ) {
            expect(authType).toBe("code");
            expect(tokenAccessType).toBe("offline");
            expect(includeGrantedScopes).toBe("none");
            expect(usePkce).toBe(true);
            expect(scope).toEqual([
              "account_info.read",
              "files.metadata.read",
              "files.content.read",
              "files.content.write",
            ]);
            const url = new URL("https://dropbox.com/oauth2/authorize");
            url.searchParams.set("redirect_uri", redirectUri);
            url.searchParams.set("response_type", "code");
            url.searchParams.set("token_access_type", "offline");
            url.searchParams.set("state", state);
            url.searchParams.set("code_challenge_method", "S256");
            url.searchParams.set("code_challenge", derivePkceChallenge(verifier));
            return Promise.resolve(url.toString());
          },
          getCodeVerifier: () => verifier,
          setCodeVerifier: (value) => {
            verifier = value;
          },
          getAccessTokenFromCode(redirectUri, code) {
            expect(redirectUri).toBe("https://corpus.example/api/dropbox/callback");
            expect(code).toBe("one-time-code");
            expect(verifier).toBe(fixedVerifier);
            return Promise.resolve({
              status: 200,
              result: {
                access_token: "mock-access-token-not-real",
                token_type: "bearer",
                expires_in: 14_400,
                refresh_token: "mock-refresh-token-not-real",
                account_id: "dbid:real-boundary-test",
                uid: "uid-boundary-test",
                scope:
                  "account_info.read files.metadata.read files.content.read files.content.write",
              },
            });
          },
        };
      },
    },
  });
}

describe("official Dropbox SDK boundary", () => {
  it("builds offline PKCE authorization and validates token exchange output", async () => {
    const authOptions: DropboxAuthOptions[] = [];
    const adapter = createAdapter(createTransport(), (options) => authOptions.push(options));
    const transaction = await adapter.beginOAuth();
    expect(transaction.expiresAt).toBe("2026-01-01T00:10:00.000Z");
    const tokens = await adapter.exchangeOAuthCode({
      code: "one-time-code",
      codeVerifier: transaction.codeVerifier,
      receivedState: transaction.state,
      expectedStateHash: transaction.stateHash,
      stateExpiresAt: transaction.expiresAt,
    });
    expect(tokens).toMatchObject({
      accountId: "dbid:real-boundary-test",
      refreshToken: "mock-refresh-token-not-real",
      accessTokenExpiresAt: "2026-01-01T04:00:00.000Z",
    });
    expect(authOptions.at(-1)).toMatchObject({ clientId: "mock-app-key" });
    expect(authOptions.at(-1)).not.toHaveProperty("clientSecret");
  });

  it("accepts valid external payloads only after schema validation", async () => {
    const adapter = createAdapter(createTransport());
    await expect(adapter.getCurrentAccount()).resolves.toEqual({
      accountId: "dbid:real-boundary-test",
      displayName: "Boundary Test",
    });
    await expect(adapter.listFolderSnapshot({ path: "/" })).resolves.toEqual({
      entries: [],
      cursor: "cursor-1",
      pages: 1,
    });
  });

  it("contains malformed SDK payloads as non-retryable invalid-response errors", async () => {
    const adapter = createAdapter(
      createTransport({
        filesListFolder: () =>
          Promise.resolve({
            status: 200,
            result: { entries: "not-an-array", cursor: "cursor-1", has_more: false },
          }),
      }),
    );
    await expect(adapter.listFolderSnapshot({ path: "/" })).rejects.toMatchObject({
      code: "invalid_response",
      retryable: false,
    });
  });

  it("downloads an exact revision through Dropbox's revision-path contract", async () => {
    const revision = "64b0c0ffee123";
    let request: Readonly<Record<string, unknown>> | undefined;
    const adapter = createAdapter(
      createTransport({
        filesDownload: (input) => {
          request = input;
          return Promise.resolve({
            status: 200,
            result: {
              id: "id:frozen-source",
              name: "source.txt",
              path_lower: "/source.txt",
              path_display: "/Source.txt",
              client_modified: "2026-01-01T00:00:00.000Z",
              server_modified: "2026-01-01T00:00:00.000Z",
              rev: revision,
              size: 3,
              fileBinary: new Uint8Array([1, 2, 3]),
            },
          });
        },
      }),
    );

    await expect(
      adapter.downloadFile({ pathOrId: "id:frozen-source", expectedRevision: revision }),
    ).resolves.toMatchObject({ bytes: new Uint8Array([1, 2, 3]) });
    expect(request).toEqual({ path: `rev:${revision}` });
  });

  it("adds the node-fetch buffer contract to native fetch responses", async () => {
    const nativeFetch = (async () =>
      new Response(new Uint8Array([4, 5, 6]))) as unknown as typeof fetch;
    const compatibleFetch = createDropboxSdkFetch(nativeFetch);
    const response = (await compatibleFetch("https://content.dropboxapi.com/2/files/download")) as
      | (Response & { buffer(): Promise<Uint8Array> })
      | undefined;

    expect(response).toBeDefined();
    await expect(response?.buffer()).resolves.toEqual(new Uint8Array([4, 5, 6]));
  });
});
