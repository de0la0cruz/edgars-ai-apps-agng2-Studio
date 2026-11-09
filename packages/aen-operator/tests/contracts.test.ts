import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  AenOperatorError,
  BACKUP_RESTORE_DECLARATION_NONCLAIM,
  SOCKET_DECLARATION_NONCLAIM,
  assertNumericLoopbackRouteDeclaration,
  assertNumericLoopbackSocketDeclaration,
  assertOfflineNonSigningRestore,
  assertSeparatedBackupIdentities,
  OperatorActivationIdentifierSchema,
  parseBackupIdentity,
} from "../src/index.js";

const digestA = "a".repeat(64);
const digestB = "b".repeat(64);
const digestC = "c".repeat(64);
const digestD = "d".repeat(64);

function expectCode(code: string) {
  return (error: unknown): boolean => error instanceof AenOperatorError && error.code === code;
}

function expectSynchronousCode(callback: () => unknown, code: string): void {
  let observed: unknown;
  try {
    callback();
  } catch (error) {
    observed = error;
  }
  expect(observed).toSatisfy(expectCode(code));
}

describe("AEN operator declaration-only contracts", () => {
  it("keeps state, signing state, and encrypted validator-key identities explicitly bound and separate", () => {
    const common = {
      version: 2 as const,
      chainId: "aen-devnet-1",
      runtimeInstanceId: "aen-runtime-test-1",
      genesisSha256: digestA,
      releaseSha256: digestB,
      createdAt: "2026-07-20T00:00:00.000Z",
    };
    const state = parseBackupIdentity({
      ...common,
      kind: "STATE_BACKUP",
      backupId: "state-1",
      snapshotHeight: 12,
      appHashSha256: digestC,
      stateSha256: digestD,
      validatorSigningStateSha256: digestA,
      consensusPublicKeyFingerprint: digestB,
      signingHeight: 12,
      signingRound: 0,
      signingStep: 3,
      encryptedValidatorKeyMaterial: false,
      signingCapable: false,
      signerAuthorityRegistryIncluded: false,
      signerNonceAuthorityIncluded: false,
    });
    const validatorKey = parseBackupIdentity({
      ...common,
      kind: "ENCRYPTED_VALIDATOR_KEY_BACKUP",
      backupId: "validator-key-1",
      consensusPublicKeyFingerprint: digestB,
      ciphertextSha256: digestC,
      encryptionProfile: "AGE_X25519",
      encryptedValidatorKeyMaterial: true,
      signingCapable: false,
      signerAuthorityRegistryIncluded: false,
      signerNonceAuthorityIncluded: false,
    });
    expect(assertSeparatedBackupIdentities(state, validatorKey)).toEqual({ state, validatorKey });
    expectSynchronousCode(
      () =>
        assertSeparatedBackupIdentities(state, {
          ...validatorKey,
          runtimeInstanceId: "aen-runtime-clone-1",
        }),
      "AEN_BACKUP_IDENTITIES_NOT_SEPARATE",
    );
    expect(BACKUP_RESTORE_DECLARATION_NONCLAIM).toContain("do not");
  });

  it("matches the Go node's shared activation-identifier vectors", () => {
    const vectors = JSON.parse(
      readFileSync(
        path.resolve(
          import.meta.dirname,
          "../../../aen/node/testdata/operator-identifiers.v1.json",
        ),
        "utf8",
      ),
    ) as {
      schemaVersion: number;
      kind: string;
      accepted: string[];
      rejected: string[];
    };
    expect(vectors.schemaVersion).toBe(1);
    expect(vectors.kind).toBe("agng.aen.operator-identifier-vectors.v1");
    expect(vectors.accepted.length).toBeGreaterThan(0);
    expect(vectors.rejected.length).toBeGreaterThan(0);
    for (const value of vectors.accepted) {
      expect(OperatorActivationIdentifierSchema.safeParse(value).success, value).toBe(true);
    }
    for (const value of vectors.rejected) {
      expect(OperatorActivationIdentifierSchema.safeParse(value).success, value).toBe(false);
    }
  });

  it("permits only a declaration explicitly labeled as non-execution evidence", () => {
    const safe = {
      version: 2 as const,
      evidenceClass: "DECLARATION_ONLY_NOT_EXECUTION_EVIDENCE" as const,
      mode: "OFFLINE_NON_SIGNING" as const,
      networkEnabled: false as const,
      signingEnabled: false as const,
      transactionIngressEnabled: false as const,
      restoreState: true,
      restoreEncryptedValidatorKeyBackup: false,
    };
    expect(assertOfflineNonSigningRestore(safe)).toEqual(safe);
    expectSynchronousCode(
      () => assertOfflineNonSigningRestore({ ...safe, signingEnabled: true } as never),
      "AEN_RESTORE_MUST_BE_OFFLINE_NON_SIGNING",
    );
  });

  it("accepts only exact numeric-loopback declarations without claiming listener evidence", () => {
    const evidenceClass = "DECLARATION_ONLY_NOT_LISTENER_EVIDENCE" as const;
    expect(
      assertNumericLoopbackSocketDeclaration({
        evidenceClass,
        host: "127.0.0.1",
        port: 26657,
        protocol: "http",
      }),
    ).toEqual({ evidenceClass, host: "127.0.0.1", port: 26657, protocol: "http" });
    for (const host of ["localhost", "0.0.0.0", "::", "192.168.1.5", "example.com"]) {
      expectSynchronousCode(
        () =>
          assertNumericLoopbackSocketDeclaration({
            evidenceClass,
            host,
            port: 26657,
            protocol: "http",
          }),
        "AEN_SOCKET_NOT_NUMERIC_LOOPBACK",
      );
    }
    expect(SOCKET_DECLARATION_NONCLAIM).toContain("not evidence");
  });

  it("rejects public, credential-bearing, implicit-port, and fragmented route declarations", () => {
    const evidenceClass = "DECLARATION_ONLY_NOT_LISTENER_EVIDENCE" as const;
    expect(
      assertNumericLoopbackRouteDeclaration({
        evidenceClass,
        url: "http://127.0.0.1:26657/status",
      }),
    ).toEqual({ evidenceClass, url: "http://127.0.0.1:26657/status" });
    for (const url of [
      "http://localhost:26657/status",
      "http://0.0.0.0:26657/status",
      "http://10.0.0.2:26657/status",
      "http://127.0.0.1/status",
      "http://user:pass@127.0.0.1:26657/status",
      "http://127.0.0.1:26657/status#fragment",
    ]) {
      expectSynchronousCode(
        () => assertNumericLoopbackRouteDeclaration({ evidenceClass, url }),
        "AEN_SOCKET_NOT_NUMERIC_LOOPBACK",
      );
    }
  });
});
