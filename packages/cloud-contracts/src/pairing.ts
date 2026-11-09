import { z } from "zod";

import { PairingChallengeSchema, PairingProofSigningFieldsSchema } from "./member-device.js";
import { IsoDateTimeSchema, KeyVersionSchema, Sha256HexSchema, UuidSchema } from "./primitives.js";

const InitialPairingResolutionIdentitySchema = z
  .object({
    requestId: UuidSchema,
    enrollmentId: UuidSchema,
    deviceId: UuidSchema,
    keyVersion: KeyVersionSchema,
    publicKeySha256: Sha256HexSchema,
  })
  .strict();

/**
 * A restart-safe lookup/cancellation identity. Initial pairing deliberately uses the enrollment
 * UUID as its durable request identity so a lost local process never needs to persist another
 * nonce before it can recover or cancel the exact enrollment.
 */
export const InitialPairingResolutionQuerySchema = InitialPairingResolutionIdentitySchema.extend({
  queryVersion: z.literal("agng-initial-pairing-resolution-query-v1"),
  action: z.enum(["inspect", "cancel"]),
})
  .strict()
  .superRefine((query, context) => {
    if (query.requestId !== query.enrollmentId) {
      context.addIssue({
        code: "custom",
        path: ["requestId"],
        message: "Initial pairing resolution request identity must equal the enrollment identity",
      });
    }
    if (query.keyVersion !== 1) {
      context.addIssue({
        code: "custom",
        path: ["keyVersion"],
        message: "Initial pairing resolution is restricted to key version one",
      });
    }
  });

const InitialPairingResolutionCommonSchema = InitialPairingResolutionIdentitySchema.extend({
  resultVersion: z.literal("agng-initial-pairing-resolution-v1"),
}).strict();

export const RedactedInitialPairingConfirmationSchema = z
  .object({
    deviceId: UuidSchema,
    keyVersion: KeyVersionSchema,
    publicKeySha256: Sha256HexSchema,
    status: z.literal("active"),
    pairedAt: IsoDateTimeSchema,
  })
  .strict();

export const InitialPairingCancellationReceiptSchema =
  InitialPairingResolutionIdentitySchema.extend({
    receiptVersion: z.literal("agng-initial-pairing-cancellation-v1"),
    outcome: z.literal("terminal_unconsumed"),
    reason: z.literal("cancelled_before_consumption"),
    cancelledAt: IsoDateTimeSchema,
  }).strict();

/** Durable local authority proving the enrollment payload never crossed the process boundary. */
export const LocalInitialPairingNotExposedReceiptSchema =
  InitialPairingResolutionIdentitySchema.omit({ requestId: true })
    .extend({
      receiptVersion: z.literal("agng-local-initial-pairing-not-exposed-v1"),
      outcome: z.literal("terminal_unconsumed"),
      authority: z.literal("local_process_not_exposed"),
      cancelledAt: IsoDateTimeSchema,
    })
    .strict();

export const InitialPairingResolutionResultSchema = z
  .discriminatedUnion("outcome", [
    InitialPairingResolutionCommonSchema.extend({
      outcome: z.literal("consumed"),
      confirmation: RedactedInitialPairingConfirmationSchema,
    }).strict(),
    InitialPairingResolutionCommonSchema.extend({
      outcome: z.literal("pending"),
      safeState: z.literal("not_consumed"),
    }).strict(),
    InitialPairingResolutionCommonSchema.extend({
      outcome: z.literal("terminal_unconsumed"),
      cancellationReceipt: InitialPairingCancellationReceiptSchema,
    }).strict(),
  ])
  .superRefine((result, context) => {
    if (result.requestId !== result.enrollmentId || result.keyVersion !== 1) {
      context.addIssue({
        code: "custom",
        path: [result.requestId !== result.enrollmentId ? "requestId" : "keyVersion"],
        message: "Initial pairing result must retain its initial enrollment request identity",
      });
    }
    if (result.outcome === "pending") return;
    const bound = result.outcome === "consumed" ? result.confirmation : result.cancellationReceipt;
    for (const field of ["deviceId", "keyVersion", "publicKeySha256"] as const) {
      if (bound[field] !== result[field]) {
        context.addIssue({
          code: "custom",
          path: [result.outcome === "consumed" ? "confirmation" : "cancellationReceipt", field],
          message: `Initial pairing resolution ${field} must match its result identity`,
        });
      }
    }
    if (
      result.outcome === "terminal_unconsumed" &&
      (result.cancellationReceipt.requestId !== result.requestId ||
        result.cancellationReceipt.enrollmentId !== result.enrollmentId)
    ) {
      context.addIssue({
        code: "custom",
        path: ["cancellationReceipt"],
        message: "Initial pairing cancellation receipt must match its request and enrollment",
      });
    }
  });

export type InitialPairingResolutionQuery = z.infer<typeof InitialPairingResolutionQuerySchema>;
export type InitialPairingResolutionResult = z.infer<typeof InitialPairingResolutionResultSchema>;

export const PairingProofSigningInputSchema = z
  .object({
    challenge: PairingChallengeSchema,
    proof: PairingProofSigningFieldsSchema,
  })
  .strict()
  .superRefine(({ challenge, proof }, context) => {
    for (const field of [
      "protocolVersion",
      "enrollmentId",
      "challengeId",
      "deviceId",
      "keyVersion",
    ] as const) {
      if (challenge[field] !== proof[field]) {
        context.addIssue({
          code: "custom",
          path: ["proof", field],
          message: `Pairing proof ${field} must match its challenge`,
        });
      }
    }
  });

export type PairingProofSigningInput = z.infer<typeof PairingProofSigningInputSchema>;

/** Domain-separated proof bytes. The one-time code is independently hashed and never signed/logged. */
export function canonicalPairingProofPayload(input: PairingProofSigningInput): Uint8Array {
  const { challenge, proof } = PairingProofSigningInputSchema.parse(input);
  const fields = [
    "AGNG-CLOUD-PAIRING-PROOF",
    proof.protocolVersion,
    proof.enrollmentId,
    proof.challengeId,
    challenge.challengeSha256,
    proof.deviceId,
    String(proof.keyVersion),
    proof.publicKeySha256,
    proof.proofTimestamp,
  ];
  return new TextEncoder().encode(
    fields.map((field) => `${Buffer.byteLength(field, "utf8")}:${field}`).join("|"),
  );
}
