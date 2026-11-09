import { describe, expect, it } from "vitest";

import { AenOperatorError } from "../src/errors.js";
import {
  deriveProvisionedRuntimeInstanceId,
  verifyProvisionReceiptV2,
} from "../src/provision-receipt.js";

const GENESIS_SHA256 = "00".repeat(32);
const CONSENSUS_FINGERPRINT_SHA256 = "11".repeat(32);
const NODE_ID = "22".repeat(20);
const VALIDATOR_ADDRESS = "33".repeat(20);
const CROSS_LANGUAGE_RUNTIME_INSTANCE_ID =
  "1f5b106b959e363b76e3601c6e65b43999ac9db773f62e7fd05a4c4d0218a5ff";

function receipt(
  overrides: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> {
  return {
    schemaVersion: "agng-aen-d1a-provision-receipt-v2",
    kind: "agng.aen.d1a.provision-receipt.v2",
    status: "PROVISIONED_FRESH_ROOT_NON_ACTIVATING",
    chainId: "agng-aen-devnet-1",
    initialHeight: 1,
    runtimeInstanceId: CROSS_LANGUAGE_RUNTIME_INSTANCE_ID,
    genesisSha256: GENESIS_SHA256,
    consensusPublicKeyFingerprintSha256: CONSENSUS_FINGERPRINT_SHA256,
    validatorAddressHex: VALIDATOR_ADDRESS,
    nodeId: NODE_ID,
    activationAuthority: "NONE",
    transactionAuthority: "DISABLED",
    privateMaterialEmittedInPublicReceipt: false,
    ...overrides,
  };
}

function bytes(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value), "utf8");
}

function expectClosedFailure(body: Uint8Array, forbidden?: string): void {
  try {
    verifyProvisionReceiptV2(body);
    throw new Error("expected provision receipt rejection");
  } catch (error) {
    expect(error).toBeInstanceOf(AenOperatorError);
    expect((error as AenOperatorError).code).toBe("AEN_OPERATOR_SCHEMA_INVALID");
    if (forbidden !== undefined) {
      expect(String(error)).not.toContain(forbidden);
    }
  }
}

describe("D1A Provision Receipt v2", () => {
  it("matches the Go derivation vector and freezes one exact canonical receipt", () => {
    expect(
      deriveProvisionedRuntimeInstanceId({
        genesisSha256: GENESIS_SHA256,
        consensusPublicKeyFingerprintSha256: CONSENSUS_FINGERPRINT_SHA256,
        nodeId: NODE_ID,
      }),
    ).toBe(CROSS_LANGUAGE_RUNTIME_INSTANCE_ID);

    const parsed = verifyProvisionReceiptV2(bytes(receipt()));
    expect(parsed.runtimeInstanceId).toBe(CROSS_LANGUAGE_RUNTIME_INSTANCE_ID);
    expect(parsed.genesisSha256).toBe(GENESIS_SHA256);
    expect(parsed.consensusPublicKeyFingerprintSha256).toBe(CONSENSUS_FINGERPRINT_SHA256);
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  it.each([
    ["substituted runtime identity", { runtimeInstanceId: "44".repeat(32) }],
    ["wrong schema", { schemaVersion: "agng-aen-d1a-provision-receipt-v1" }],
    ["wrong chain", { chainId: "attacker-chain" }],
    ["invalid digest", { genesisSha256: "A".repeat(64) }],
    ["invalid node identity", { nodeId: "22".repeat(19) }],
    ["private material declaration", { privateMaterialEmittedInPublicReceipt: true }],
  ])("rejects %s", (_label, override) => {
    expectClosedFailure(bytes(receipt(override)));
  });

  it("rejects duplicate, unknown, missing, reordered, or noncanonical JSON", () => {
    const canonical = JSON.stringify(receipt());
    expectClosedFailure(
      Buffer.from(
        canonical.replace('{"schemaVersion":', '{"schemaVersion":"duplicate","schemaVersion":'),
      ),
      "duplicate",
    );
    expectClosedFailure(bytes(receipt({ unexpected: "private-sentinel" })), "private-sentinel");

    const missing = { ...receipt() };
    delete missing.validatorAddressHex;
    expectClosedFailure(bytes(missing));

    const parsed = JSON.parse(canonical) as Record<string, unknown>;
    const reordered = {
      kind: parsed.kind,
      schemaVersion: parsed.schemaVersion,
      ...Object.fromEntries(
        Object.entries(parsed).filter(([key]) => key !== "kind" && key !== "schemaVersion"),
      ),
    };
    expectClosedFailure(bytes(reordered));
    expectClosedFailure(Buffer.from(` ${canonical}`, "utf8"));
    expectClosedFailure(Buffer.from(`${canonical}\n`, "utf8"));
  });

  it("rejects empty, oversized, and invalid UTF-8 input without reflecting bytes", () => {
    expectClosedFailure(Buffer.alloc(0));
    expectClosedFailure(Buffer.alloc(4_097, 0x78));
    expectClosedFailure(Buffer.from([0xff, 0xfe, 0xfd]));
  });
});
