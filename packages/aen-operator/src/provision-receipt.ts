import { createHash } from "node:crypto";

import { z } from "zod";

import { failOperator } from "./errors.js";

const PROVISION_RECEIPT_MAX_BYTES = 4 * 1_024;
const RUNTIME_INSTANCE_ID_DOMAIN = "agng/aen/d1a/runtime-instance-identity/v1";

const sha256HexSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const publicCometIdentityHexSchema = z.string().regex(/^[a-f0-9]{40}$/u);

const provisionReceiptV2Schema = z
  .object({
    schemaVersion: z.literal("agng-aen-d1a-provision-receipt-v2"),
    kind: z.literal("agng.aen.d1a.provision-receipt.v2"),
    status: z.literal("PROVISIONED_FRESH_ROOT_NON_ACTIVATING"),
    chainId: z.literal("agng-aen-devnet-1"),
    initialHeight: z.literal(1),
    runtimeInstanceId: sha256HexSchema,
    genesisSha256: sha256HexSchema,
    consensusPublicKeyFingerprintSha256: sha256HexSchema,
    validatorAddressHex: publicCometIdentityHexSchema,
    nodeId: publicCometIdentityHexSchema,
    activationAuthority: z.literal("NONE"),
    transactionAuthority: z.literal("DISABLED"),
    privateMaterialEmittedInPublicReceipt: z.literal(false),
  })
  .strict();

export type ProvisionReceiptV2 = Readonly<z.infer<typeof provisionReceiptV2Schema>>;

export interface ProvisionedRuntimeInstanceIdentity {
  readonly genesisSha256: string;
  readonly consensusPublicKeyFingerprintSha256: string;
  readonly nodeId: string;
}

function framed(value: Uint8Array): Buffer {
  const prefix = Buffer.alloc(8);
  prefix.writeBigUInt64BE(BigInt(value.byteLength));
  return Buffer.concat([prefix, value]);
}

/**
 * Reproduces the public runtime-identity derivation performed by the D1A Go
 * provisioner. It neither reads private material nor grants activation or
 * signing authority.
 */
export function deriveProvisionedRuntimeInstanceId(
  identity: ProvisionedRuntimeInstanceIdentity,
): string {
  const parsed = z
    .object({
      genesisSha256: sha256HexSchema,
      consensusPublicKeyFingerprintSha256: sha256HexSchema,
      nodeId: publicCometIdentityHexSchema,
    })
    .strict()
    .safeParse(identity);
  if (!parsed.success) {
    failOperator("AEN_OPERATOR_SCHEMA_INVALID", "provision receipt identity is invalid");
  }

  const hash = createHash("sha256");
  for (const value of [
    Buffer.from(RUNTIME_INSTANCE_ID_DOMAIN, "utf8"),
    Buffer.from(parsed.data.genesisSha256, "hex"),
    Buffer.from(parsed.data.consensusPublicKeyFingerprintSha256, "utf8"),
    Buffer.from(parsed.data.nodeId, "utf8"),
  ]) {
    hash.update(framed(value));
  }
  return hash.digest("hex");
}

/**
 * Verifies one exact compact JSON receipt emitted by provision.MarshalReceipt.
 * A transport newline, if present on aen-provision stdout, must be removed by
 * the bounded transport reader before calling this function.
 */
export function verifyProvisionReceiptV2(body: Uint8Array): ProvisionReceiptV2 {
  if (body.byteLength === 0 || body.byteLength > PROVISION_RECEIPT_MAX_BYTES) {
    failOperator("AEN_OPERATOR_SCHEMA_INVALID", "provision receipt bytes are invalid");
  }

  let text: string;
  let input: unknown;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(body);
    input = JSON.parse(text) as unknown;
  } catch {
    failOperator("AEN_OPERATOR_SCHEMA_INVALID", "provision receipt JSON is invalid");
  }

  const parsed = provisionReceiptV2Schema.safeParse(input);
  if (!parsed.success) {
    failOperator("AEN_OPERATOR_SCHEMA_INVALID", "provision receipt schema is invalid");
  }
  if (JSON.stringify(parsed.data) !== text) {
    failOperator("AEN_OPERATOR_SCHEMA_INVALID", "provision receipt encoding is noncanonical");
  }

  const expectedRuntimeInstanceId = deriveProvisionedRuntimeInstanceId({
    genesisSha256: parsed.data.genesisSha256,
    consensusPublicKeyFingerprintSha256: parsed.data.consensusPublicKeyFingerprintSha256,
    nodeId: parsed.data.nodeId,
  });
  if (parsed.data.runtimeInstanceId !== expectedRuntimeInstanceId) {
    failOperator("AEN_OPERATOR_SCHEMA_INVALID", "provision receipt identity binding is invalid");
  }

  return Object.freeze({ ...parsed.data });
}
