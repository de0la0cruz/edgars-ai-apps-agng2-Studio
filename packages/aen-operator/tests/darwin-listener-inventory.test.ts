import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  DarwinListenerInventoryError,
  collectDarwinListenerInventory,
  darwinListenerInventoryInternal,
  type DarwinListenerInventoryErrorCode,
  type DarwinListenerProbeSession,
  type DarwinNativeListenerInventoryReceipt,
  type DarwinNativeSocketFDObservation,
  type ExpectedDarwinProcessIdentity,
  verifyDarwinListenerInventory,
} from "../src/darwin-listener-inventory.js";

const NATIVE_SCHEMA = "agng-aen-d1a-darwin-listener-inventory-v2";
const NATIVE_KIND = "agng.aen.d1a.darwin-listener-inventory.v2";
const NATIVE_AUTHORITY =
  "TWO_STABLE_KERNEL_PASSES_BRACKETED_BY_EXACT_PROCESS_IDENTITY_NONAUTHORIZING";
const OBSERVATION_INVOCATION = "b".repeat(64);
const STARTED_MICROS = 1_760_000_000_123_456;

let fixture: RuntimeFixture | undefined;
const sessions = new Set<DarwinListenerProbeSession>();

interface RuntimeFixture {
  readonly container: string;
  readonly policy: {
    runtimeRoot: string;
    repositoryRoot: string;
    synchronizedRoots: string[];
  };
  cleanup(): Promise<void>;
}

async function createRuntimeFixture(): Promise<RuntimeFixture> {
  const realTmp = await realpath(os.tmpdir());
  const container = await mkdtemp(path.join(realTmp, "agng-listener-inventory-"));
  await chmod(container, 0o700);
  const repositoryRoot = path.join(container, "repository");
  const runtimeRoot = path.join(container, "runtime");
  await mkdir(repositoryRoot, { mode: 0o700 });
  await mkdir(runtimeRoot, { mode: 0o700 });
  return {
    container,
    policy: { runtimeRoot, repositoryRoot, synchronizedRoots: [] },
    async cleanup() {
      await rm(container, { force: true, recursive: true });
    },
  };
}

afterEach(async () => {
  await Promise.allSettled(
    [...sessions].map((session) =>
      darwinListenerInventoryInternal.closeFixtureSessionForTestOnly(session),
    ),
  );
  sessions.clear();
  await fixture?.cleanup();
  fixture = undefined;
});

function expectCode(code: DarwinListenerInventoryErrorCode) {
  return (error: unknown): boolean =>
    error instanceof DarwinListenerInventoryError && error.code === code;
}

function expectSyncCode(action: () => unknown, code: DarwinListenerInventoryErrorCode): void {
  let observed: unknown;
  try {
    action();
  } catch (error) {
    observed = error;
  }
  expect(observed).toSatisfy(expectCode(code));
}

function expectedProcess(): ExpectedDarwinProcessIdentity {
  return darwinListenerInventoryInternal.expectedProcessForTestOnly({
    pid: 31_337,
    startedUnixMicroseconds: STARTED_MICROS,
  });
}

function nonInet(fd: number): DarwinNativeSocketFDObservation {
  return {
    fd,
    family: "NON_INET",
    transport: "OTHER",
    socketType: "OTHER",
    state: "NOT_APPLICABLE",
    localAddress: "NONE",
    localPort: 0,
  };
}

function tcp4(
  fd: number,
  port: number,
  overrides: Partial<DarwinNativeSocketFDObservation> = {},
): DarwinNativeSocketFDObservation {
  return {
    fd,
    family: "IPV4",
    transport: "TCP",
    socketType: "STREAM",
    state: "LISTEN",
    localAddress: "127.0.0.1",
    localPort: port,
    ...overrides,
  };
}

function validSockets(): DarwinNativeSocketFDObservation[] {
  return [nonInet(3), nonInet(4), tcp4(10, 27_656), tcp4(11, 27_657)];
}

function seal(
  expected: ExpectedDarwinProcessIdentity,
  sockets: DarwinNativeSocketFDObservation[] = validSockets(),
  observationInvocationSha256 = OBSERVATION_INVOCATION,
): DarwinNativeListenerInventoryReceipt {
  return darwinListenerInventoryInternal.sealNativeReceiptForTestOnly({
    schemaVersion: NATIVE_SCHEMA,
    kind: NATIVE_KIND,
    operation: "LISTENER_INVENTORY",
    observationInvocationSha256,
    pid: expected.pid,
    parentPid: expected.parentPid,
    effectiveUid: expected.effectiveUid,
    realUid: expected.realUid,
    startedUnixSeconds: expected.startedUnixSeconds,
    startedUnixMicroseconds: expected.startedUnixMicroseconds,
    processIdentitySha256: expected.identitySha256,
    stablePasses: 2,
    socketFdCount: sockets.length,
    socketFds: sockets,
    activationAuthority: "NONE",
    observationAuthority: NATIVE_AUTHORITY,
  });
}

function receiptBytes(receipt: DarwinNativeListenerInventoryReceipt): Buffer {
  return Buffer.from(JSON.stringify(receipt), "utf8");
}

function canonicalJson(value: unknown): string {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  ) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)))
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

function nodeHelper(script: string): Buffer {
  return Buffer.from(`#!${process.execPath}\n${script}\n`, "utf8");
}

function outputHelper(body: string): Buffer {
  return nodeHelper(
    `process.stdin.resume();process.stdin.once("end",()=>process.stdout.write(${JSON.stringify(
      body,
    )}));`,
  );
}

function invocationEchoHelper(template: DarwinNativeListenerInventoryReceipt): Buffer {
  return nodeHelper(`
const { createHash } = require("node:crypto");
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.once("end", () => {
  const request = JSON.parse(input);
  const receipt = ${JSON.stringify(template)};
  receipt.observationInvocationSha256 = request.observationInvocationSha256;
  const hash = createHash("sha256");
  const frame = (value) => {
    const body = Buffer.from(String(value), "utf8");
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(body.byteLength));
    hash.update(length);
    hash.update(body);
  };
  frame("agng/aen/d1a/darwin-listener-inventory/v2");
  for (const value of [
    receipt.operation,
    receipt.observationInvocationSha256,
    receipt.pid,
    receipt.parentPid,
    receipt.effectiveUid,
    receipt.realUid,
    receipt.startedUnixMicroseconds,
    receipt.processIdentitySha256,
    receipt.stablePasses,
    receipt.socketFdCount,
  ]) frame(value);
  for (const socket of receipt.socketFds) {
    for (const value of [
      socket.fd,
      socket.family,
      socket.transport,
      socket.socketType,
      socket.state,
      socket.localAddress,
      socket.localPort,
    ]) frame(value);
  }
  frame(receipt.activationAuthority);
  frame(receipt.observationAuthority);
  receipt.inventorySha256 = hash.digest("hex");
  process.stdout.write(JSON.stringify(receipt) + "\\n");
});`);
}

async function prepareHelper(bytes: Uint8Array, timeoutMs = 2_000) {
  fixture ??= await createRuntimeFixture();
  const session = await darwinListenerInventoryInternal.prepareFixtureSessionForTestOnly({
    executableBytes: bytes,
    snapshotRootPolicy: fixture.policy,
    timeoutMs,
  });
  sessions.add(session);
  return session;
}

describe("Darwin listener inventory verification", () => {
  it("emits an invocation-bound v3 process-socket receipt without claiming kernel-table authority", () => {
    const expected = expectedProcess();
    const verified = verifyDarwinListenerInventory({
      receiptBytes: receiptBytes(seal(expected)),
      expectedProcess: expected,
      expectedObservationInvocationSha256: OBSERVATION_INVOCATION,
      observedFinalizedHeight: 42,
    });

    expect(verified).toMatchObject({
      activationAuthority: "NONE",
      runtimeAcceptance: "NOT_CLAIMED",
      receipt: {
        schemaVersion: 3,
        kind: "agng.aen.d1a.process-listener-inventory.v3",
        evidenceClass: "ACTUAL_PROCESS_SOCKET_FD_INVENTORY",
        observationInvocationSha256: OBSERVATION_INVOCATION,
        nativeInventorySha256: verified.nativeReceipt.inventorySha256,
        allProcessSocketFileDescriptorsAccountedFor: true,
        allInternetSocketFileDescriptorsAccountedFor: true,
        stableNativeInventoryPasses: 2,
        wildcardOrNonLoopbackListenerCount: 0,
        observedAtFinalizedHeight: 42,
        networkAuthority: "LOOPBACK_ONLY",
      },
    });
    expect(verified.receipt).not.toHaveProperty("kernelInventorySha256");
    expect(verified.receipt).not.toHaveProperty("ipv4KernelTableInspected");
    expect(verified.receipt).not.toHaveProperty("ipv6KernelTableInspected");
    const { receiptSha256, ...receiptBody } = verified.receipt;
    expect(receiptSha256).toBe(
      createHash("sha256")
        .update(`AGNG_AEN_D1A_PROCESS_LISTENER_INVENTORY_RECEIPT_V3\0${canonicalJson(receiptBody)}`)
        .digest("hex"),
    );
    expect(Object.isFrozen(verified)).toBe(true);
    expect(Object.isFrozen(verified.receipt.listeners)).toBe(true);
  });

  it.each([
    ["extra TCP", [nonInet(3), tcp4(10, 27_656), tcp4(11, 27_657), tcp4(12, 30_000)]],
    [
      "UDP",
      [
        nonInet(3),
        tcp4(10, 27_656),
        tcp4(11, 27_657),
        tcp4(12, 30_000, {
          transport: "UDP",
          socketType: "DATAGRAM",
          state: "NOT_APPLICABLE",
        }),
      ],
    ],
    [
      "IPv6",
      [
        nonInet(3),
        tcp4(10, 27_656),
        tcp4(11, 27_657),
        tcp4(12, 30_000, { family: "IPV6", localAddress: "::1" }),
      ],
    ],
    ["wildcard", [nonInet(3), tcp4(10, 27_656, { localAddress: "0.0.0.0" }), tcp4(11, 27_657)]],
    [
      "non-loopback",
      [nonInet(3), tcp4(10, 27_656, { localAddress: "192.0.2.7" }), tcp4(11, 27_657)],
    ],
    [
      "non-listening TCP",
      [nonInet(3), tcp4(10, 27_656, { state: "NON_LISTEN" }), tcp4(11, 27_657)],
    ],
  ])("rejects a sealed receipt containing %s", (_label, sockets) => {
    const expected = expectedProcess();
    expectSyncCode(
      () =>
        verifyDarwinListenerInventory({
          receiptBytes: receiptBytes(seal(expected, sockets)),
          expectedProcess: expected,
          expectedObservationInvocationSha256: OBSERVATION_INVOCATION,
          observedFinalizedHeight: 42,
        }),
      "AEN_D1A_LISTENER_COLLECTOR_CONFINEMENT_FAILED",
    );
  });

  it("rejects duplicate or nonascending descriptor identities", () => {
    const expected = expectedProcess();
    const sockets = [nonInet(3), tcp4(10, 27_656), tcp4(10, 27_657)];
    expectSyncCode(
      () =>
        verifyDarwinListenerInventory({
          receiptBytes: receiptBytes(seal(expected, sockets)),
          expectedProcess: expected,
          expectedObservationInvocationSha256: OBSERVATION_INVOCATION,
          observedFinalizedHeight: 42,
        }),
      "AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID",
    );
  });

  it("rejects digest and exact process-identity mutations independently", () => {
    const expected = expectedProcess();
    const valid = seal(expected);
    expectSyncCode(
      () =>
        verifyDarwinListenerInventory({
          receiptBytes: receiptBytes({ ...valid, inventorySha256: "f".repeat(64) }),
          expectedProcess: expected,
          expectedObservationInvocationSha256: OBSERVATION_INVOCATION,
          observedFinalizedHeight: 42,
        }),
      "AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID",
    );

    const different = darwinListenerInventoryInternal.expectedProcessForTestOnly({
      pid: expected.pid + 1,
      startedUnixMicroseconds: STARTED_MICROS,
    });
    expectSyncCode(
      () =>
        verifyDarwinListenerInventory({
          receiptBytes: receiptBytes(seal(different)),
          expectedProcess: expected,
          expectedObservationInvocationSha256: OBSERVATION_INVOCATION,
          observedFinalizedHeight: 42,
        }),
      "AEN_D1A_LISTENER_COLLECTOR_PROCESS_IDENTITY_MISMATCH",
    );
  });

  it("rejects identical native bytes relabeled as a different collection invocation", () => {
    const expected = expectedProcess();
    const retainedBytes = receiptBytes(seal(expected));
    expectSyncCode(
      () =>
        verifyDarwinListenerInventory({
          receiptBytes: retainedBytes,
          expectedProcess: expected,
          expectedObservationInvocationSha256: "c".repeat(64),
          observedFinalizedHeight: 43,
        }),
      "AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID",
    );
  });

  it.each([
    ["malformed", Buffer.from("{")],
    ["trailing JSON", Buffer.from(`${JSON.stringify({})}{}`)],
    ["trailing whitespace", Buffer.from(`${JSON.stringify({})} `)],
    ["oversized", Buffer.alloc(16 * 1024 + 1, 0x61)],
  ])("rejects %s native output", (_label, bytes) => {
    const expected = expectedProcess();
    expectSyncCode(
      () =>
        verifyDarwinListenerInventory({
          receiptBytes: bytes,
          expectedProcess: expected,
          expectedObservationInvocationSha256: OBSERVATION_INVOCATION,
          observedFinalizedHeight: 42,
        }),
      "AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID",
    );
  });

  it("rejects a caller-forged expected identity and invalid observed height", () => {
    const expected = expectedProcess();
    expectSyncCode(
      () =>
        verifyDarwinListenerInventory({
          receiptBytes: receiptBytes(seal(expected)),
          expectedProcess: { ...expected, identitySha256: "a".repeat(64) },
          expectedObservationInvocationSha256: OBSERVATION_INVOCATION,
          observedFinalizedHeight: 42,
        }),
      "AEN_D1A_LISTENER_COLLECTOR_PROCESS_IDENTITY_MISMATCH",
    );
    expectSyncCode(
      () =>
        verifyDarwinListenerInventory({
          receiptBytes: receiptBytes(seal(expected)),
          expectedProcess: expected,
          expectedObservationInvocationSha256: OBSERVATION_INVOCATION,
          observedFinalizedHeight: 0,
        }),
      "AEN_D1A_LISTENER_COLLECTOR_INPUT_INVALID",
    );
  });
});

describe("retained fixed-helper transport", () => {
  it("collects one bounded canonical line per fresh collector-minted invocation", async () => {
    const expected = expectedProcess();
    const session = await prepareHelper(invocationEchoHelper(seal(expected)));
    const first = await collectDarwinListenerInventory({
      session,
      expectedProcess: expected,
      observedFinalizedHeight: 77,
    });
    const second = await collectDarwinListenerInventory({
      session,
      expectedProcess: expected,
      observedFinalizedHeight: 78,
    });
    expect(first).toMatchObject({
      receipt: {
        observedAtFinalizedHeight: 77,
        observationInvocationSha256: expect.stringMatching(/^[a-f0-9]{64}$/u),
      },
    });
    expect(second).toMatchObject({ receipt: { observedAtFinalizedHeight: 78 } });
    expect(second.receipt.observationInvocationSha256).not.toBe(
      first.receipt.observationInvocationSha256,
    );
    expect(second.nativeReceipt.inventorySha256).not.toBe(first.nativeReceipt.inventorySha256);
  });

  it.each([
    ["malformed", outputHelper("{\n")],
    ["multiple lines", outputHelper("{}\n{}\n")],
    ["oversized stdout", outputHelper(`${"a".repeat(17 * 1024)}\n`)],
    ["stderr", nodeHelper('process.stderr.write("no");process.exit(0);')],
    ["nonzero exit", nodeHelper("process.exit(7);")],
    ["signal", nodeHelper('process.kill(process.pid,"SIGTERM");')],
  ])("fails closed on helper %s", async (_label, helper) => {
    const session = await prepareHelper(helper);
    await expect(
      collectDarwinListenerInventory({
        session,
        expectedProcess: expectedProcess(),
        observedFinalizedHeight: 77,
      }),
    ).rejects.toSatisfy(expectCode("AEN_D1A_LISTENER_COLLECTOR_TRANSPORT_FAILED"));
  });

  it("rejects single-line trailing JSON at the canonical native parser", async () => {
    const session = await prepareHelper(outputHelper(`${JSON.stringify({})}{}\n`));
    await expect(
      collectDarwinListenerInventory({
        session,
        expectedProcess: expectedProcess(),
        observedFinalizedHeight: 77,
      }),
    ).rejects.toSatisfy(expectCode("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID"));
  });

  it("kills a timed-out helper and proves its death before returning", async () => {
    const session = await prepareHelper(
      nodeHelper(
        'process.stdin.resume();process.stdin.once("end",()=>setInterval(()=>undefined,1000));',
      ),
      25,
    );
    await expect(
      collectDarwinListenerInventory({
        session,
        expectedProcess: expectedProcess(),
        observedFinalizedHeight: 77,
      }),
    ).rejects.toSatisfy(expectCode("AEN_D1A_LISTENER_COLLECTOR_TRANSPORT_FAILED"));
  });

  it("detects pathname substitution while retaining the original descriptor", async () => {
    const expected = expectedProcess();
    const session = await prepareHelper(outputHelper(`${JSON.stringify(seal(expected))}\n`));
    await darwinListenerInventoryInternal.substituteFixtureExecutableForTestOnly(
      session,
      outputHelper(`${JSON.stringify(seal(expected))}\n`),
    );
    await expect(
      collectDarwinListenerInventory({
        session,
        expectedProcess: expected,
        observedFinalizedHeight: 77,
      }),
    ).rejects.toSatisfy(expectCode("AEN_D1A_LISTENER_COLLECTOR_EXECUTABLE_CHANGED"));
  });

  it("rejects unbranded sessions and remains nonauthorizing on every error", async () => {
    const fake = Object.freeze({
      kind: "agng.aen.d1a.retained-listener-probe-session.v1" as const,
      status: "EXACT_REVIEWED_HELPER_RETAINED_NONAUTHORIZING" as const,
      activationAuthority: "NONE" as const,
      close: async () => undefined,
      [Symbol.asyncDispose]: async () => undefined,
    });
    await expect(
      collectDarwinListenerInventory({
        session: fake,
        expectedProcess: expectedProcess(),
        observedFinalizedHeight: 77,
      }),
    ).rejects.toMatchObject({ activationAuthority: "NONE", runtimeAcceptance: "NOT_CLAIMED" });
  });

  it("does not derive executable authority from coincident bytes", async () => {
    const first = outputHelper("{}\n");
    const second = outputHelper("{}\n");
    expect(createHash("sha256").update(first).digest("hex")).toBe(
      createHash("sha256").update(second).digest("hex"),
    );
    const session = await prepareHelper(first);
    await darwinListenerInventoryInternal.substituteFixtureExecutableForTestOnly(session, second);
    await expect(
      collectDarwinListenerInventory({
        session,
        expectedProcess: expectedProcess(),
        observedFinalizedHeight: 77,
      }),
    ).rejects.toSatisfy(expectCode("AEN_D1A_LISTENER_COLLECTOR_EXECUTABLE_CHANGED"));
  });
});
