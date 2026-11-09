export const AEN_VERIFICATION_ERROR_CODES = [
  "AEN_SCHEMA_INVALID",
  "AEN_MANIFEST_READ_INVALID",
  "AEN_MANIFEST_INVENTORY_MISMATCH",
  "AEN_A1_EVIDENCE_FILE_INVALID",
  "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
  "AEN_MANIFEST_INVARIANT_FAILED",
  "AEN_RATCHET_IDENTITY_MISMATCH",
  "AEN_SOURCE_IDENTITY_MISMATCH",
  "AEN_SOURCE_ACQUISITION_MISMATCH",
  "AEN_SOURCE_TRUST_BOUNDARY_INVALID",
  "AEN_TOOLCHAIN_IDENTITY_MISMATCH",
  "AEN_LOCK_IDENTITY_MISMATCH",
  "AEN_A1_EVIDENCE_CLAIM_INVALID",
] as const;

export type AenVerificationErrorCode = (typeof AEN_VERIFICATION_ERROR_CODES)[number];

export class AenVerificationError extends Error {
  readonly code: AenVerificationErrorCode;

  constructor(code: AenVerificationErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.name = "AenVerificationError";
    this.code = code;
  }
}

export function failAen(code: AenVerificationErrorCode, detail: string): never {
  throw new AenVerificationError(code, detail);
}

export function assertAen(
  condition: boolean,
  code: AenVerificationErrorCode,
  detail: string,
): asserts condition {
  if (!condition) {
    failAen(code, detail);
  }
}
