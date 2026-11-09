import { createHash } from "node:crypto";

import { z } from "zod";

import {
  Base64UrlSchema,
  IdempotencyKeySchema,
  IsoDateTimeSchema,
  KeyVersionSchema,
  NonceSchema,
  RowVersionSchema,
  SafeCodeSchema,
  Sha256HexSchema,
  UuidSchema,
} from "./primitives.js";
import { SupportedProtocolVersionSchema } from "./protocol.js";
import { canonicalizeJson, sha256Hex } from "./signing.js";

export const DeviceKeyCeremonyKindSchema = z.enum(["rotate", "re_pair"]);

export const DeviceRepairAuthorityRequestSchema = z
  .object({
    authorityVersion: z.literal("agng-device-repair-authority-v1"),
    commandId: UuidSchema,
    ceremonyId: UuidSchema,
    deviceId: UuidSchema,
    expectedDeviceRowVersion: RowVersionSchema,
    expectedKeyVersion: KeyVersionSchema,
    ownerConfirmationSha256: Sha256HexSchema,
    idempotencyKey: IdempotencyKeySchema,
    reasonCode: SafeCodeSchema,
    lifetimeSeconds: z.number().int().min(60).max(600),
  })
  .strict()
  .refine((request) => request.expectedDeviceRowVersion > 0, {
    path: ["expectedDeviceRowVersion"],
    message: "Repair authority requires a persisted device row version",
  });

export const DeviceRepairAuthorityResultSchema = z
  .object({
    resultVersion: z.literal("agng-device-repair-authority-result-v1"),
    commandId: UuidSchema,
    ceremonyId: UuidSchema,
    deviceId: UuidSchema,
    commandSha256: Sha256HexSchema,
    ownerConfirmationSha256: Sha256HexSchema,
    priorKeyVersion: KeyVersionSchema,
    priorDeviceRowVersion: RowVersionSchema,
    authorityExpectedDeviceRowVersion: RowVersionSchema,
    authorityRowVersion: RowVersionSchema,
    outcome: z.enum(["staged", "idempotent"]),
  })
  .strict()
  .superRefine((result, context) => {
    if (result.authorityExpectedDeviceRowVersion !== result.priorDeviceRowVersion + 1) {
      context.addIssue({
        code: "custom",
        path: ["authorityExpectedDeviceRowVersion"],
        message: "Re-pair authority must bind the single atomic revocation mutation",
      });
    }
  });

const DeviceKeyCeremonyAuthorizationReceiptBodySchema = z
  .object({
    receiptVersion: z.literal("agng-device-key-ceremony-authorization-v1"),
    authorizationId: UuidSchema,
    ceremonyId: UuidSchema,
    commandId: UuidSchema,
    commandSha256: Sha256HexSchema,
    ownerConfirmationSha256: Sha256HexSchema,
    ceremonyKind: DeviceKeyCeremonyKindSchema,
    deviceId: UuidSchema,
    expectedDeviceRowVersion: RowVersionSchema,
    currentKeyVersion: KeyVersionSchema,
    nextKeyVersion: KeyVersionSchema,
    priorPublicKeySha256: Sha256HexSchema,
    reasonCode: SafeCodeSchema,
    issuedAt: IsoDateTimeSchema,
    expiresAt: IsoDateTimeSchema,
    authorizationRowVersion: RowVersionSchema,
  })
  .strict();

export const DeviceKeyCeremonyAuthorizationReceiptSchema =
  DeviceKeyCeremonyAuthorizationReceiptBodySchema.extend({
    receiptSha256: Sha256HexSchema,
  })
    .strict()
    .superRefine((receipt, context) => {
      const { receiptSha256, ...body } = receipt;
      if (sha256Hex(canonicalizeJson(body)) !== receiptSha256) {
        context.addIssue({
          code: "custom",
          path: ["receiptSha256"],
          message: "Ceremony authorization checksum mismatch",
        });
      }
      if (receipt.nextKeyVersion !== receipt.currentKeyVersion + 1) {
        context.addIssue({
          code: "custom",
          path: ["nextKeyVersion"],
          message: "Ceremony authorization must advance exactly one key version",
        });
      }
      if (Date.parse(receipt.expiresAt) <= Date.parse(receipt.issuedAt)) {
        context.addIssue({
          code: "custom",
          path: ["expiresAt"],
          message: "Ceremony authorization expiry is invalid",
        });
      }
    });

export function withDeviceKeyCeremonyAuthorizationChecksum(
  input: z.infer<typeof DeviceKeyCeremonyAuthorizationReceiptBodySchema>,
): z.infer<typeof DeviceKeyCeremonyAuthorizationReceiptSchema> {
  const body = DeviceKeyCeremonyAuthorizationReceiptBodySchema.parse(input);
  return DeviceKeyCeremonyAuthorizationReceiptSchema.parse({
    ...body,
    receiptSha256: sha256Hex(canonicalizeJson(body)),
  });
}

const canonicalPublicKey = (
  publicKey: string,
  publicKeySha256: string,
  context: z.RefinementCtx,
): void => {
  const bytes = Buffer.from(publicKey, "base64url");
  if (bytes.byteLength !== 32 || bytes.toString("base64url") !== publicKey) {
    context.addIssue({
      code: "custom",
      path: ["newPublicKey"],
      message: "Ed25519 public keys must be canonical 32-byte base64url values",
    });
  }
  if (createHash("sha256").update(bytes).digest("hex") !== publicKeySha256) {
    context.addIssue({
      code: "custom",
      path: ["newPublicKeySha256"],
      message: "New public key fingerprint mismatch",
    });
  }
};

const DeviceKeyCeremonyEnrollmentObjectSchema = z
  .object({
    ceremonyVersion: z.literal("agng-device-key-ceremony-v1"),
    protocolVersion: SupportedProtocolVersionSchema,
    ceremonyId: UuidSchema,
    operationId: UuidSchema,
    authorizationId: UuidSchema,
    authorizationReceiptSha256: Sha256HexSchema,
    ceremonyKind: DeviceKeyCeremonyKindSchema,
    deviceId: UuidSchema,
    currentKeyVersion: KeyVersionSchema,
    nextKeyVersion: KeyVersionSchema,
    oneTimeCode: z
      .string()
      .min(24)
      .max(128)
      .regex(/^[A-Za-z0-9_-]+$/),
    expiresAt: IsoDateTimeSchema,
    localDisplayIdentity: z.string().trim().min(8).max(128),
    newPublicKeyAlgorithm: z.literal("Ed25519"),
    newPublicKey: Base64UrlSchema,
    newPublicKeySha256: Sha256HexSchema,
    priorPublicKeySha256: Sha256HexSchema,
    buildIdentity: z.string().min(8).max(128),
    ownerCommandSha256: Sha256HexSchema,
    ownerConfirmationSha256: Sha256HexSchema,
    reasonCode: SafeCodeSchema,
    priorKeyAuthorizationSignature: Base64UrlSchema.optional(),
  })
  .strict();

export const DeviceKeyCeremonyEnrollmentSchema =
  DeviceKeyCeremonyEnrollmentObjectSchema.superRefine((enrollment, context) => {
    if (enrollment.nextKeyVersion !== enrollment.currentKeyVersion + 1) {
      context.addIssue({
        code: "custom",
        path: ["nextKeyVersion"],
        message: "The next key version must advance exactly once",
      });
    }
    canonicalPublicKey(enrollment.newPublicKey, enrollment.newPublicKeySha256, context);
    if (enrollment.newPublicKeySha256 === enrollment.priorPublicKeySha256) {
      context.addIssue({
        code: "custom",
        path: ["newPublicKeySha256"],
        message: "A device key ceremony must introduce a new key",
      });
    }
    const signature = enrollment.priorKeyAuthorizationSignature;
    if (enrollment.ceremonyKind === "rotate") {
      if (!signature || Buffer.from(signature, "base64url").byteLength !== 64) {
        context.addIssue({
          code: "custom",
          path: ["priorKeyAuthorizationSignature"],
          message: "Rotation requires authorization by the current private key",
        });
      }
    } else if (signature !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["priorKeyAuthorizationSignature"],
        message: "Re-pair recovery cannot claim authorization by the unavailable prior key",
      });
    }
  });

export const DeviceKeyCeremonyChallengeSchema = z
  .object({
    challengeVersion: z.literal("agng-device-key-ceremony-challenge-v1"),
    protocolVersion: SupportedProtocolVersionSchema,
    ceremonyId: UuidSchema,
    operationId: UuidSchema,
    challengeId: UuidSchema,
    authorizationId: UuidSchema,
    authorizationReceiptSha256: Sha256HexSchema,
    ceremonyKind: DeviceKeyCeremonyKindSchema,
    deviceId: UuidSchema,
    currentKeyVersion: KeyVersionSchema,
    nextKeyVersion: KeyVersionSchema,
    newPublicKeySha256: Sha256HexSchema,
    ownerConfirmationSha256: Sha256HexSchema,
    challenge: NonceSchema,
    challengeSha256: Sha256HexSchema,
    issuedAt: IsoDateTimeSchema,
    expiresAt: IsoDateTimeSchema,
  })
  .strict()
  .refine((challenge) => Date.parse(challenge.expiresAt) > Date.parse(challenge.issuedAt), {
    path: ["expiresAt"],
    message: "Device-key challenge expiry must follow issuance",
  });

export const DeviceKeyCeremonyProofSigningFieldsSchema = z
  .object({
    ceremonyVersion: z.literal("agng-device-key-ceremony-v1"),
    protocolVersion: SupportedProtocolVersionSchema,
    ceremonyId: UuidSchema,
    operationId: UuidSchema,
    challengeId: UuidSchema,
    authorizationId: UuidSchema,
    authorizationReceiptSha256: Sha256HexSchema,
    ceremonyKind: DeviceKeyCeremonyKindSchema,
    deviceId: UuidSchema,
    currentKeyVersion: KeyVersionSchema,
    nextKeyVersion: KeyVersionSchema,
    newPublicKey: Base64UrlSchema,
    newPublicKeySha256: Sha256HexSchema,
    ownerConfirmationSha256: Sha256HexSchema,
    proofTimestamp: IsoDateTimeSchema,
  })
  .strict();

export const DeviceKeyCeremonyProofSchema = DeviceKeyCeremonyProofSigningFieldsSchema.extend({
  oneTimeCode: z
    .string()
    .min(24)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/),
  signature: Base64UrlSchema,
})
  .strict()
  .superRefine((proof, context) => {
    canonicalPublicKey(proof.newPublicKey, proof.newPublicKeySha256, context);
    const signature = Buffer.from(proof.signature, "base64url");
    if (signature.byteLength !== 64 || signature.toString("base64url") !== proof.signature) {
      context.addIssue({
        code: "custom",
        path: ["signature"],
        message: "Device-key proof signatures must be canonical Ed25519 values",
      });
    }
  });

export const DeviceKeyCeremonyConfirmationSchema = z
  .object({
    resultVersion: z.literal("agng-device-key-ceremony-confirmation-v1"),
    ceremonyId: UuidSchema,
    operationId: UuidSchema,
    authorizationId: UuidSchema,
    authorizationReceiptSha256: Sha256HexSchema,
    ceremonyKind: DeviceKeyCeremonyKindSchema,
    deviceId: UuidSchema,
    priorKeyVersion: KeyVersionSchema,
    activeKeyVersion: KeyVersionSchema,
    priorPublicKeySha256: Sha256HexSchema,
    activePublicKeySha256: Sha256HexSchema,
    ownerConfirmationSha256: Sha256HexSchema,
    expectedDeviceRowVersion: RowVersionSchema,
    deviceRowVersion: RowVersionSchema,
    outcome: z.enum(["activated", "idempotent"]),
    activatedAt: IsoDateTimeSchema,
    requiresSessionRefresh: z.literal(true),
  })
  .strict()
  .superRefine((confirmation, context) => {
    if (confirmation.activeKeyVersion !== confirmation.priorKeyVersion + 1) {
      context.addIssue({
        code: "custom",
        path: ["activeKeyVersion"],
        message: "A ceremony must activate exactly the next key version",
      });
    }
    const expectedFinalRowVersion =
      confirmation.expectedDeviceRowVersion + (confirmation.ceremonyKind === "rotate" ? 2 : 1);
    if (confirmation.deviceRowVersion !== expectedFinalRowVersion) {
      context.addIssue({
        code: "custom",
        path: ["deviceRowVersion"],
        message: "Device row version does not match the ceremony-specific activation sequence",
      });
    }
  });

export const DeviceKeyCeremonyConfirmationQuerySchema = z
  .object({
    queryVersion: z.literal("agng-device-key-ceremony-confirmation-query-v1"),
    protocolVersion: SupportedProtocolVersionSchema,
    ceremonyId: UuidSchema,
    operationId: UuidSchema,
    authorizationId: UuidSchema,
    authorizationReceiptSha256: Sha256HexSchema,
    commandId: UuidSchema,
    commandSha256: Sha256HexSchema,
    ceremonyKind: DeviceKeyCeremonyKindSchema,
    deviceId: UuidSchema,
    currentKeyVersion: KeyVersionSchema,
    nextKeyVersion: KeyVersionSchema,
    priorPublicKeySha256: Sha256HexSchema,
    newPublicKeySha256: Sha256HexSchema,
    ownerConfirmationSha256: Sha256HexSchema,
    expectedDeviceRowVersion: RowVersionSchema,
    challengeId: UuidSchema,
    challengeSha256: Sha256HexSchema,
    proofSha256: Sha256HexSchema,
  })
  .strict()
  .superRefine((query, context) => {
    if (query.nextKeyVersion !== query.currentKeyVersion + 1) {
      context.addIssue({
        code: "custom",
        path: ["nextKeyVersion"],
        message: "Confirmation lookup must select exactly the next key version",
      });
    }
    if (query.priorPublicKeySha256 === query.newPublicKeySha256) {
      context.addIssue({
        code: "custom",
        path: ["newPublicKeySha256"],
        message: "Confirmation lookup must bind a changed device key",
      });
    }
  });

export const DeviceKeyCeremonyTerminalStatusSchema = z.enum(["expired", "cancelled", "failed"]);

const DeviceKeyCeremonyRecoveryResultBaseSchema = z
  .object({
    resultVersion: z.literal("agng-device-key-ceremony-recovery-v1"),
    querySha256: Sha256HexSchema,
  })
  .strict();

/**
 * Authoritative outcome for an exact lost-response query. `pending` is deliberately distinct from
 * a terminal receipt: absence and a local wall clock can never authorize recovery-key deletion.
 */
export const DeviceKeyCeremonyRecoveryResultSchema = z.discriminatedUnion("status", [
  DeviceKeyCeremonyRecoveryResultBaseSchema.extend({
    status: z.literal("confirmed"),
    confirmation: DeviceKeyCeremonyConfirmationSchema,
  }).strict(),
  DeviceKeyCeremonyRecoveryResultBaseSchema.extend({
    status: z.literal("pending"),
  }).strict(),
  DeviceKeyCeremonyRecoveryResultBaseSchema.extend({
    status: z.literal("terminal_unconsumed"),
    terminalStatus: DeviceKeyCeremonyTerminalStatusSchema,
    terminalAt: IsoDateTimeSchema,
  }).strict(),
]);

/**
 * Local authority for the strictly pre-proof case. The bridge persists a proof digest before any
 * activation transport, so a locked row with this complete binding and `not_submitted` can be
 * retired without confusing absence or local time with a cloud terminal outcome.
 */
export const DeviceKeyCeremonyLocalCancellationReceiptSchema = z
  .object({
    receiptVersion: z.literal("agng-device-key-local-cancellation-v1"),
    protocolVersion: SupportedProtocolVersionSchema,
    ceremonyId: UuidSchema,
    operationId: UuidSchema,
    authorizationId: UuidSchema,
    authorizationReceiptSha256: Sha256HexSchema,
    commandId: UuidSchema,
    commandSha256: Sha256HexSchema,
    ceremonyKind: DeviceKeyCeremonyKindSchema,
    deviceId: UuidSchema,
    currentKeyVersion: KeyVersionSchema,
    nextKeyVersion: KeyVersionSchema,
    priorPublicKeySha256: Sha256HexSchema,
    newPublicKeySha256: Sha256HexSchema,
    ownerConfirmationSha256: Sha256HexSchema,
    expectedDeviceRowVersion: RowVersionSchema,
    proofState: z.literal("not_submitted"),
    terminalStatus: z.literal("cancelled"),
    cancelledAt: IsoDateTimeSchema,
  })
  .strict()
  .superRefine((receipt, context) => {
    if (receipt.nextKeyVersion !== receipt.currentKeyVersion + 1) {
      context.addIssue({
        code: "custom",
        path: ["nextKeyVersion"],
        message: "Local cancellation must bind the exact next key version",
      });
    }
    if (receipt.priorPublicKeySha256 === receipt.newPublicKeySha256) {
      context.addIssue({
        code: "custom",
        path: ["newPublicKeySha256"],
        message: "Local cancellation must bind a changed device key",
      });
    }
  });

/**
 * Exact non-secret selector used when challenge transport may have committed but its response was
 * lost. It intentionally carries the enrollment-code digest, never the one-time code itself.
 */
export const DeviceKeyCeremonyPreProofResolutionQuerySchema = z
  .object({
    queryVersion: z.literal("agng-device-key-pre-proof-resolution-query-v1"),
    protocolVersion: SupportedProtocolVersionSchema,
    ceremonyId: UuidSchema,
    operationId: UuidSchema,
    authorizationId: UuidSchema,
    authorizationReceiptSha256: Sha256HexSchema,
    commandId: UuidSchema,
    commandSha256: Sha256HexSchema,
    ceremonyKind: DeviceKeyCeremonyKindSchema,
    deviceId: UuidSchema,
    currentKeyVersion: KeyVersionSchema,
    nextKeyVersion: KeyVersionSchema,
    priorPublicKeySha256: Sha256HexSchema,
    newPublicKeySha256: Sha256HexSchema,
    ownerConfirmationSha256: Sha256HexSchema,
    expectedDeviceRowVersion: RowVersionSchema,
    enrollmentCodeSha256: Sha256HexSchema,
  })
  .strict()
  .superRefine((query, context) => {
    if (query.nextKeyVersion !== query.currentKeyVersion + 1) {
      context.addIssue({
        code: "custom",
        path: ["nextKeyVersion"],
        message: "Pre-proof resolution must bind the exact next key version",
      });
    }
    if (query.priorPublicKeySha256 === query.newPublicKeySha256) {
      context.addIssue({
        code: "custom",
        path: ["newPublicKeySha256"],
        message: "Pre-proof resolution must bind a changed device key",
      });
    }
  });

export const DeviceKeyCeremonyPreProofResolutionResultSchema = z
  .object({
    resultVersion: z.literal("agng-device-key-pre-proof-resolution-v1"),
    status: z.literal("terminal_unconsumed"),
    querySha256: Sha256HexSchema,
    terminalStatus: DeviceKeyCeremonyTerminalStatusSchema,
    terminalAt: IsoDateTimeSchema,
  })
  .strict();

export type DeviceKeyCeremonyEnrollment = z.infer<typeof DeviceKeyCeremonyEnrollmentSchema>;
export type DeviceRepairAuthorityRequest = z.infer<typeof DeviceRepairAuthorityRequestSchema>;
export type DeviceRepairAuthorityResult = z.infer<typeof DeviceRepairAuthorityResultSchema>;
export type DeviceKeyCeremonyAuthorizationReceipt = z.infer<
  typeof DeviceKeyCeremonyAuthorizationReceiptSchema
>;
export type DeviceKeyCeremonyChallenge = z.infer<typeof DeviceKeyCeremonyChallengeSchema>;
export type DeviceKeyCeremonyProof = z.infer<typeof DeviceKeyCeremonyProofSchema>;
export type DeviceKeyCeremonyConfirmation = z.infer<typeof DeviceKeyCeremonyConfirmationSchema>;
export type DeviceKeyCeremonyConfirmationQuery = z.infer<
  typeof DeviceKeyCeremonyConfirmationQuerySchema
>;
export type DeviceKeyCeremonyTerminalStatus = z.infer<typeof DeviceKeyCeremonyTerminalStatusSchema>;
export type DeviceKeyCeremonyRecoveryResult = z.infer<typeof DeviceKeyCeremonyRecoveryResultSchema>;
export type DeviceKeyCeremonyLocalCancellationReceipt = z.infer<
  typeof DeviceKeyCeremonyLocalCancellationReceiptSchema
>;
export type DeviceKeyCeremonyPreProofResolutionQuery = z.infer<
  typeof DeviceKeyCeremonyPreProofResolutionQuerySchema
>;
export type DeviceKeyCeremonyPreProofResolutionResult = z.infer<
  typeof DeviceKeyCeremonyPreProofResolutionResultSchema
>;

/** Stable exact-query binding carried by every recovery response. */
export function deviceKeyCeremonyRecoveryQuerySha256(
  input: DeviceKeyCeremonyConfirmationQuery,
): string {
  const query = DeviceKeyCeremonyConfirmationQuerySchema.parse(input);
  return sha256Hex(canonicalizeJson(query));
}

/**
 * Parses a recovery response and binds it to the caller's complete selector. Confirmations receive
 * a second semantic binding check so a valid receipt from a different ceremony cannot be wrapped
 * under the expected query digest.
 */
export function parseDeviceKeyCeremonyRecoveryResultForQuery(input: {
  query: DeviceKeyCeremonyConfirmationQuery;
  result: unknown;
}): DeviceKeyCeremonyRecoveryResult {
  const query = DeviceKeyCeremonyConfirmationQuerySchema.parse(input.query);
  const result = DeviceKeyCeremonyRecoveryResultSchema.parse(input.result);
  if (result.querySha256 !== deviceKeyCeremonyRecoveryQuerySha256(query)) {
    throw new Error("Device-key recovery result does not match the exact query.");
  }
  if (result.status === "confirmed") {
    const confirmation = result.confirmation;
    if (
      confirmation.ceremonyId !== query.ceremonyId ||
      confirmation.operationId !== query.operationId ||
      confirmation.authorizationId !== query.authorizationId ||
      confirmation.authorizationReceiptSha256 !== query.authorizationReceiptSha256 ||
      confirmation.ceremonyKind !== query.ceremonyKind ||
      confirmation.deviceId !== query.deviceId ||
      confirmation.priorKeyVersion !== query.currentKeyVersion ||
      confirmation.activeKeyVersion !== query.nextKeyVersion ||
      confirmation.priorPublicKeySha256 !== query.priorPublicKeySha256 ||
      confirmation.activePublicKeySha256 !== query.newPublicKeySha256 ||
      confirmation.ownerConfirmationSha256 !== query.ownerConfirmationSha256 ||
      confirmation.expectedDeviceRowVersion !== query.expectedDeviceRowVersion
    ) {
      throw new Error("Device-key recovery confirmation conflicts with the exact query.");
    }
  }
  return result;
}

export function deviceKeyCeremonyPreProofResolutionQuerySha256(
  input: DeviceKeyCeremonyPreProofResolutionQuery,
): string {
  const query = DeviceKeyCeremonyPreProofResolutionQuerySchema.parse(input);
  return sha256Hex(canonicalizeJson(query));
}

export function parseDeviceKeyCeremonyPreProofResolutionResult(input: {
  query: DeviceKeyCeremonyPreProofResolutionQuery;
  result: unknown;
}): DeviceKeyCeremonyPreProofResolutionResult {
  const query = DeviceKeyCeremonyPreProofResolutionQuerySchema.parse(input.query);
  const result = DeviceKeyCeremonyPreProofResolutionResultSchema.parse(input.result);
  if (result.querySha256 !== deviceKeyCeremonyPreProofResolutionQuerySha256(query)) {
    throw new Error("Device-key pre-proof resolution does not match the exact query.");
  }
  return result;
}

function lengthPrefix(fields: readonly string[]): Uint8Array {
  return new TextEncoder().encode(
    fields.map((field) => `${Buffer.byteLength(field, "utf8")}:${field}`).join("|"),
  );
}

export function canonicalPriorKeyAuthorizationPayload(
  input: Omit<DeviceKeyCeremonyEnrollment, "priorKeyAuthorizationSignature" | "oneTimeCode">,
): Uint8Array {
  const enrollment = DeviceKeyCeremonyEnrollmentObjectSchema.omit({
    priorKeyAuthorizationSignature: true,
    oneTimeCode: true,
  }).parse(input);
  return lengthPrefix([
    "AGNG-CLOUD-DEVICE-KEY-AUTHORIZATION",
    enrollment.protocolVersion,
    enrollment.ceremonyId,
    enrollment.operationId,
    enrollment.authorizationId,
    enrollment.authorizationReceiptSha256,
    enrollment.ceremonyKind,
    enrollment.deviceId,
    String(enrollment.currentKeyVersion),
    String(enrollment.nextKeyVersion),
    enrollment.priorPublicKeySha256,
    enrollment.newPublicKeySha256,
    enrollment.ownerCommandSha256,
    enrollment.ownerConfirmationSha256,
    enrollment.reasonCode,
    enrollment.expiresAt,
  ]);
}

export function canonicalDeviceKeyCeremonyProofPayload(input: {
  challenge: DeviceKeyCeremonyChallenge;
  proof: z.infer<typeof DeviceKeyCeremonyProofSigningFieldsSchema>;
}): Uint8Array {
  const challenge = DeviceKeyCeremonyChallengeSchema.parse(input.challenge);
  const proof = DeviceKeyCeremonyProofSigningFieldsSchema.parse(input.proof);
  for (const field of [
    "protocolVersion",
    "ceremonyId",
    "operationId",
    "challengeId",
    "authorizationId",
    "authorizationReceiptSha256",
    "ceremonyKind",
    "deviceId",
    "currentKeyVersion",
    "nextKeyVersion",
    "newPublicKeySha256",
    "ownerConfirmationSha256",
  ] as const) {
    if (challenge[field] !== proof[field]) {
      throw new Error(`Device-key proof ${field} must match its challenge`);
    }
  }
  return lengthPrefix([
    "AGNG-CLOUD-DEVICE-KEY-PROOF",
    proof.protocolVersion,
    proof.ceremonyId,
    proof.operationId,
    proof.challengeId,
    challenge.challengeSha256,
    proof.authorizationId,
    proof.authorizationReceiptSha256,
    proof.ceremonyKind,
    proof.deviceId,
    String(proof.currentKeyVersion),
    String(proof.nextKeyVersion),
    proof.newPublicKeySha256,
    proof.ownerConfirmationSha256,
    proof.proofTimestamp,
  ]);
}
