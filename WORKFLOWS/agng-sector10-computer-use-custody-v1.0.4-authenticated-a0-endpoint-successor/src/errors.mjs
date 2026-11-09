export class CustodyError extends Error {
  constructor(code, message, details = undefined) {
    super(message, details === undefined ? undefined : { cause: details });
    this.name = "CustodyError";
    this.code = code;
    this.details = details;
  }
}

export function invariant(condition, code, message, details = undefined) {
  if (!condition) throw new CustodyError(code, message, details);
}

export function asErrorResult(error) {
  if (error instanceof CustodyError) {
    return {
      ok: false,
      terminal: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details })
    };
  }
  return {
    ok: false,
    terminal: "INTERNAL_ERROR",
    message: "The custody service encountered an internal error."
  };
}
