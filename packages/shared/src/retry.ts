export interface RetryOptions {
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  signal?: AbortSignal;
  retryable: (error: unknown) => boolean;
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
  random?: () => number;
  retryAfterMs?: (error: unknown) => number | undefined;
}

export interface RetryDelayInput {
  attempt: number;
  baseDelayMs: number;
  maxDelayMs: number;
  random?: () => number;
  retryAfterMs?: number;
}

/** Bounded exponential delay with symmetric jitter and an optional provider minimum. */
export function calculateRetryDelayMs(input: RetryDelayInput): number {
  if (!Number.isInteger(input.attempt) || input.attempt < 1) {
    throw new RangeError("Retry attempt must be a positive integer.");
  }
  if (
    !Number.isFinite(input.baseDelayMs) ||
    input.baseDelayMs < 0 ||
    !Number.isFinite(input.maxDelayMs) ||
    input.maxDelayMs < input.baseDelayMs
  ) {
    throw new RangeError("Retry delay bounds are invalid.");
  }
  const randomValue = Math.max(0, Math.min(1, (input.random ?? Math.random)()));
  const exponential = Math.min(input.maxDelayMs, input.baseDelayMs * 2 ** (input.attempt - 1));
  const jittered = Math.round(exponential * (0.75 + randomValue * 0.5));
  const providerMinimum =
    input.retryAfterMs === undefined || !Number.isFinite(input.retryAfterMs)
      ? 0
      : Math.max(0, Math.round(input.retryAfterMs));
  return Math.min(input.maxDelayMs, Math.max(jittered, providerMinimum));
}

/** Reads standard Retry-After seconds/dates and common millisecond fields without logging them. */
export function retryAfterMsFromError(
  error: unknown,
  now: number = Date.now(),
): number | undefined {
  const record = asRecord(error);
  const direct = finiteNumber(record?.retryAfterMs) ?? finiteNumber(record?.retry_after_ms);
  if (direct !== undefined) return Math.max(0, Math.round(direct));
  const headers = record?.headers ?? asRecord(record?.response)?.headers;
  const millisecondHeader = readHeader(headers, "retry-after-ms");
  const millisecondValue = millisecondHeader === undefined ? undefined : Number(millisecondHeader);
  if (millisecondValue !== undefined && Number.isFinite(millisecondValue)) {
    return Math.max(0, Math.round(millisecondValue));
  }
  const header = readHeader(headers, "retry-after");
  if (header === undefined) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1_000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

export async function withRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const random = options.random ?? Math.random;
  let lastError: unknown;

  for (let attempt = 1; attempt <= options.attempts; attempt += 1) {
    options.signal?.throwIfAborted();
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      if (attempt === options.attempts || !options.retryable(error)) throw error;
      const providerRetryAfterMs = options.retryAfterMs?.(error);
      const delayMs = calculateRetryDelayMs({
        attempt,
        baseDelayMs: options.baseDelayMs,
        maxDelayMs: options.maxDelayMs,
        random,
        ...(providerRetryAfterMs === undefined ? {} : { retryAfterMs: providerRetryAfterMs }),
      });
      options.onRetry?.(error, attempt, delayMs);
      await abortableDelay(delayMs, options.signal);
    }
  }

  throw lastError;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readHeader(headers: unknown, name: string): string | undefined {
  const record = asRecord(headers);
  if (record) {
    for (const [key, value] of Object.entries(record)) {
      if (key.toLocaleLowerCase("en-US") === name && typeof value === "string") return value;
    }
    if (typeof record.get === "function") {
      const value: unknown = Reflect.apply(record.get, headers, [name]);
      if (typeof value === "string") return value;
    }
  }
  return undefined;
}

async function abortableDelay(delayMs: number, signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(resolve, delayMs);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timeout);
        reject(signal.reason instanceof Error ? signal.reason : new Error("Operation aborted"));
      },
      { once: true },
    );
  });
}
