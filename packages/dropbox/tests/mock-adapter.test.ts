import { describe, expect, it } from "vitest";
import { DropboxAdapterError } from "../src/errors";
import { MockDropboxAdapter } from "../src/mock-adapter";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function createAdapter(overrides: ConstructorParameters<typeof MockDropboxAdapter>[0] = {}) {
  return new MockDropboxAdapter({
    folders: ["/Source", "/Output"],
    files: [
      {
        path: "/Source/Alpha.txt",
        contents: encoder.encode("alpha"),
        revision: "rev-alpha",
        id: "id:alpha",
      },
      {
        path: "/Source/Beta.md",
        contents: encoder.encode("beta"),
        revision: "rev-beta",
        id: "id:beta",
      },
      {
        path: "/Source/Nested/Gamma.json",
        contents: encoder.encode('{"gamma":true}'),
        revision: "rev-gamma",
        id: "id:gamma",
      },
    ],
    pageSize: 1,
    ...overrides,
  });
}

async function connect(adapter: MockDropboxAdapter) {
  const transaction = await adapter.beginOAuth();
  const tokens = await adapter.exchangeOAuthCode({
    code: "mock-dropbox-authorization-code",
    codeVerifier: transaction.codeVerifier,
    receivedState: transaction.state,
    expectedStateHash: transaction.stateHash,
    stateExpiresAt: transaction.expiresAt,
  });
  return { transaction, tokens };
}

describe("deterministic mock Dropbox adapter", () => {
  it("runs a PKCE/offline OAuth exchange once and exposes account metadata", async () => {
    const adapter = createAdapter();
    const { transaction, tokens } = await connect(adapter);
    expect(transaction.authorizationUrl).toContain("code_challenge_method=S256");
    expect(transaction.authorizationUrl).toContain("token_access_type=offline");
    expect(tokens.refreshToken).toBe("mock-refresh-token-not-a-secret");
    await expect(adapter.getCurrentAccount()).resolves.toMatchObject({
      accountId: "dbid:mock-account",
      displayName: "AG:NG Mock User",
    });
    await expect(
      adapter.exchangeOAuthCode({
        code: "mock-dropbox-authorization-code",
        codeVerifier: transaction.codeVerifier,
        receivedState: transaction.state,
        expectedStateHash: transaction.stateHash,
        stateExpiresAt: transaction.expiresAt,
      }),
    ).rejects.toMatchObject({ code: "authentication_required" });
  });

  it("paginates recursive snapshots and retains a reusable incremental cursor", async () => {
    const adapter = createAdapter();
    await connect(adapter);
    const snapshot = await adapter.listFolderSnapshot({ path: "/Source", recursive: true });
    const files = snapshot.entries.filter((entry) => entry.kind === "file");
    expect(files.map((file) => file.displayPath)).toEqual([
      "/Source/Alpha.txt",
      "/Source/Beta.md",
      "/Source/Nested/Gamma.json",
    ]);
    expect(snapshot.pages).toBeGreaterThan(1);
    await expect(adapter.listFolderChanges(snapshot.cursor)).resolves.toEqual({
      entries: [],
      cursor: expect.any(String),
      pages: 1,
    });
  });

  it("emits ordered incremental create, update, move, and delete metadata", async () => {
    const adapter = createAdapter({ pageSize: 2 });
    await connect(adapter);
    const cursor = (await adapter.listFolderSnapshot({ path: "/Source" })).cursor;
    adapter.simulateSourceUpsert({
      path: "/Source/Created.txt",
      contents: encoder.encode("created"),
      id: "id:created",
      revision: "rev-created-1",
    });
    adapter.simulateSourceUpsert({
      path: "/Source/Created.txt",
      contents: encoder.encode("updated"),
      id: "id:created",
      revision: "rev-created-2",
    });
    adapter.simulateSourceMove("/Source/Created.txt", "/Source/Moved.txt");
    adapter.simulateSourceDelete("/Source/Moved.txt");
    const changes = await adapter.listFolderChanges(cursor);
    expect(changes.entries.map((entry) => [entry.kind, entry.displayPath])).toEqual([
      ["file", "/Source/Created.txt"],
      ["file", "/Source/Created.txt"],
      ["deleted", "/Source/Created.txt"],
      ["file", "/Source/Moved.txt"],
      ["deleted", "/Source/Moved.txt"],
    ]);
    expect(changes.pages).toBe(3);
    const replay = await adapter.listFolderChanges(cursor);
    expect(replay.entries).toEqual(changes.entries);
  });

  it("downloads only the requested frozen revision and validates byte counts", async () => {
    const adapter = createAdapter();
    await connect(adapter);
    const downloaded = await adapter.downloadFile({
      pathOrId: "id:alpha",
      expectedRevision: "rev-alpha",
    });
    expect(decoder.decode(downloaded.bytes)).toBe("alpha");
    expect(downloaded.metadata.displayPath).toBe("/Source/Alpha.txt");
    await expect(
      adapter.downloadFile({ pathOrId: "id:alpha", expectedRevision: "stale-rev" }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("writes new artifacts without collision and reports the change incrementally", async () => {
    const adapter = createAdapter();
    await connect(adapter);
    const cursor = (await adapter.listFolderSnapshot({ path: "/Output" })).cursor;
    const uploaded = await adapter.uploadArtifact({
      outputRoot: "/Output",
      targetPath: "/Output/2026-01-01__synthesis__run-001.md",
      sourceRoots: ["/Source"],
      contents: encoder.encode("synthesis"),
    });
    expect(uploaded.revision).toMatch(/^mock-rev-/u);
    const changes = await adapter.listFolderChanges(cursor);
    expect(changes.entries).toHaveLength(1);
    expect(changes.entries[0]).toMatchObject({
      kind: "file",
      displayPath: "/Output/2026-01-01__synthesis__run-001.md",
    });
    await expect(
      adapter.uploadArtifact({
        outputRoot: "/Output",
        targetPath: uploaded.displayPath,
        contents: encoder.encode("collision"),
      }),
    ).rejects.toMatchObject({ code: "path_conflict" });
  });

  it("allows only explicitly confirmed revision-preconditioned overwrite", async () => {
    const adapter = createAdapter({
      files: [
        {
          path: "/Output/existing.md",
          contents: encoder.encode("old"),
          revision: "known-revision",
          id: "id:existing",
        },
      ],
    });
    await connect(adapter);
    const overwritten = await adapter.overwriteArtifactRevision({
      outputRoot: "/Output",
      targetPath: "/Output/existing.md",
      contents: encoder.encode("new"),
      expectedRevision: "known-revision",
      confirmed: true,
    });
    expect(overwritten.revision).not.toBe("known-revision");
    await expect(
      adapter.overwriteArtifactRevision({
        outputRoot: "/Output",
        targetPath: "/Output/existing.md",
        contents: encoder.encode("stale"),
        expectedRevision: "known-revision",
        confirmed: true,
      }),
    ).rejects.toMatchObject({ code: "stale_revision" });
  });

  it("uses upload sessions above the single-request threshold", async () => {
    const adapter = createAdapter({
      limits: {
        singleUploadLimitBytes: 4,
        sessionChunkBytes: 3,
        maxUploadBytes: 100,
      },
    });
    await connect(adapter);
    const contents = encoder.encode("0123456789");
    const uploaded = await adapter.uploadArtifact({
      outputRoot: "/Output",
      targetPath: "/Output/large.md",
      contents,
    });
    expect(uploaded.size).toBe(contents.byteLength);
    const downloaded = await adapter.downloadFile({ pathOrId: uploaded.id });
    expect(downloaded.bytes).toEqual(contents);
  });

  it("blocks output/source overlap, target escape, and post-revoke access", async () => {
    const adapter = createAdapter();
    await connect(adapter);
    await expect(
      adapter.uploadArtifact({
        outputRoot: "/Source/Generated",
        targetPath: "/Source/Generated/run.md",
        sourceRoots: ["/Source"],
        contents: encoder.encode("blocked"),
      }),
    ).rejects.toMatchObject({ code: "output_escape" });
    await expect(
      adapter.uploadArtifact({
        outputRoot: "/Output",
        targetPath: "/Source/run.md",
        contents: encoder.encode("blocked"),
      }),
    ).rejects.toMatchObject({ code: "output_escape" });
    await adapter.revoke();
    await expect(adapter.getCurrentAccount()).rejects.toMatchObject({ code: "revoked" });
  });

  it("maps invalid cursors into a stable recoverable domain error", async () => {
    const adapter = createAdapter();
    await connect(adapter);
    await expect(adapter.continueFolder("unknown-cursor")).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof DropboxAdapterError &&
        error.code === "cursor_invalid" &&
        error.retryable === false,
    );
  });
});
