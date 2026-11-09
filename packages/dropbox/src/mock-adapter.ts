import { createHash } from "node:crypto";
import { z } from "zod";
import { BaseDropboxAdapter } from "./base-adapter";
import type { DropboxAdapterLimits, DropboxRawTransport } from "./base-adapter";
import { DropboxAdapterError } from "./errors";
import {
  assertValidOAuthState,
  derivePkceChallenge,
  generateOAuthState,
  generatePkceVerifier,
  hashOAuthState,
  oauthStateSchema,
  pkceVerifierSchema,
  validateDropboxAuthorizationUrl,
  validateDropboxRedirectUri,
} from "./oauth";
import type { RandomBytes } from "./oauth";
import { normalizeDropboxPath } from "./paths";
import { DROPBOX_REQUIRED_SCOPES } from "./types";
import type { DropboxOAuthCallback, DropboxOAuthTokenSet, DropboxOAuthTransaction } from "./types";

const mockFileInputSchema = z.object({
  path: z.string(),
  contents: z.instanceof(Uint8Array),
  id: z.string().startsWith("id:").optional(),
  revision: z.string().min(1).optional(),
  clientModified: z.iso.datetime().optional(),
  serverModified: z.iso.datetime().optional(),
});

export type MockDropboxFileInput = z.input<typeof mockFileInputSchema>;

export interface MockDropboxAdapterOptions {
  files?: readonly MockDropboxFileInput[];
  folders?: readonly string[];
  redirectUri?: string;
  authorizationCode?: string;
  pageSize?: number;
  initiallyConnected?: boolean;
  now?: () => Date;
  randomBytes?: RandomBytes;
  limits?: DropboxAdapterLimits;
}

interface MockFile {
  path: string;
  pathLower: string;
  contents: Uint8Array;
  id: string;
  revision: string;
  clientModified: string;
  serverModified: string;
}

interface MockChange {
  version: number;
  metadata: Record<string, unknown>;
}

interface CursorScope {
  path: string;
  recursive: boolean;
  includeDeleted: boolean;
}

type CursorState =
  | { kind: "page"; response: Record<string, unknown> }
  | { kind: "sync"; scope: CursorScope; version: number };

interface MockOAuthRecord {
  verifier: string;
  expiresAt: string;
  consumed: boolean;
}

export class MockDropboxAdapter extends BaseDropboxAdapter {
  readonly #raw: MockDropboxRawTransport;
  readonly #redirectUri: string;
  readonly #authorizationCode: string;
  readonly #now: () => Date;
  readonly #randomBytes: RandomBytes;
  readonly #oauth = new Map<string, MockOAuthRecord>();

  constructor(options: MockDropboxAdapterOptions = {}) {
    const now = options.now ?? (() => new Date("2026-01-01T00:00:00.000Z"));
    const raw = new MockDropboxRawTransport({ ...options, now });
    super(raw, options.limits);
    this.#raw = raw;
    this.#redirectUri = validateDropboxRedirectUri(
      options.redirectUri ?? "http://localhost:3000/api/dropbox/callback",
    );
    this.#authorizationCode = options.authorizationCode ?? "mock-dropbox-authorization-code";
    this.#now = now;
    this.#randomBytes = options.randomBytes ?? createDeterministicRandomBytes();
  }

  async beginOAuth(stateInput?: string): Promise<DropboxOAuthTransaction> {
    await Promise.resolve();
    const state =
      stateInput === undefined
        ? generateOAuthState(this.#randomBytes)
        : oauthStateSchema.parse(stateInput);
    const codeVerifier = generatePkceVerifier(this.#randomBytes);
    const expiresAt = new Date(this.#now().valueOf() + 10 * 60_000).toISOString();
    const stateHash = hashOAuthState(state);
    const url = new URL("https://www.dropbox.com/oauth2/authorize");
    url.searchParams.set("client_id", "mock-dropbox-app-key");
    url.searchParams.set("redirect_uri", this.#redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("token_access_type", "offline");
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("code_challenge", derivePkceChallenge(codeVerifier));
    url.searchParams.set("scope", DROPBOX_REQUIRED_SCOPES.join(" "));
    const authorizationUrl = validateDropboxAuthorizationUrl({
      authorizationUrl: url.toString(),
      redirectUri: this.#redirectUri,
      state,
      codeVerifier,
    });
    this.#oauth.set(stateHash, { verifier: codeVerifier, expiresAt, consumed: false });
    return { authorizationUrl, state, stateHash, codeVerifier, expiresAt };
  }

  async exchangeOAuthCode(callback: DropboxOAuthCallback): Promise<DropboxOAuthTokenSet> {
    await Promise.resolve();
    assertValidOAuthState({
      receivedState: callback.receivedState,
      expectedStateHash: callback.expectedStateHash,
      expiresAt: callback.stateExpiresAt,
      now: this.#now(),
    });
    const record = this.#oauth.get(callback.expectedStateHash);
    if (
      callback.code !== this.#authorizationCode ||
      record === undefined ||
      record.consumed ||
      record.expiresAt !== callback.stateExpiresAt ||
      record.verifier !== pkceVerifierSchema.parse(callback.codeVerifier)
    ) {
      throw new DropboxAdapterError("The mock Dropbox OAuth exchange was rejected.", {
        code: "authentication_required",
        operation: "oauth_exchange",
        retryable: false,
      });
    }
    record.consumed = true;
    this.#raw.connect();
    return {
      accessToken: "mock-access-token-not-a-secret",
      refreshToken: "mock-refresh-token-not-a-secret",
      accessTokenExpiresAt: new Date(this.#now().valueOf() + 14_400_000).toISOString(),
      accountId: "dbid:mock-account",
      uid: "mock-uid",
      scopes: [...DROPBOX_REQUIRED_SCOPES],
    };
  }

  simulateSourceUpsert(input: MockDropboxFileInput): void {
    this.#raw.simulateUpsert(mockFileInputSchema.parse(input));
  }

  simulateSourceDelete(path: string): void {
    this.#raw.simulateDelete(path);
  }

  simulateSourceMove(fromPath: string, toPath: string): void {
    this.#raw.simulateMove(fromPath, toPath);
  }
}

class MockDropboxRawTransport implements DropboxRawTransport {
  readonly #files = new Map<string, MockFile>();
  readonly #folders = new Set<string>();
  readonly #cursors = new Map<string, CursorState>();
  readonly #changes: MockChange[] = [];
  readonly #sessions = new Map<string, Uint8Array[]>();
  readonly #pageSize: number;
  readonly #now: () => Date;
  #connected: boolean;
  #sequence = 0;
  #version = 0;

  constructor(options: MockDropboxAdapterOptions & { now: () => Date }) {
    this.#pageSize = z
      .number()
      .int()
      .positive()
      .max(2_000)
      .parse(options.pageSize ?? 100);
    this.#connected = options.initiallyConnected ?? false;
    this.#now = options.now;
    this.#folders.add("/");
    for (const folder of options.folders ?? []) this.#addFolder(normalizeDropboxPath(folder));
    for (const inputRaw of options.files ?? []) {
      const input = mockFileInputSchema.parse(inputRaw);
      this.#seedFile(input);
    }
  }

  connect(): void {
    this.#connected = true;
  }

  simulateUpsert(input: z.output<typeof mockFileInputSchema>): void {
    this.#assertConnected();
    const path = normalizeDropboxPath(input.path);
    const existing = this.#files.get(path.toLowerCase());
    this.#addFolder(parentPath(path));
    const sequence = this.#nextSequence();
    const now = this.#now().toISOString();
    const file: MockFile = {
      path,
      pathLower: path.toLowerCase(),
      contents: new Uint8Array(input.contents),
      id: input.id ?? existing?.id ?? `id:mock-${sequence}`,
      revision: input.revision ?? `mock-rev-${sequence}`,
      clientModified: input.clientModified ?? now,
      serverModified: input.serverModified ?? now,
    };
    this.#files.set(file.pathLower, file);
    this.#recordChange(this.#fileMetadata(file));
  }

  simulateDelete(pathInput: string): void {
    this.#assertConnected();
    const path = normalizeDropboxPath(pathInput);
    const existing = this.#files.get(path.toLowerCase());
    if (existing === undefined) throw mockNotFoundError();
    this.#files.delete(existing.pathLower);
    this.#recordChange({
      ".tag": "deleted",
      name: existing.path.slice(existing.path.lastIndexOf("/") + 1),
      path_lower: existing.pathLower,
      path_display: existing.path,
    });
  }

  simulateMove(fromPathInput: string, toPathInput: string): void {
    this.#assertConnected();
    const fromPath = normalizeDropboxPath(fromPathInput);
    const toPath = normalizeDropboxPath(toPathInput);
    const existing = this.#files.get(fromPath.toLowerCase());
    if (existing === undefined || this.#files.has(toPath.toLowerCase())) throw mockConflictError();
    this.#files.delete(existing.pathLower);
    this.#recordChange({
      ".tag": "deleted",
      name: existing.path.slice(existing.path.lastIndexOf("/") + 1),
      path_lower: existing.pathLower,
      path_display: existing.path,
    });
    this.#addFolder(parentPath(toPath));
    const moved: MockFile = {
      ...existing,
      path: toPath,
      pathLower: toPath.toLowerCase(),
      serverModified: this.#now().toISOString(),
    };
    this.#files.set(moved.pathLower, moved);
    this.#recordChange(this.#fileMetadata(moved));
  }

  usersGetCurrentAccount(): Promise<unknown> {
    this.#assertConnected();
    return Promise.resolve({
      status: 200,
      result: {
        account_id: "dbid:mock-account",
        name: { display_name: "AG:NG Mock User" },
        email: "mock@example.invalid",
        email_verified: true,
        disabled: false,
        country: "US",
        locale: "en",
      },
    });
  }

  filesListFolder(input: Readonly<Record<string, unknown>>): Promise<unknown> {
    this.#assertConnected();
    const sdkPath = z.string().parse(input.path);
    const path = sdkPath === "" ? "/" : normalizeDropboxPath(sdkPath);
    const scope: CursorScope = {
      path,
      recursive: z.boolean().parse(input.recursive),
      includeDeleted: z.boolean().parse(input.include_deleted),
    };
    const entries = this.#snapshotEntries(scope);
    return Promise.resolve(this.#paginate(entries, scope, this.#version));
  }

  filesListFolderContinue(input: Readonly<Record<string, unknown>>): Promise<unknown> {
    this.#assertConnected();
    const cursor = z.string().min(1).parse(input.cursor);
    const state = this.#cursors.get(cursor);
    if (state === undefined) throw mockCursorResetError();
    if (state.kind === "page") return Promise.resolve(state.response);
    const entries = this.#changes
      .filter((change) => change.version > state.version)
      .filter((change) => this.#metadataInScope(change.metadata, state.scope))
      .map((change) => change.metadata);
    return Promise.resolve(this.#paginate(entries, state.scope, this.#version));
  }

  filesDownload(input: Readonly<Record<string, unknown>>): Promise<unknown> {
    this.#assertConnected();
    const pathOrId = z.string().parse(input.path);
    const revisionPath = pathOrId.startsWith("rev:") ? pathOrId.slice(4) : undefined;
    const file =
      revisionPath !== undefined
        ? [...this.#files.values()].find((candidate) => candidate.revision === revisionPath)
        : pathOrId.startsWith("id:")
          ? [...this.#files.values()].find((candidate) => candidate.id === pathOrId)
          : this.#files.get(normalizeDropboxPath(pathOrId).toLowerCase());
    if (file === undefined) throw mockNotFoundError();
    const requestedRevision = revisionPath ?? input.rev;
    if (requestedRevision !== undefined && requestedRevision !== file.revision) {
      throw mockNotFoundError();
    }
    return Promise.resolve({
      status: 200,
      result: { ...this.#fileMetadata(file), fileBinary: new Uint8Array(file.contents) },
    });
  }

  filesUpload(input: Readonly<Record<string, unknown>>): Promise<unknown> {
    this.#assertConnected();
    return Promise.resolve(this.#commitUpload(input));
  }

  filesUploadSessionStart(input: Readonly<Record<string, unknown>>): Promise<unknown> {
    this.#assertConnected();
    const contents = z.instanceof(Uint8Array).parse(input.contents);
    const sessionId = `mock-session-${this.#nextSequence()}`;
    this.#sessions.set(sessionId, [new Uint8Array(contents)]);
    return Promise.resolve({ status: 200, result: { session_id: sessionId } });
  }

  filesUploadSessionAppendV2(input: Readonly<Record<string, unknown>>): Promise<unknown> {
    this.#assertConnected();
    const cursor = parseSessionCursor(input.cursor);
    const chunks = this.#sessions.get(cursor.sessionId);
    if (chunks === undefined || byteLength(chunks) !== cursor.offset) throw mockOffsetError();
    const contents = z.instanceof(Uint8Array).parse(input.contents);
    chunks.push(new Uint8Array(contents));
    return Promise.resolve({ status: 200, result: undefined });
  }

  filesUploadSessionFinish(input: Readonly<Record<string, unknown>>): Promise<unknown> {
    this.#assertConnected();
    const cursor = parseSessionCursor(input.cursor);
    const chunks = this.#sessions.get(cursor.sessionId);
    if (chunks === undefined || byteLength(chunks) !== cursor.offset) throw mockOffsetError();
    chunks.push(new Uint8Array(z.instanceof(Uint8Array).parse(input.contents)));
    this.#sessions.delete(cursor.sessionId);
    const commit = z.record(z.string(), z.unknown()).parse(input.commit);
    return Promise.resolve(this.#commitUpload({ ...commit, contents: concatenate(chunks) }));
  }

  authTokenRevoke(): Promise<unknown> {
    this.#assertConnected();
    this.#connected = false;
    return Promise.resolve({ status: 200, result: undefined });
  }

  #seedFile(input: z.output<typeof mockFileInputSchema>): void {
    const path = normalizeDropboxPath(input.path);
    const parent = parentPath(path);
    this.#addFolder(parent);
    const sequence = this.#nextSequence();
    const now = this.#now().toISOString();
    const file: MockFile = {
      path,
      pathLower: path.toLowerCase(),
      contents: new Uint8Array(input.contents),
      id: input.id ?? `id:mock-${sequence}`,
      revision: input.revision ?? `mock-rev-${sequence}`,
      clientModified: input.clientModified ?? now,
      serverModified: input.serverModified ?? now,
    };
    this.#files.set(file.pathLower, file);
  }

  #addFolder(path: string): void {
    let current = normalizeDropboxPath(path);
    while (true) {
      this.#folders.add(current);
      if (current === "/") return;
      current = parentPath(current);
    }
  }

  #snapshotEntries(scope: CursorScope): Record<string, unknown>[] {
    const folders = [...this.#folders]
      .filter((path) => path !== "/" && this.#pathInScope(path, scope))
      .map((path) => this.#folderMetadata(path));
    const files = [...this.#files.values()]
      .filter((file) => this.#pathInScope(file.path, scope))
      .map((file) => this.#fileMetadata(file));
    return [...folders, ...files].sort((left, right) =>
      z.string().parse(left.path_lower).localeCompare(z.string().parse(right.path_lower)),
    );
  }

  #metadataInScope(metadata: Record<string, unknown>, scope: CursorScope): boolean {
    if (metadata[".tag"] === "deleted" && !scope.includeDeleted) return false;
    return this.#pathInScope(z.string().parse(metadata.path_display), scope);
  }

  #pathInScope(candidate: string, scope: CursorScope): boolean {
    const root = scope.path.toLowerCase();
    const lower = candidate.toLowerCase();
    if (lower === root) return false;
    if (root !== "/" && !lower.startsWith(`${root}/`)) return false;
    if (scope.recursive) return true;
    const relative = root === "/" ? lower.slice(1) : lower.slice(root.length + 1);
    return !relative.includes("/");
  }

  #paginate(
    entries: Record<string, unknown>[],
    scope: CursorScope,
    version: number,
  ): Record<string, unknown> {
    const finalCursor = this.#newCursor({ kind: "sync", scope, version });
    const pageResponses: Record<string, unknown>[] = [];
    for (let offset = 0; offset < entries.length; offset += this.#pageSize) {
      pageResponses.push({
        status: 200,
        result: {
          entries: entries.slice(offset, offset + this.#pageSize),
          cursor: "",
          has_more: offset + this.#pageSize < entries.length,
        },
      });
    }
    if (pageResponses.length === 0) {
      return { status: 200, result: { entries: [], cursor: finalCursor, has_more: false } };
    }
    for (let index = pageResponses.length - 1; index >= 0; index -= 1) {
      const response = pageResponses[index];
      if (response === undefined) continue;
      const result = z.record(z.string(), z.unknown()).parse(response.result);
      if (index === pageResponses.length - 1) {
        result.cursor = finalCursor;
      } else {
        const nextResponse = pageResponses[index + 1];
        if (nextResponse === undefined) throw new Error("Mock pagination invariant failed.");
        result.cursor = this.#newCursor({ kind: "page", response: nextResponse });
      }
      response.result = result;
    }
    const first = pageResponses[0];
    if (first === undefined) throw new Error("Mock pagination invariant failed.");
    return first;
  }

  #commitUpload(input: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const path = normalizeDropboxPath(z.string().parse(input.path));
    const contents = new Uint8Array(z.instanceof(Uint8Array).parse(input.contents));
    if (!this.#folders.has(parentPath(path))) throw mockNotFoundError();
    const existing = this.#files.get(path.toLowerCase());
    const mode = input.mode;
    if (mode === "add" && existing !== undefined) throw mockConflictError();
    if (typeof mode === "object" && mode !== null) {
      const update = z
        .object({ ".tag": z.literal("update"), update: z.string().min(1) })
        .parse(mode);
      if (existing === undefined || existing.revision !== update.update) throw mockConflictError();
    } else if (mode !== "add") {
      throw mockConflictError();
    }
    const sequence = this.#nextSequence();
    const now = this.#now().toISOString();
    const file: MockFile = {
      path,
      pathLower: path.toLowerCase(),
      contents,
      id: existing?.id ?? `id:mock-${sequence}`,
      revision: `mock-rev-${sequence}`,
      clientModified: now,
      serverModified: now,
    };
    this.#files.set(file.pathLower, file);
    const metadata = this.#fileMetadata(file);
    this.#recordChange(metadata);
    return { status: 200, result: metadata };
  }

  #recordChange(metadata: Record<string, unknown>): void {
    this.#version += 1;
    this.#changes.push({ version: this.#version, metadata });
  }

  #fileMetadata(file: MockFile): Record<string, unknown> {
    return {
      ".tag": "file",
      id: file.id,
      name: file.path.slice(file.path.lastIndexOf("/") + 1),
      path_lower: file.pathLower,
      path_display: file.path,
      client_modified: file.clientModified,
      server_modified: file.serverModified,
      rev: file.revision,
      size: file.contents.byteLength,
      content_hash: createHash("sha256").update(file.contents).digest("hex"),
      is_downloadable: true,
    };
  }

  #folderMetadata(path: string): Record<string, unknown> {
    return {
      ".tag": "folder",
      id: `id:mock-folder-${createHash("sha256").update(path).digest("hex").slice(0, 16)}`,
      name: path.slice(path.lastIndexOf("/") + 1),
      path_lower: path.toLowerCase(),
      path_display: path,
      sharing_info: { read_only: false },
    };
  }

  #newCursor(state: CursorState): string {
    const cursor = `mock-cursor-${this.#nextSequence()}`;
    this.#cursors.set(cursor, state);
    return cursor;
  }

  #nextSequence(): string {
    this.#sequence += 1;
    return this.#sequence.toString().padStart(8, "0");
  }

  #assertConnected(): void {
    if (!this.#connected) {
      throw createMockSdkError(401, { error: { ".tag": "invalid_access_token" } });
    }
  }
}

function createDeterministicRandomBytes(): RandomBytes {
  let counter = 0;
  return (size) => {
    const output = new Uint8Array(size);
    for (let index = 0; index < size; index += 1) {
      output[index] = (counter + index * 31 + 17) % 256;
    }
    counter += 1;
    return output;
  };
}

function parentPath(path: string): string {
  const index = path.lastIndexOf("/");
  return index <= 0 ? "/" : path.slice(0, index);
}

function parseSessionCursor(value: unknown): { sessionId: string; offset: number } {
  const parsed = z
    .object({ session_id: z.string().min(1), offset: z.number().int().nonnegative().safe() })
    .parse(value);
  return { sessionId: parsed.session_id, offset: parsed.offset };
}

function byteLength(chunks: readonly Uint8Array[]): number {
  return chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
}

function concatenate(chunks: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(byteLength(chunks));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function mockCursorResetError(): Error {
  return createMockSdkError(409, { error: { ".tag": "reset" } });
}

function mockConflictError(): Error {
  return createMockSdkError(409, {
    error: { ".tag": "path", path: { ".tag": "conflict" } },
  });
}

function mockNotFoundError(): Error {
  return createMockSdkError(409, {
    error: { ".tag": "path", path: { ".tag": "not_found" } },
  });
}

function mockOffsetError(): Error {
  return createMockSdkError(409, { error: { ".tag": "incorrect_offset" } });
}

function createMockSdkError(status: number, error: Record<string, unknown>): Error {
  return Object.assign(new Error("Mock Dropbox SDK failure"), { status, error });
}
