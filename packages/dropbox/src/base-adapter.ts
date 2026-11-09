import { z } from "zod";
import { DropboxAdapterError, invalidResponseError, mapDropboxError } from "./errors";
import {
  assertOutputPathContained,
  assertOutputRootSeparate,
  normalizeDropboxPathOrId,
  toSdkDropboxPath,
} from "./paths";
import {
  mapSdkFileMetadata,
  mapSdkMetadata,
  sdkAccountSchema,
  sdkConcreteFileMetadataSchema,
  sdkDownloadResultSchema,
  sdkListFolderResultSchema,
  sdkResponseSchema,
  sdkUploadSessionStartResultSchema,
} from "./types";
import type {
  DropboxAccount,
  DropboxAdapter,
  DropboxDownloadInput,
  DropboxDownloadedFile,
  DropboxFolderListing,
  DropboxListFolderInput,
  DropboxListPage,
  DropboxOAuthCallback,
  DropboxOAuthTokenSet,
  DropboxOAuthTransaction,
  DropboxRevisionOverwriteInput,
  DropboxUploadInput,
  DropboxFileEntry,
} from "./types";

const MEBIBYTE = 1_048_576;
const DEFAULT_SINGLE_UPLOAD_LIMIT = 150 * MEBIBYTE;
const DEFAULT_SESSION_CHUNK_SIZE = 8 * MEBIBYTE;
const DROPBOX_MAX_SESSION_FILE_SIZE = 350 * 1_000_000_000;

export interface DropboxAdapterLimits {
  maxPages?: number;
  maxEntries?: number;
  maxDownloadBytes?: number;
  maxUploadBytes?: number;
  singleUploadLimitBytes?: number;
  sessionChunkBytes?: number;
}

export interface DropboxRawTransport {
  usersGetCurrentAccount(): Promise<unknown>;
  filesListFolder(input: Readonly<Record<string, unknown>>): Promise<unknown>;
  filesListFolderContinue(input: Readonly<Record<string, unknown>>): Promise<unknown>;
  filesDownload(input: Readonly<Record<string, unknown>>): Promise<unknown>;
  filesUpload(input: Readonly<Record<string, unknown>>): Promise<unknown>;
  filesUploadSessionStart(input: Readonly<Record<string, unknown>>): Promise<unknown>;
  filesUploadSessionAppendV2(input: Readonly<Record<string, unknown>>): Promise<unknown>;
  filesUploadSessionFinish(input: Readonly<Record<string, unknown>>): Promise<unknown>;
  authTokenRevoke(): Promise<unknown>;
}

interface ResolvedLimits {
  maxPages: number;
  maxEntries: number;
  maxDownloadBytes: number;
  maxUploadBytes: number;
  singleUploadLimitBytes: number;
  sessionChunkBytes: number;
}

export abstract class BaseDropboxAdapter implements DropboxAdapter {
  readonly #transport: DropboxRawTransport;
  readonly #limits: ResolvedLimits;

  protected constructor(transport: DropboxRawTransport, limits: DropboxAdapterLimits = {}) {
    this.#transport = transport;
    this.#limits = resolveLimits(limits);
  }

  abstract beginOAuth(state?: string): Promise<DropboxOAuthTransaction>;
  abstract exchangeOAuthCode(callback: DropboxOAuthCallback): Promise<DropboxOAuthTokenSet>;

  async getCurrentAccount(): Promise<DropboxAccount> {
    const response = await this.#call("get_current_account", () =>
      this.#transport.usersGetCurrentAccount(),
    );
    const account = parseSdkResponse("get_current_account", sdkAccountSchema, response);
    return {
      accountId: account.account_id,
      displayName: account.name.display_name,
      ...(account.email === undefined ? {} : { email: account.email }),
      ...(account.email_verified === undefined ? {} : { emailVerified: account.email_verified }),
      ...(account.disabled === undefined ? {} : { disabled: account.disabled }),
      ...(account.country === undefined ? {} : { country: account.country }),
      ...(account.locale === undefined ? {} : { locale: account.locale }),
    };
  }

  async listFolderPage(input: DropboxListFolderInput): Promise<DropboxListPage> {
    const response = await this.#call("list_folder", () =>
      this.#transport.filesListFolder({
        path: toSdkDropboxPath(input.path),
        recursive: input.recursive ?? true,
        include_deleted: input.includeDeleted ?? true,
        include_media_info: false,
        include_has_explicit_shared_members: false,
        include_mounted_folders: true,
      }),
    );
    return parseListPage("list_folder", response);
  }

  async continueFolder(cursor: string): Promise<DropboxListPage> {
    const validCursor = z.string().min(1).max(16_384).parse(cursor);
    const response = await this.#call("list_folder_continue", () =>
      this.#transport.filesListFolderContinue({ cursor: validCursor }),
    );
    return parseListPage("list_folder_continue", response);
  }

  async listFolderSnapshot(input: DropboxListFolderInput): Promise<DropboxFolderListing> {
    return this.#collectPages(await this.listFolderPage(input));
  }

  async listFolderChanges(cursor: string): Promise<DropboxFolderListing> {
    return this.#collectPages(await this.continueFolder(cursor));
  }

  async downloadFile(input: DropboxDownloadInput): Promise<DropboxDownloadedFile> {
    const path = normalizeDropboxPathOrId(input.pathOrId);
    const configuredLimit = input.maxBytes ?? this.#limits.maxDownloadBytes;
    const maxBytes = z.number().int().positive().safe().parse(configuredLimit);
    if (maxBytes > this.#limits.maxDownloadBytes) {
      throw new DropboxAdapterError("The requested download limit exceeds application policy.", {
        code: "payload_too_large",
        operation: "download",
        retryable: false,
      });
    }
    const expectedRevision =
      input.expectedRevision === undefined
        ? undefined
        : z.string().min(1).max(512).parse(input.expectedRevision);
    // Dropbox deprecated the separate `rev` argument for /files/download.
    // Address the immutable revision directly and then verify that the
    // returned metadata still belongs to the file identity we authorized.
    const downloadPath = expectedRevision === undefined ? path : `rev:${expectedRevision}`;
    const response = await this.#call("download", () =>
      this.#transport.filesDownload({ path: downloadPath }),
    );
    const result = parseSdkResponse("download", sdkDownloadResultSchema, response);
    if (expectedRevision !== undefined && result.rev !== expectedRevision) {
      throw new DropboxAdapterError(
        "The downloaded Dropbox revision does not match the frozen source.",
        {
          code: "stale_revision",
          operation: "download",
          retryable: false,
        },
      );
    }
    if (path.startsWith("id:") && result.id !== path) {
      throw new DropboxAdapterError(
        "The downloaded Dropbox revision belongs to a different frozen source.",
        {
          code: "stale_revision",
          operation: "download",
          retryable: false,
        },
      );
    }
    if (result.size > maxBytes || result.fileBinary.byteLength > maxBytes) {
      throw new DropboxAdapterError("The Dropbox download exceeds the configured size limit.", {
        code: "payload_too_large",
        operation: "download",
        retryable: false,
      });
    }
    if (result.size !== result.fileBinary.byteLength) {
      throw invalidResponseError("download", new Error("Dropbox byte count mismatch"));
    }
    return {
      metadata: mapSdkFileMetadata(result),
      bytes: new Uint8Array(result.fileBinary),
    };
  }

  uploadArtifact(input: DropboxUploadInput): Promise<DropboxFileEntry> {
    return this.#writeArtifact(input, {
      mode: "add",
      strict_conflict: true,
      autorename: false,
    });
  }

  async overwriteArtifactRevision(input: DropboxRevisionOverwriteInput): Promise<DropboxFileEntry> {
    if (input.confirmed !== true) {
      throw new DropboxAdapterError("Revision overwrite requires explicit confirmation.", {
        code: "stale_revision",
        operation: "overwrite_revision",
        retryable: false,
      });
    }
    const revision = z.string().min(1).max(512).parse(input.expectedRevision);
    try {
      return await this.#writeArtifact(input, {
        mode: { ".tag": "update", update: revision },
        strict_conflict: true,
        autorename: false,
      });
    } catch (error) {
      if (error instanceof DropboxAdapterError && error.code === "path_conflict") {
        throw new DropboxAdapterError("The Dropbox artifact changed since it was approved.", {
          code: "stale_revision",
          operation: "overwrite_revision",
          retryable: false,
          ...(error.status === undefined ? {} : { status: error.status }),
          ...(error.requestId === undefined ? {} : { requestId: error.requestId }),
          cause: error,
        });
      }
      throw error;
    }
  }

  async revoke(): Promise<void> {
    const response = await this.#call("revoke", () => this.#transport.authTokenRevoke());
    parseSdkResponse("revoke", z.undefined(), response);
  }

  async #collectPages(first: DropboxListPage): Promise<DropboxFolderListing> {
    const entries = [...first.entries];
    let cursor = first.cursor;
    let hasMore = first.hasMore;
    let pages = 1;
    this.#enforceListingLimits(pages, entries.length);
    while (hasMore) {
      const next = await this.continueFolder(cursor);
      entries.push(...next.entries);
      cursor = next.cursor;
      hasMore = next.hasMore;
      pages += 1;
      this.#enforceListingLimits(pages, entries.length);
    }
    return { entries, cursor, pages };
  }

  #enforceListingLimits(pages: number, entries: number): void {
    if (pages > this.#limits.maxPages || entries > this.#limits.maxEntries) {
      throw new DropboxAdapterError("The Dropbox listing exceeds application limits.", {
        code: "payload_too_large",
        operation: "list_folder",
        retryable: false,
      });
    }
  }

  async #writeArtifact(
    input: DropboxUploadInput,
    commitMode: Readonly<Record<string, unknown>>,
  ): Promise<DropboxFileEntry> {
    assertOutputRootSeparate(input.outputRoot, input.sourceRoots);
    const path = assertOutputPathContained(input.outputRoot, input.targetPath);
    if (
      !(input.contents instanceof Uint8Array) ||
      input.contents.byteLength > this.#limits.maxUploadBytes
    ) {
      throw new DropboxAdapterError("The Dropbox artifact exceeds the configured upload limit.", {
        code: "payload_too_large",
        operation: "upload",
        retryable: false,
      });
    }
    const commit = {
      path,
      ...commitMode,
      mute: input.mute ?? false,
    };

    if (input.contents.byteLength <= this.#limits.singleUploadLimitBytes) {
      const response = await this.#call("upload", () =>
        this.#transport.filesUpload({ ...commit, contents: input.contents }),
      );
      return mapSdkFileMetadata(
        parseSdkResponse("upload", sdkConcreteFileMetadataSchema, response),
      );
    }
    return this.#uploadSession(input.contents, commit);
  }

  async #uploadSession(
    contents: Uint8Array,
    commit: Readonly<Record<string, unknown>>,
  ): Promise<DropboxFileEntry> {
    const chunkSize = this.#limits.sessionChunkBytes;
    const firstChunk = contents.subarray(0, Math.min(chunkSize, contents.byteLength));
    const startResponse = await this.#call("upload_session_start", () =>
      this.#transport.filesUploadSessionStart({ close: false, contents: firstChunk }),
    );
    const start = parseSdkResponse(
      "upload_session_start",
      sdkUploadSessionStartResultSchema,
      startResponse,
    );
    let offset = firstChunk.byteLength;

    while (contents.byteLength - offset > chunkSize) {
      const next = contents.subarray(offset, offset + chunkSize);
      const appendResponse = await this.#call("upload_session_append", () =>
        this.#transport.filesUploadSessionAppendV2({
          cursor: { session_id: start.session_id, offset },
          close: false,
          contents: next,
        }),
      );
      parseSdkResponse("upload_session_append", z.undefined(), appendResponse);
      offset += next.byteLength;
    }

    const finalChunk = contents.subarray(offset);
    const finishResponse = await this.#call("upload_session_finish", () =>
      this.#transport.filesUploadSessionFinish({
        cursor: { session_id: start.session_id, offset },
        commit,
        contents: finalChunk,
      }),
    );
    return mapSdkFileMetadata(
      parseSdkResponse("upload_session_finish", sdkConcreteFileMetadataSchema, finishResponse),
    );
  }

  async #call<T>(operation: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      throw mapDropboxError(error, operation);
    }
  }
}

function parseSdkResponse<T extends z.ZodType>(
  operation: string,
  resultSchema: T,
  response: unknown,
): z.output<T> {
  try {
    const parsed = sdkResponseSchema(resultSchema).parse(response) as unknown as {
      result: z.output<T>;
    };
    return parsed.result;
  } catch (error) {
    throw invalidResponseError(operation, error);
  }
}

function parseListPage(operation: string, response: unknown): DropboxListPage {
  const result = parseSdkResponse(operation, sdkListFolderResultSchema, response);
  return {
    entries: result.entries.map(mapSdkMetadata),
    cursor: result.cursor,
    hasMore: result.has_more,
  };
}

function resolveLimits(limits: DropboxAdapterLimits): ResolvedLimits {
  const positiveSafeInteger = z.number().int().positive().safe();
  const resolved = {
    maxPages: positiveSafeInteger.parse(limits.maxPages ?? 10_000),
    maxEntries: positiveSafeInteger.parse(limits.maxEntries ?? 1_000_000),
    maxDownloadBytes: positiveSafeInteger.parse(limits.maxDownloadBytes ?? 100 * MEBIBYTE),
    maxUploadBytes: positiveSafeInteger.parse(limits.maxUploadBytes ?? 512 * MEBIBYTE),
    singleUploadLimitBytes: positiveSafeInteger.parse(
      limits.singleUploadLimitBytes ?? DEFAULT_SINGLE_UPLOAD_LIMIT,
    ),
    sessionChunkBytes: positiveSafeInteger.parse(
      limits.sessionChunkBytes ?? DEFAULT_SESSION_CHUNK_SIZE,
    ),
  };
  if (
    resolved.singleUploadLimitBytes > DEFAULT_SINGLE_UPLOAD_LIMIT ||
    resolved.sessionChunkBytes > DEFAULT_SINGLE_UPLOAD_LIMIT ||
    resolved.maxUploadBytes > DROPBOX_MAX_SESSION_FILE_SIZE
  ) {
    throw new Error("Dropbox adapter limits exceed official Dropbox API limits.");
  }
  return resolved;
}
