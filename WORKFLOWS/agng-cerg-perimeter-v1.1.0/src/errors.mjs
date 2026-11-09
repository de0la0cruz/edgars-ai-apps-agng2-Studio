export class PerimeterError extends Error {
  constructor(code, exit = 2) {
    super(code);
    this.code = code;
    this.exit = exit;
  }
}
export function requireThat(ok, code, exit = 2) {
  if (!ok) throw new PerimeterError(code, exit);
}
export function safeError(error) {
  return {
    schema: "cerg.perimeter.error.v1",
    status: "BLOCKED",
    error: error instanceof PerimeterError ? error.code : "INTERNAL_OR_IO_ERROR",
    green: false,
    live: false,
    next_exact: "CORRECT_EXACT_INPUT_OR_RESOLVE_HOLD",
  };
}
