export const AEN_OPERATOR_ERROR_CODES = [
  "AEN_OPERATOR_SCHEMA_INVALID",
  "AEN_RUNTIME_ROOT_NOT_ABSOLUTE",
  "AEN_RUNTIME_ROOT_IN_REPOSITORY",
  "AEN_RUNTIME_ROOT_SYNCHRONIZED",
  "AEN_RUNTIME_PATH_OUTSIDE_ROOT",
  "AEN_RUNTIME_PATH_SYMLINK",
  "AEN_RUNTIME_PATH_SPECIAL",
  "AEN_RUNTIME_PATH_OWNER_MISMATCH",
  "AEN_RUNTIME_DIRECTORY_MODE_INVALID",
  "AEN_RUNTIME_FILE_MODE_INVALID",
  "AEN_RUNTIME_FILE_HARDLINKED",
  "AEN_RUNTIME_FILE_TOO_LARGE",
  "AEN_RUNTIME_FILE_RACE_DETECTED",
  "AEN_RUNTIME_PATH_LINEAGE_CHANGED",
  "AEN_RUNTIME_DURABILITY_FAILED",
  "AEN_SIGNER_AUTHORITY_ROOT_OVERLAP",
  "AEN_SIGNER_AUTHORITY_ROOT_BINDING_MISMATCH",
  "AEN_SIGNER_POLICY_MISMATCH",
  "AEN_SIGNER_HOST_IDENTITY_UNAVAILABLE",
  "AEN_SIGNER_PROCESS_IDENTITY_UNAVAILABLE",
  "AEN_RUNTIME_CURRENT_UID_UNAVAILABLE",
  "AEN_BACKUP_IDENTITIES_NOT_SEPARATE",
  "AEN_RESTORE_MUST_BE_OFFLINE_NON_SIGNING",
  "AEN_SOCKET_NOT_NUMERIC_LOOPBACK",
  "AEN_SIGNER_LEASE_ACTIVE",
  "AEN_SIGNER_LEASE_NOT_FOUND",
  "AEN_SIGNER_LEASE_IDENTITY_MISMATCH",
  "AEN_SIGNER_TRANSITION_BUSY",
  "AEN_SIGNER_TRANSITION_STALE",
  "AEN_SIGNER_TAKEOVER_NOT_EXPLICIT",
  "AEN_SIGNER_TAKEOVER_TOO_EARLY",
  "AEN_SIGNER_OWNER_STILL_ALIVE",
  "AEN_SIGNER_OWNER_HOST_MISMATCH",
  "AEN_SIGNER_POSITIVE_FENCE_REQUIRED",
  "AEN_SIGNER_POSITIVE_FENCE_INVALID",
  "AEN_SIGNER_POSITIVE_FENCE_EXPIRED",
  "AEN_SIGNER_FENCING_AUTHORITY_MISMATCH",
  "AEN_SIGNER_AUTHORITY_REVOKED",
  "AEN_SIGNER_HANDLE_UNREGISTERED",
  "AEN_SIGNER_TRANSITION_RECOVERY_UNSAFE",
  "AEN_SIGNER_JOURNAL_INVALID",
  "AEN_SIGNER_JOURNAL_TAIL_INVALID",
  "AEN_SIGNER_TRANSITION_STATE_INVALID",
  "AEN_SIGNER_RECOVERY_CLAIM_BUSY",
  "AEN_SIGNER_RECOVERY_CLAIM_INVALID",
  "AEN_SIGNER_FENCE_ALREADY_CONSUMED",
  "AEN_ACTIVATION_POLICY_INVALID",
  "AEN_ACTIVATION_ROOT_OVERLAP",
  "AEN_ACTIVATION_CLAIM_BUSY",
  "AEN_ACTIVATION_CLAIM_INVALID",
  "AEN_ACTIVATION_HANDLE_MISMATCH",
  "AEN_ACTIVATION_NONCE_ALREADY_CONSUMED",
  "AEN_ACTIVATION_NONCE_RECORD_INVALID",
  "AEN_ACTIVATION_OPERATION_ALREADY_COMPLETED",
  "AEN_ACTIVATION_OPERATION_CONFLICT",
  "AEN_ACTIVATION_JOURNAL_INVALID",
  "AEN_ACTIVATION_STATE_INVALID",
] as const;

export type AenOperatorErrorCode = (typeof AEN_OPERATOR_ERROR_CODES)[number];

export class AenOperatorError extends Error {
  readonly code: AenOperatorErrorCode;

  constructor(code: AenOperatorErrorCode, detail: string, cause?: unknown) {
    super(`${code}: ${detail}`, cause === undefined ? undefined : { cause });
    this.name = "AenOperatorError";
    this.code = code;
  }
}

export function failOperator(code: AenOperatorErrorCode, detail: string, cause?: unknown): never {
  throw new AenOperatorError(code, detail, cause);
}

export function assertOperator(
  condition: boolean,
  code: AenOperatorErrorCode,
  detail: string,
): asserts condition {
  if (!condition) {
    failOperator(code, detail);
  }
}

export function operatorErrorCode(error: unknown): AenOperatorErrorCode | undefined {
  return error instanceof AenOperatorError ? error.code : undefined;
}

export function parseOperatorSchema<T>(
  schema: {
    safeParse(
      input: unknown,
    ):
      | { readonly success: true; readonly data: T }
      | { readonly success: false; readonly error: unknown };
  },
  input: unknown,
  detail: string,
): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    failOperator("AEN_OPERATOR_SCHEMA_INVALID", detail, parsed.error);
  }
  return parsed.data;
}
