import { createCipheriv, createDecipheriv, randomBytes as nodeRandomBytes } from "node:crypto";
import { z } from "zod";
import type { RandomBytes } from "./oauth";

const keyVersionSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/u);
const refreshTokenSchema = z.string().min(1).max(16_384);
const contextPartSchema = z.string().min(1).max(512);

export const encryptedTokenEnvelopeSchema = z.object({
  version: z.literal(1),
  algorithm: z.literal("A256GCM"),
  keyVersion: keyVersionSchema,
  iv: z.string().regex(/^[A-Za-z0-9_-]{16}$/u),
  ciphertext: z.string().regex(/^[A-Za-z0-9_-]+$/u),
  authTag: z.string().regex(/^[A-Za-z0-9_-]{22}$/u),
});

export type EncryptedTokenEnvelope = z.infer<typeof encryptedTokenEnvelopeSchema>;

export interface TokenEncryptionContext {
  tenantId: string;
  connectionId: string;
}

export interface TokenEncryptionKeyringOptions {
  activeVersion: string;
  keys: Readonly<Record<string, Uint8Array>>;
  randomBytes?: RandomBytes;
}

export class TokenEncryptionError extends Error {
  constructor(message = "The encrypted Dropbox token could not be processed.") {
    super(message);
    this.name = "TokenEncryptionError";
  }
}

export class TokenEncryptionKeyring {
  readonly #activeVersion: string;
  readonly #keys: ReadonlyMap<string, Buffer>;
  readonly #randomBytes: RandomBytes;

  constructor(options: TokenEncryptionKeyringOptions) {
    this.#activeVersion = keyVersionSchema.parse(options.activeVersion);
    this.#randomBytes = options.randomBytes ?? nodeRandomBytes;
    const keys = new Map<string, Buffer>();
    for (const [version, key] of Object.entries(options.keys)) {
      keyVersionSchema.parse(version);
      if (!(key instanceof Uint8Array) || key.byteLength !== 32) {
        throw new TokenEncryptionError("Every token-encryption key must contain exactly 32 bytes.");
      }
      keys.set(version, Buffer.from(key));
    }
    if (!keys.has(this.#activeVersion)) {
      throw new TokenEncryptionError("The active token-encryption key version is unavailable.");
    }
    this.#keys = keys;
  }

  encrypt(refreshToken: string, context: TokenEncryptionContext): EncryptedTokenEnvelope {
    const token = refreshTokenSchema.parse(refreshToken);
    const key = this.#keys.get(this.#activeVersion);
    if (key === undefined) throw new TokenEncryptionError();
    const iv = Buffer.from(this.#randomBytes(12));
    if (iv.byteLength !== 12)
      throw new TokenEncryptionError("The IV source returned an invalid length.");
    const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    cipher.setAAD(buildAdditionalData(this.#activeVersion, context));
    const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return encryptedTokenEnvelopeSchema.parse({
      version: 1,
      algorithm: "A256GCM",
      keyVersion: this.#activeVersion,
      iv: iv.toString("base64url"),
      ciphertext: ciphertext.toString("base64url"),
      authTag: authTag.toString("base64url"),
    });
  }

  decrypt(envelopeInput: EncryptedTokenEnvelope | string, context: TokenEncryptionContext): string {
    try {
      const envelope =
        typeof envelopeInput === "string"
          ? encryptedTokenEnvelopeSchema.parse(JSON.parse(envelopeInput) as unknown)
          : encryptedTokenEnvelopeSchema.parse(envelopeInput);
      const key = this.#keys.get(envelope.keyVersion);
      if (key === undefined) throw new TokenEncryptionError();
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64url"), {
        authTagLength: 16,
      });
      decipher.setAAD(buildAdditionalData(envelope.keyVersion, context));
      decipher.setAuthTag(Buffer.from(envelope.authTag, "base64url"));
      const plaintext = Buffer.concat([
        decipher.update(Buffer.from(envelope.ciphertext, "base64url")),
        decipher.final(),
      ]).toString("utf8");
      return refreshTokenSchema.parse(plaintext);
    } catch (error) {
      if (error instanceof TokenEncryptionError) throw error;
      throw new TokenEncryptionError();
    }
  }
}

export function decodeTokenEncryptionKey(encoded: string): Uint8Array {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/u.test(encoded)) {
    throw new TokenEncryptionError("TOKEN_ENCRYPTION_KEY must be base64 or base64url encoded.");
  }
  const key = Buffer.from(
    encoded,
    encoded.includes("-") || encoded.includes("_") ? "base64url" : "base64",
  );
  if (key.byteLength !== 32) {
    throw new TokenEncryptionError("TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes.");
  }
  return new Uint8Array(key);
}

export function serializeEncryptedToken(envelope: EncryptedTokenEnvelope): string {
  return JSON.stringify(encryptedTokenEnvelopeSchema.parse(envelope));
}

function buildAdditionalData(keyVersion: string, context: TokenEncryptionContext): Buffer {
  const tenantId = contextPartSchema.parse(context.tenantId);
  const connectionId = contextPartSchema.parse(context.connectionId);
  return Buffer.from(
    JSON.stringify({
      purpose: "agng-dropbox-refresh-token",
      version: 1,
      keyVersion,
      tenantId,
      connectionId,
    }),
    "utf8",
  );
}
