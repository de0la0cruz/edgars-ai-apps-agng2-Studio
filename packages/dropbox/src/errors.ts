export type DropboxErrorCode =
  | "authentication_required"
  | "revoked"
  | "rate_limited"
  | "cursor_invalid"
  | "path_conflict"
  | "read_only"
  | "not_found"
  | "payload_too_large"
  | "stale_revision"
  | "invalid_response"
  | "invalid_path"
  | "output_escape"
  | "network"
  | "transient"
  | "cancelled"
  | "unknown";

export interface DropboxAdapterErrorOptions {
  code: DropboxErrorCode;
  operation: string;
  retryable: boolean;
  status?: number;
  requestId?: string;
  retryAfterMs?: number;
  cause?: unknown;
}

export class DropboxAdapterError extends Error {
  readonly code: DropboxErrorCode;
  readonly operation: string;
  readonly retryable: boolean;
  readonly status?: number;
  readonly requestId?: string;
  readonly retryAfterMs?: number;

  constructor(message: string, options: DropboxAdapterErrorOptions) {
    super(message, { cause: options.cause });
    this.name = "DropboxAdapterError";
    this.code = options.code;
    this.operation = options.operation;
    this.retryable = options.retryable;
    if (options.status !== undefined) this.status = options.status;
    if (options.requestId !== undefined) this.requestId = options.requestId;
    if (options.retryAfterMs !== undefined) this.retryAfterMs = options.retryAfterMs;
  }
}

export function invalidResponseError(operation: string, cause: unknown): DropboxAdapterError {
  return new DropboxAdapterError("Dropbox returned a response that failed validation.", {
    code: "invalid_response",
    operation,
    retryable: false,
    cause,
  });
}

export function mapDropboxError(error: unknown, operation: string): DropboxAdapterError {
  if (error instanceof DropboxAdapterError) return error;

  if (isAbortError(error)) {
    return new DropboxAdapterError("The Dropbox operation was cancelled.", {
      code: "cancelled",
      operation,
      retryable: false,
      cause: error,
    });
  }

  const record = asRecord(error);
  const status = readNumber(record?.status);
  const headers = asRecord(record?.headers);
  const requestId = readHeader(headers, "x-dropbox-request-id");
  const retryAfterMs = parseRetryAfter(readHeader(headers, "retry-after"));
  const tags = collectTags(record?.error ?? error);

  const options = {
    operation,
    ...(status === undefined ? {} : { status }),
    ...(requestId === undefined ? {} : { requestId }),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    cause: error,
  };

  if (status === 401 || tags.has("expired_access_token")) {
    return new DropboxAdapterError("The Dropbox authorization is expired or revoked.", {
      ...options,
      code: tags.has("expired_access_token") ? "authentication_required" : "revoked",
      retryable: false,
    });
  }
  if (status === 429 || tags.has("too_many_requests") || tags.has("rate_limit")) {
    return new DropboxAdapterError("Dropbox rate-limited the operation.", {
      ...options,
      code: "rate_limited",
      retryable: true,
    });
  }
  if (tags.has("reset") || tags.has("invalid_cursor")) {
    return new DropboxAdapterError("The Dropbox synchronization cursor is invalid.", {
      ...options,
      code: "cursor_invalid",
      retryable: false,
    });
  }
  if (tags.has("payload_too_large") || tags.has("too_large")) {
    return new DropboxAdapterError("The Dropbox payload exceeds the supported limit.", {
      ...options,
      code: "payload_too_large",
      retryable: false,
    });
  }
  if (
    tags.has("no_write_permission") ||
    tags.has("insufficient_permissions") ||
    tags.has("not_authorized")
  ) {
    return new DropboxAdapterError("The Dropbox destination is read-only.", {
      ...options,
      code: "read_only",
      retryable: false,
    });
  }
  if (tags.has("not_found") || status === 404) {
    return new DropboxAdapterError("The requested Dropbox item was not found.", {
      ...options,
      code: "not_found",
      retryable: false,
    });
  }
  if (tags.has("conflict")) {
    return new DropboxAdapterError("The Dropbox target conflicts with an existing item.", {
      ...options,
      code: "path_conflict",
      retryable: false,
    });
  }
  if (status !== undefined && status >= 500) {
    return new DropboxAdapterError("Dropbox temporarily failed the operation.", {
      ...options,
      code: "transient",
      retryable: true,
    });
  }
  if (error instanceof TypeError) {
    return new DropboxAdapterError("The Dropbox network request failed.", {
      ...options,
      code: "network",
      retryable: true,
    });
  }
  return new DropboxAdapterError("The Dropbox operation failed.", {
    ...options,
    code: "unknown",
    retryable: false,
  });
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readHeader(
  headers: Record<string, unknown> | undefined,
  name: string,
): string | undefined {
  if (headers === undefined) return undefined;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name && typeof value === "string") return value;
  }
  const getter = headers.get;
  if (typeof getter === "function") {
    const value: unknown = Reflect.apply(getter, headers, [name]);
    return typeof value === "string" ? value : undefined;
  }
  return undefined;
}

function parseRetryAfter(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1_000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function collectTags(root: unknown): Set<string> {
  const tags = new Set<string>();
  const queue: Array<{ value: unknown; depth: number }> = [{ value: root, depth: 0 }];
  let visited = 0;
  while (queue.length > 0 && visited < 256) {
    const current = queue.shift();
    if (current === undefined) break;
    visited += 1;
    if (current.depth > 8) continue;
    const record = asRecord(current.value);
    if (record === undefined) continue;
    const tag = record[".tag"];
    if (typeof tag === "string") tags.add(tag);
    for (const value of Object.values(record)) {
      if (typeof value === "object" && value !== null) {
        queue.push({ value, depth: current.depth + 1 });
      }
    }
  }
  return tags;
}
