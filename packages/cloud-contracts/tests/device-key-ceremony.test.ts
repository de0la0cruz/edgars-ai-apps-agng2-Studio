import { describe, expect, it } from "vitest";

import {
  DeviceKeyCeremonyConfirmationQuerySchema,
  DeviceKeyCeremonyConfirmationSchema,
  DeviceKeyCeremonyLocalCancellationReceiptSchema,
  DeviceKeyCeremonyPreProofResolutionQuerySchema,
  DeviceKeyCeremonyRecoveryResultSchema,
  DeviceRepairAuthorityRequestSchema,
  DeviceRepairAuthorityResultSchema,
  deviceKeyCeremonyRecoveryQuerySha256,
  deviceKeyCeremonyPreProofResolutionQuerySha256,
  parseDeviceKeyCeremonyPreProofResolutionResult,
  parseDeviceKeyCeremonyRecoveryResultForQuery,
} from "../src/device-key-ceremony.js";

const uuid = (suffix: string): string => `10000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const sha = (value: string): string => value.repeat(64);

describe("device-key ceremony recovery contracts", () => {
  it.each([
    ["rotate", 20, 22],
    ["re_pair", 20, 21],
  ] as const)(
    "binds %s confirmation to its exact row sequence",
    (ceremonyKind, expected, final) => {
      const confirmation = {
        resultVersion: "agng-device-key-ceremony-confirmation-v1",
        ceremonyId: uuid("1"),
        operationId: uuid("2"),
        authorizationId: uuid("3"),
        authorizationReceiptSha256: sha("a"),
        ceremonyKind,
        deviceId: uuid("4"),
        priorKeyVersion: 4,
        activeKeyVersion: 5,
        priorPublicKeySha256: sha("b"),
        activePublicKeySha256: sha("c"),
        ownerConfirmationSha256: sha("d"),
        expectedDeviceRowVersion: expected,
        deviceRowVersion: final,
        outcome: "idempotent",
        activatedAt: "2026-07-16T20:00:00.000Z",
        requiresSessionRefresh: true,
      };
      expect(DeviceKeyCeremonyConfirmationSchema.parse(confirmation)).toEqual(confirmation);
      expect(() =>
        DeviceKeyCeremonyConfirmationSchema.parse({
          ...confirmation,
          deviceRowVersion: final + 1,
        }),
      ).toThrow("ceremony-specific activation sequence");
    },
  );

  it("requires exact proof and expected-row selectors for lost-response lookup", () => {
    const query = {
      queryVersion: "agng-device-key-ceremony-confirmation-query-v1",
      protocolVersion: "1.0.0",
      ceremonyId: uuid("1"),
      operationId: uuid("2"),
      authorizationId: uuid("3"),
      authorizationReceiptSha256: sha("a"),
      commandId: uuid("4"),
      commandSha256: sha("b"),
      ceremonyKind: "rotate",
      deviceId: uuid("5"),
      currentKeyVersion: 1,
      nextKeyVersion: 2,
      priorPublicKeySha256: sha("c"),
      newPublicKeySha256: sha("d"),
      ownerConfirmationSha256: sha("e"),
      expectedDeviceRowVersion: 8,
      challengeId: uuid("6"),
      challengeSha256: sha("f"),
      proofSha256: sha("1"),
    };
    expect(DeviceKeyCeremonyConfirmationQuerySchema.parse(query)).toEqual(query);
    const withoutProof: Partial<typeof query> = { ...query };
    delete withoutProof.proofSha256;
    expect(DeviceKeyCeremonyConfirmationQuerySchema.safeParse(withoutProof).success).toBe(false);
  });

  it("distinguishes pending from authoritative terminal recovery and exact-binds every result", () => {
    const query = DeviceKeyCeremonyConfirmationQuerySchema.parse({
      queryVersion: "agng-device-key-ceremony-confirmation-query-v1",
      protocolVersion: "1.0.0",
      ceremonyId: uuid("1"),
      operationId: uuid("2"),
      authorizationId: uuid("3"),
      authorizationReceiptSha256: sha("a"),
      commandId: uuid("4"),
      commandSha256: sha("b"),
      ceremonyKind: "rotate",
      deviceId: uuid("5"),
      currentKeyVersion: 1,
      nextKeyVersion: 2,
      priorPublicKeySha256: sha("c"),
      newPublicKeySha256: sha("d"),
      ownerConfirmationSha256: sha("e"),
      expectedDeviceRowVersion: 8,
      challengeId: uuid("6"),
      challengeSha256: sha("f"),
      proofSha256: sha("1"),
    });
    const querySha256 = deviceKeyCeremonyRecoveryQuerySha256(query);
    const pending = {
      resultVersion: "agng-device-key-ceremony-recovery-v1",
      status: "pending",
      querySha256,
    } as const;
    const terminal = {
      resultVersion: "agng-device-key-ceremony-recovery-v1",
      status: "terminal_unconsumed",
      querySha256,
      terminalStatus: "expired",
      terminalAt: "2026-07-16T20:10:00.000Z",
    } as const;

    expect(parseDeviceKeyCeremonyRecoveryResultForQuery({ query, result: pending })).toEqual(
      pending,
    );
    expect(parseDeviceKeyCeremonyRecoveryResultForQuery({ query, result: terminal })).toEqual(
      terminal,
    );
    expect(
      DeviceKeyCeremonyRecoveryResultSchema.safeParse({
        ...terminal,
        terminalStatus: "missing",
      }).success,
    ).toBe(false);
    expect(() =>
      parseDeviceKeyCeremonyRecoveryResultForQuery({
        query,
        result: { ...pending, querySha256: sha("9") },
      }),
    ).toThrow("exact query");
  });

  it("rejects a confirmed wrapper whose semantic receipt conflicts with its exact query", () => {
    const query = DeviceKeyCeremonyConfirmationQuerySchema.parse({
      queryVersion: "agng-device-key-ceremony-confirmation-query-v1",
      protocolVersion: "1.0.0",
      ceremonyId: uuid("1"),
      operationId: uuid("2"),
      authorizationId: uuid("3"),
      authorizationReceiptSha256: sha("a"),
      commandId: uuid("4"),
      commandSha256: sha("b"),
      ceremonyKind: "rotate",
      deviceId: uuid("5"),
      currentKeyVersion: 1,
      nextKeyVersion: 2,
      priorPublicKeySha256: sha("c"),
      newPublicKeySha256: sha("d"),
      ownerConfirmationSha256: sha("e"),
      expectedDeviceRowVersion: 8,
      challengeId: uuid("6"),
      challengeSha256: sha("f"),
      proofSha256: sha("1"),
    });
    const confirmation = DeviceKeyCeremonyConfirmationSchema.parse({
      resultVersion: "agng-device-key-ceremony-confirmation-v1",
      ceremonyId: query.ceremonyId,
      operationId: query.operationId,
      authorizationId: query.authorizationId,
      authorizationReceiptSha256: query.authorizationReceiptSha256,
      ceremonyKind: query.ceremonyKind,
      deviceId: query.deviceId,
      priorKeyVersion: query.currentKeyVersion,
      activeKeyVersion: query.nextKeyVersion,
      priorPublicKeySha256: query.priorPublicKeySha256,
      activePublicKeySha256: query.newPublicKeySha256,
      ownerConfirmationSha256: query.ownerConfirmationSha256,
      expectedDeviceRowVersion: query.expectedDeviceRowVersion,
      deviceRowVersion: 10,
      outcome: "activated",
      activatedAt: "2026-07-16T20:00:00.000Z",
      requiresSessionRefresh: true,
    });
    const result = {
      resultVersion: "agng-device-key-ceremony-recovery-v1",
      status: "confirmed",
      querySha256: deviceKeyCeremonyRecoveryQuerySha256(query),
      confirmation,
    } as const;
    expect(parseDeviceKeyCeremonyRecoveryResultForQuery({ query, result })).toEqual(result);
    expect(() =>
      parseDeviceKeyCeremonyRecoveryResultForQuery({
        query,
        result: {
          ...result,
          confirmation: { ...confirmation, activePublicKeySha256: sha("9") },
        },
      }),
    ).toThrow("conflicts with the exact query");
  });

  it("discriminates a locally authoritative cancellation as strictly pre-proof", () => {
    const receipt = {
      receiptVersion: "agng-device-key-local-cancellation-v1",
      protocolVersion: "1.0.0",
      ceremonyId: uuid("1"),
      operationId: uuid("2"),
      authorizationId: uuid("3"),
      authorizationReceiptSha256: sha("a"),
      commandId: uuid("4"),
      commandSha256: sha("b"),
      ceremonyKind: "rotate",
      deviceId: uuid("5"),
      currentKeyVersion: 1,
      nextKeyVersion: 2,
      priorPublicKeySha256: sha("c"),
      newPublicKeySha256: sha("d"),
      ownerConfirmationSha256: sha("e"),
      expectedDeviceRowVersion: 8,
      proofState: "not_submitted",
      terminalStatus: "cancelled",
      cancelledAt: "2026-07-16T20:10:00.000Z",
    } as const;
    expect(DeviceKeyCeremonyLocalCancellationReceiptSchema.parse(receipt)).toEqual(receipt);
    expect(
      DeviceKeyCeremonyLocalCancellationReceiptSchema.safeParse({
        ...receipt,
        proofState: "submitted",
      }).success,
    ).toBe(false);
  });

  it("exact-binds authoritative cancellation after a lost challenge response", () => {
    const query = DeviceKeyCeremonyPreProofResolutionQuerySchema.parse({
      queryVersion: "agng-device-key-pre-proof-resolution-query-v1",
      protocolVersion: "1.0.0",
      ceremonyId: uuid("1"),
      operationId: uuid("2"),
      authorizationId: uuid("3"),
      authorizationReceiptSha256: sha("a"),
      commandId: uuid("4"),
      commandSha256: sha("b"),
      ceremonyKind: "rotate",
      deviceId: uuid("5"),
      currentKeyVersion: 1,
      nextKeyVersion: 2,
      priorPublicKeySha256: sha("c"),
      newPublicKeySha256: sha("d"),
      ownerConfirmationSha256: sha("e"),
      expectedDeviceRowVersion: 8,
      enrollmentCodeSha256: sha("f"),
    });
    const result = {
      resultVersion: "agng-device-key-pre-proof-resolution-v1",
      status: "terminal_unconsumed",
      querySha256: deviceKeyCeremonyPreProofResolutionQuerySha256(query),
      terminalStatus: "cancelled",
      terminalAt: "2026-07-16T20:10:00.000Z",
    } as const;
    expect(parseDeviceKeyCeremonyPreProofResolutionResult({ query, result })).toEqual(result);
    expect(() =>
      parseDeviceKeyCeremonyPreProofResolutionResult({
        query,
        result: { ...result, querySha256: sha("9") },
      }),
    ).toThrow("exact query");
  });

  it("keeps identity repair bounded and binds its one revocation row mutation", () => {
    const request = {
      authorityVersion: "agng-device-repair-authority-v1",
      commandId: uuid("1"),
      ceremonyId: uuid("2"),
      deviceId: uuid("3"),
      expectedDeviceRowVersion: 9,
      expectedKeyVersion: 2,
      ownerConfirmationSha256: sha("a"),
      idempotencyKey: "repair-authority-0001",
      reasonCode: "owner_confirmed_repair",
      lifetimeSeconds: 300,
    };
    expect(DeviceRepairAuthorityRequestSchema.parse(request)).toEqual(request);
    expect(
      DeviceRepairAuthorityRequestSchema.safeParse({ ...request, lifetimeSeconds: 601 }).success,
    ).toBe(false);

    const result = {
      resultVersion: "agng-device-repair-authority-result-v1",
      commandId: request.commandId,
      ceremonyId: request.ceremonyId,
      deviceId: request.deviceId,
      commandSha256: sha("b"),
      ownerConfirmationSha256: request.ownerConfirmationSha256,
      priorKeyVersion: request.expectedKeyVersion,
      priorDeviceRowVersion: request.expectedDeviceRowVersion,
      authorityExpectedDeviceRowVersion: request.expectedDeviceRowVersion + 1,
      authorityRowVersion: 1,
      outcome: "staged",
    };
    expect(DeviceRepairAuthorityResultSchema.parse(result)).toEqual(result);
    expect(() =>
      DeviceRepairAuthorityResultSchema.parse({
        ...result,
        authorityExpectedDeviceRowVersion: request.expectedDeviceRowVersion + 2,
      }),
    ).toThrow("single atomic revocation mutation");
  });
});
