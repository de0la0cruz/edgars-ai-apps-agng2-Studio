import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const MAX_WEBHOOK_BODY_BYTES = 1_048_576;
const webhookSignatureSchema = z.string().regex(/^[a-fA-F0-9]{64}$/u);
const webhookChallengeSchema = z.string().regex(/^[A-Za-z0-9_-]{1,255}$/u);

export const dropboxWebhookPayloadSchema = z.object({
  list_folder: z.object({
    accounts: z.array(z.string().min(1).max(512)).max(10_000),
  }),
  delta: z
    .object({
      users: z.array(z.number().int().nonnegative().safe()).max(10_000),
    })
    .optional(),
});

export type DropboxWebhookPayload = z.infer<typeof dropboxWebhookPayloadSchema>;

export class DropboxWebhookVerificationError extends Error {
  constructor(message = "The Dropbox webhook signature is invalid.") {
    super(message);
    this.name = "DropboxWebhookVerificationError";
  }
}

export function verifyDropboxWebhookSignature(input: {
  rawBody: Uint8Array;
  signature: string | null | undefined;
  appSecret: string;
}): void {
  if (input.rawBody.byteLength > MAX_WEBHOOK_BODY_BYTES || input.appSecret.length === 0) {
    throw new DropboxWebhookVerificationError();
  }
  let supplied: Buffer;
  try {
    supplied = Buffer.from(webhookSignatureSchema.parse(input.signature), "hex");
  } catch {
    throw new DropboxWebhookVerificationError();
  }
  const expected = createHmac("sha256", input.appSecret).update(input.rawBody).digest();
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new DropboxWebhookVerificationError();
  }
}

export function verifyAndParseDropboxWebhook(input: {
  rawBody: Uint8Array;
  signature: string | null | undefined;
  appSecret: string;
}): DropboxWebhookPayload {
  verifyDropboxWebhookSignature(input);
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(input.rawBody);
    return dropboxWebhookPayloadSchema.parse(JSON.parse(decoded) as unknown);
  } catch {
    throw new DropboxWebhookVerificationError("The authenticated Dropbox webhook body is invalid.");
  }
}

export function createDropboxWebhookChallengeResponse(challenge: string): {
  body: string;
  headers: Readonly<Record<string, string>>;
} {
  return {
    body: webhookChallengeSchema.parse(challenge),
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "x-content-type-options": "nosniff",
    },
  };
}
