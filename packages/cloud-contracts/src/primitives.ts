import { z } from "zod";

export const UuidSchema = z.uuid();
export const Sha256HexSchema = z
  .string()
  .regex(/^[a-f0-9]{64}$/, "Expected a lowercase SHA-256 hex digest");
export const Base64UrlSchema = z
  .string()
  .min(22)
  .max(512)
  .regex(/^[A-Za-z0-9_-]+$/, "Expected unpadded base64url data");
export const OpaqueSignedTokenSchema = z
  .string()
  .min(16)
  .max(2_048)
  .regex(/^[A-Za-z0-9._~-]+$/, "Expected a bounded opaque signed token");
export const NonceSchema = z
  .string()
  .min(22)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/, "Expected an opaque unpadded base64url nonce")
  .refine((value) => {
    try {
      const decoded = Buffer.from(value, "base64url");
      return (
        decoded.byteLength >= 16 &&
        decoded.byteLength <= 96 &&
        decoded.toString("base64url") === value
      );
    } catch {
      return false;
    }
  }, "A nonce must be canonical base64url encoding of at least 128 random bits");
export const IsoDateTimeSchema = z.iso.datetime({ offset: true });
export const PositiveIntegerSchema = z.number().int().positive();
export const NonNegativeIntegerSchema = z.number().int().nonnegative();
export const RowVersionSchema = z.number().int().nonnegative();
export const EventSequenceSchema = z.number().int().positive();
export const KeyVersionSchema = z.number().int().min(1).max(2_147_483_647);
export const ProjectionVersionSchema = z
  .string()
  .min(8)
  .max(64)
  .regex(/^agng-[a-z0-9-]+-v[1-9][0-9]*$/, "Expected an AG:NG projection version");

export const IdempotencyKeySchema = z
  .string()
  .min(16)
  .max(128)
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/,
    "Idempotency keys must be opaque and contain only safe ASCII characters",
  );

export const SafeCodeSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z][a-z0-9_]*$/, "Expected a stable snake_case code");

export const SafeDisplayTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(240)
  .refine((value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value), {
    message: "Control characters are not permitted",
  });

export const SafePublicErrorSchema = z
  .object({
    code: SafeCodeSchema,
    stage: SafeCodeSchema,
    retryable: z.boolean(),
    requestId: UuidSchema.optional(),
    jobId: UuidSchema.optional(),
    message: z.string().trim().min(1).max(240),
  })
  .strict();

export type SafePublicError = z.infer<typeof SafePublicErrorSchema>;
