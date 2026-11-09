import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  assertMaterializationActivationBindingForTestOnly,
  assertProvisionReceiptBindingsForTestOnly,
  exerciseDarwinProcessProbeCompositionForTestOnly,
  InheritedSupervisorError,
  runProcessProbeTransportForTestOnly,
  resolveInheritedRuntimeBindingForTestOnly,
  superviseInheritedD1ANode,
  superviseInheritedD1AFixtureForTestOnly,
  superviseInheritedD1ANativeFixtureForTestOnly,
  type InheritedSupervisorProtocolEvent,
  type InheritedSupervisorTestDependencies,
  type SuperviseInheritedD1AFixtureForTestOnlyInput,
} from "../src/inherited-supervisor.js";
import {
  deriveProvisionedRuntimeInstanceId,
  verifyProvisionReceiptV2,
} from "../src/provision-receipt.js";
import type {
  ActivationJournalInspection,
  PreparedActivationClaimHandle,
} from "../src/activation-journal.js";
import {
  acquireSignerLease,
  currentProcessIdentity,
  initializeSignerRegistry,
  inspectSignerLeaseHeld,
  releaseSignerLease,
  type SignerLeaseHandle,
} from "../src/signer-lease.js";
import type { ConsensusPublicKeyFingerprint } from "../src/schemas.js";
import { createRuntimeFixture } from "./helpers.js";

const fixtureSourcePath = fileURLToPath(
  new URL("./fixtures/inherited-supervisor-child.mjs", import.meta.url),
);
const roots: string[] = [];
const observedPids = new Set<number>();
const FIXTURE_GENESIS_SHA256 = "a".repeat(64);
const FIXTURE_GENESIS_APP_HASH_SHA256 = "f".repeat(64);
const FIXTURE_CONSENSUS_FINGERPRINT_SHA256 = "b".repeat(64);
const FIXTURE_NODE_ID = "2".repeat(40);

interface SyntheticProvisionIdentity {
  readonly genesisSha256: string;
  readonly consensusPublicKeyFingerprintSha256: string;
  readonly nodeId: string;
}

function syntheticProvisionReceiptBytes(
  override: Partial<SyntheticProvisionIdentity> = {},
): Buffer {
  const identity = {
    genesisSha256: override.genesisSha256 ?? FIXTURE_GENESIS_SHA256,
    consensusPublicKeyFingerprintSha256:
      override.consensusPublicKeyFingerprintSha256 ?? FIXTURE_CONSENSUS_FINGERPRINT_SHA256,
    nodeId: override.nodeId ?? FIXTURE_NODE_ID,
  };
  return Buffer.from(
    JSON.stringify({
      schemaVersion: "agng-aen-d1a-provision-receipt-v2",
      kind: "agng.aen.d1a.provision-receipt.v2",
      status: "PROVISIONED_FRESH_ROOT_NON_ACTIVATING",
      chainId: "agng-aen-devnet-1",
      initialHeight: 1,
      runtimeInstanceId: deriveProvisionedRuntimeInstanceId(identity),
      genesisSha256: identity.genesisSha256,
      consensusPublicKeyFingerprintSha256: identity.consensusPublicKeyFingerprintSha256,
      validatorAddressHex: "3".repeat(40),
      nodeId: identity.nodeId,
      activationAuthority: "NONE",
      transactionAuthority: "DISABLED",
      privateMaterialEmittedInPublicReceipt: false,
    }),
    "utf8",
  );
}

afterEach(async () => {
  for (const pid of observedPids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // The supervisor already terminated the exact fixture child.
    }
  }
  observedPids.clear();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function offlineGoEnvironment(cacheRoot: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GOCACHE: process.env.GOCACHE ?? path.join(cacheRoot, "go-cache"),
    GOPROXY: "off",
    GOSUMDB: "off",
    GOTOOLCHAIN: "local",
  };
}

async function buildNativeInteropExecutables(fixture: {
  readonly root: string;
  readonly socketRoot: string;
}) {
  const nodeModuleRoot = fileURLToPath(new URL("../../../aen/node/", import.meta.url));
  const repositoryRoot = await realpath(fileURLToPath(new URL("../../../", import.meta.url)));
  const aendPath = path.join(fixture.root, "aend");
  const provisionerPath = path.join(fixture.root, "aen-provision");
  const goEnvironment = offlineGoEnvironment(fixture.root);
  for (const [target, packagePath] of [
    [aendPath, "./cmd/aend"],
    [provisionerPath, "./cmd/aen-provision"],
  ] as const) {
    const build = spawnSync("/opt/homebrew/bin/go", ["build", "-o", target, packagePath], {
      cwd: nodeModuleRoot,
      encoding: "utf8",
      env: goEnvironment,
    });
    expect(build.status, build.stderr).toBe(0);
    await chmod(target, 0o700);
  }
  return Object.freeze({ aendPath, provisionerPath, repositoryRoot });
}

async function prepareNativeInteropSession(
  fixture: { readonly root: string; readonly socketRoot: string },
  native: Awaited<ReturnType<typeof buildNativeInteropExecutables>>,
  controller: AbortController,
  session: string,
) {
  const runtimeParent = path.join(fixture.root, `runtime-parent-${session}`);
  const runtimeRoot = path.join(runtimeParent, "runtime-one");
  await mkdir(runtimeParent, { mode: 0o700 });
  await chmod(runtimeParent, 0o700);
  const provision = spawnSync(native.provisionerPath, [], {
    cwd: "/",
    env: {},
    input: Buffer.from(
      JSON.stringify({
        schemaVersion: "agng-aen-d1a-provision-request-v2",
        operationId: `native-interop-provision-${session}`,
        runtimeRoot,
        repositoryRoot: native.repositoryRoot,
        synchronizedRoots: [],
      }),
      "utf8",
    ),
    maxBuffer: 8 * 1_024,
  });
  expect(provision.error).toBeUndefined();
  expect(provision.status, provision.stderr.toString("utf8")).toBe(0);
  const provisionOutput = Buffer.from(provision.stdout);
  expect(provisionOutput.byteLength).toBeGreaterThan(1);
  expect(provisionOutput[provisionOutput.byteLength - 1]).toBe(0x0a);
  expect(provisionOutput.subarray(0, -1).includes(0x0a)).toBe(false);
  const provisionReceiptBytes = Buffer.from(provisionOutput.subarray(0, -1));
  const provisionReceipt = verifyProvisionReceiptV2(provisionReceiptBytes);

  const base = frozenInput(native.aendPath, fixture.socketRoot, controller.signal);
  const signerAuthorityRoot = path.join(fixture.root, `signer-authority-${session}`);
  const activation = Object.freeze({
    ...base.activation,
    policy: Object.freeze({
      ...base.activation.policy,
      lifecycleRoot: path.join(fixture.root, `lifecycle-${session}`),
      nodeRuntimeRoot: runtimeRoot,
      signerAuthorityRoot,
      repositoryRoot: native.repositoryRoot,
      synchronizedRoots: Object.freeze([]),
      runtimeInstanceId: provisionReceipt.runtimeInstanceId,
      chainId: provisionReceipt.chainId,
      genesisSha256: provisionReceipt.genesisSha256,
      binarySha256: sha256(await readFile(native.aendPath)),
    }),
  }) as unknown as PreparedActivationClaimHandle;
  const signerLease = Object.freeze({
    registryPolicy: Object.freeze({
      ...base.signerLease.registryPolicy,
      runtimeRoot,
      repositoryRoot: native.repositoryRoot,
      synchronizedRoots: Object.freeze([]),
      authorityRoot: signerAuthorityRoot,
      runtimeInstanceId: provisionReceipt.runtimeInstanceId,
      chainId: provisionReceipt.chainId,
      genesisSha256: provisionReceipt.genesisSha256,
    }),
    lease: Object.freeze({
      ...base.signerLease.lease,
      runtimeInstanceId: provisionReceipt.runtimeInstanceId,
      chainId: provisionReceipt.chainId,
      genesisSha256: provisionReceipt.genesisSha256,
      fingerprint: provisionReceipt.consensusPublicKeyFingerprintSha256,
      owner: activation.owner,
    }),
  }) as unknown as SignerLeaseHandle;
  const runtimeBinding = await resolveInheritedRuntimeBindingForTestOnly(activation);
  const input = Object.freeze({
    ...base,
    provisionReceiptBytes,
    activation,
    signerLease,
    runtimeBinding,
  });
  return Object.freeze({ input, runtimeBinding });
}

function probeFixedLoopbackRpc(): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: "127.0.0.1", port: 27_657 });
    let settled = false;
    const settle = (reachable: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(reachable);
    };
    socket.setTimeout(100, () => settle(false));
    socket.once("connect", () => settle(true));
    socket.once("error", () => settle(false));
  });
}

async function observeFixedLoopbackRpc(): Promise<boolean> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await probeFixedLoopbackRpc()) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return false;
}

async function renderedFixtureSource(mode: string): Promise<string> {
  const template = await readFile(fixtureSourcePath, "utf8");
  expect(process.execPath).not.toMatch(/\s/u);
  return template
    .replace("__NODE_EXECUTABLE__", process.execPath)
    .replace("__FIXTURE_MODE__", mode);
}

async function fixtureExecutable(mode: string): Promise<{
  readonly root: string;
  readonly socketRoot: string;
  readonly executablePath: string;
}> {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), "agng-sup-"));
  roots.push(root);
  await chmod(root, 0o700);
  const socketRoot = path.join(root, "s");
  await import("node:fs/promises").then(({ mkdir }) => mkdir(socketRoot, { mode: 0o700 }));
  await chmod(socketRoot, 0o700);
  const executablePath = path.join(root, `supervisor-${mode}`);
  await writeFile(executablePath, await renderedFixtureSource(mode), { mode: 0o700 });
  await chmod(executablePath, 0o700);
  return { root, socketRoot, executablePath };
}

function frozenInput(
  executablePath: string,
  socketRoot: string,
  signal: AbortSignal,
): SuperviseInheritedD1AFixtureForTestOnlyInput {
  const provisionReceiptBytes = syntheticProvisionReceiptBytes();
  const runtimeInstanceId = deriveProvisionedRuntimeInstanceId({
    genesisSha256: FIXTURE_GENESIS_SHA256,
    consensusPublicKeyFingerprintSha256: FIXTURE_CONSENSUS_FINGERPRINT_SHA256,
    nodeId: FIXTURE_NODE_ID,
  });
  const challenge = Buffer.alloc(32, 0x11).toString("base64url");
  const nonce = Buffer.alloc(32, 0x22).toString("base64url");
  const owner = Object.freeze({
    hostId: "owner-fixture-host",
    pid: process.pid,
    processStartId: "process-fixture-start",
  });
  const activation = Object.freeze({
    state: "CHALLENGE_ISSUED" as const,
    policy: Object.freeze({
      lifecycleRoot: "/private/tmp/aen-fixture-lifecycle",
      nodeRuntimeRoot: "/private/tmp/aen-fixture-runtime",
      signerAuthorityRoot: "/private/tmp/aen-fixture-authority",
      repositoryRoot: "/private/tmp/aen-fixture-repository",
      synchronizedRoots: Object.freeze([]),
      runtimeInstanceId,
      chainId: "agng-aen-devnet-1",
      genesisSha256: FIXTURE_GENESIS_SHA256,
      candidateIdentitySha256: "b".repeat(64),
      sourceCommit: "c".repeat(40),
      sourceTree: "d".repeat(40),
      binarySha256: "e".repeat(64),
    }),
    claimId: "claim-fixture-0001",
    operationId: "start-fixture-operation",
    action: "START" as const,
    owner,
    challenge,
    nonce,
    challengeSha256: sha256(challenge),
    nonceSha256: sha256(nonce),
  }) as unknown as PreparedActivationClaimHandle;
  const signerLease = Object.freeze({
    registryPolicy: Object.freeze({
      runtimeRoot: activation.policy.nodeRuntimeRoot,
      repositoryRoot: activation.policy.repositoryRoot,
      synchronizedRoots: [],
      authorityRoot: activation.policy.signerAuthorityRoot,
      runtimeInstanceId: activation.policy.runtimeInstanceId,
      chainId: activation.policy.chainId,
      genesisSha256: activation.policy.genesisSha256,
      fencingAuthorityPublicKeySha256: "e".repeat(64),
      minimumSignerStaleMs: 1_000,
    }),
    lease: Object.freeze({
      version: 2 as const,
      registryId: "registry-fixture-0001",
      runtimeInstanceId: activation.policy.runtimeInstanceId,
      chainId: activation.policy.chainId,
      genesisSha256: activation.policy.genesisSha256,
      fingerprint: FIXTURE_CONSENSUS_FINGERPRINT_SHA256,
      leaseId: "signer-lease-fixture-0001",
      acquisitionOperationId: "fixture-lease-acquisition",
      owner,
      acquiredAt: "2026-07-21T00:00:00.000Z",
    }),
  }) as unknown as SignerLeaseHandle;
  return Object.freeze({
    fixtureExecutablePath: executablePath,
    provisionReceiptBytes,
    activation,
    signerLease,
    runtimeBinding: Object.freeze({
      runtimeRoot: activation.policy.nodeRuntimeRoot,
      genesisAppHashSha256: FIXTURE_GENESIS_APP_HASH_SHA256,
      nodeKeySha256: "c".repeat(64),
      validatorKeySha256: "d".repeat(64),
      signingStateSha256: "e".repeat(64),
    }),
    socketRoot,
    signal,
  });
}

function inspection(
  input: SuperviseInheritedD1AFixtureForTestOnlyInput,
): ActivationJournalInspection {
  const activation = input.activation;
  return Object.freeze({
    records: Object.freeze([]),
    activeClaim: Object.freeze({
      version: 1 as const,
      kind: "agng.aen.activation-claim.v1" as const,
      claimId: activation.claimId,
      operationId: activation.operationId,
      runtimeInstanceId: activation.policy.runtimeInstanceId,
      chainId: activation.policy.chainId,
      genesisSha256: activation.policy.genesisSha256,
      candidateIdentitySha256: activation.policy.candidateIdentitySha256,
      sourceCommit: activation.policy.sourceCommit,
      sourceTree: activation.policy.sourceTree,
      binarySha256: activation.policy.binarySha256,
      action: activation.action,
      phase: "CHALLENGE_ISSUED" as const,
      owner: activation.owner,
      challengeSha256: activation.challengeSha256,
      nonceSha256: activation.nonceSha256,
      completionReceiptSha256: null,
      createdAt: "2026-07-21T00:00:00.000Z",
      updatedAt: "2026-07-21T00:00:01.000Z",
    }),
    activeClaimSha256: "f".repeat(64),
    activationAuthority: "NONE" as const,
  });
}

function defaultDependencies(
  input: SuperviseInheritedD1AFixtureForTestOnlyInput,
  overrides: Partial<InheritedSupervisorTestDependencies> = {},
): InheritedSupervisorTestDependencies {
  return {
    protocolTimeoutMs: 1_000,
    terminationTimeoutMs: 300,
    inspectPreparedActivation: async () => inspection(input),
    assertSignerLeaseHeld: async () => undefined,
    consumeActivation: async (handle) =>
      Object.freeze({ ...handle, state: "NONCE_CONSUMED" as const }),
    verifyConsumedActivation: async (handle) => handle,
    holdSignerAuthority: async <T>(
      _handle: SignerLeaseHandle,
      operation: (signal: AbortSignal) => T | Promise<T>,
    ) => operation(new AbortController().signal),
    onChildSpawned: (pid) => observedPids.add(pid),
    ...overrides,
  };
}

async function expectDead(pid: number): Promise<void> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { readonly code?: unknown }).code === "ESRCH"
      ) {
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`fixture child ${pid} remained alive`);
}

describe("D1A inherited-FD supervisor", () => {
  it("binds activation to the candidate chain and exact resolved genesis before launch", async () => {
    const fixture = await fixtureExecutable("normal");
    const input = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    const activation = input.activation;
    const materialization = {
      candidateIdentitySha256: activation.policy.candidateIdentitySha256,
      candidate: {
        releaseIdentity: {
          sourceCommit: activation.policy.sourceCommit,
          sourceTree: activation.policy.sourceTree,
        },
        node: { binarySha256: activation.policy.binarySha256 },
        genesis: {
          cosmosChainId: activation.policy.chainId,
          resolvedInstance: { sha256: activation.policy.genesisSha256 },
        },
      },
    } as unknown as Parameters<typeof assertMaterializationActivationBindingForTestOnly>[0];

    expect(() =>
      assertMaterializationActivationBindingForTestOnly(materialization, activation),
    ).not.toThrow();
    expect(() =>
      assertProvisionReceiptBindingsForTestOnly(
        input.provisionReceiptBytes,
        materialization,
        activation,
        input.signerLease,
      ),
    ).not.toThrow();
    for (const policy of [
      { ...activation.policy, chainId: "agng-aen-devnet-other" },
      { ...activation.policy, genesisSha256: "0".repeat(64) },
    ]) {
      const substituted = {
        ...activation,
        policy,
      } as PreparedActivationClaimHandle;
      expect(() =>
        assertMaterializationActivationBindingForTestOnly(materialization, substituted),
      ).toThrow(/AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID/u);
    }
  });

  it.each([
    ["omitted", undefined],
    ["malformed", Buffer.from("{}", "utf8")],
    [
      "substituted",
      syntheticProvisionReceiptBytes({
        consensusPublicKeyFingerprintSha256: "4".repeat(64),
      }),
    ],
  ])(
    "rejects %s provision receipt bytes with zero nonce consumption and zero spawn",
    async (_label, provisionReceiptBytes) => {
      const fixture = await fixtureExecutable("normal");
      const prepared = frozenInput(
        fixture.executablePath,
        fixture.socketRoot,
        new AbortController().signal,
      );
      const hostile = {
        ...prepared,
        provisionReceiptBytes,
      } as unknown as SuperviseInheritedD1AFixtureForTestOnlyInput;
      let nonceConsumptions = 0;
      let spawns = 0;

      await expect(
        superviseInheritedD1AFixtureForTestOnly(
          hostile,
          defaultDependencies(hostile, {
            consumeActivation: async (handle) => {
              nonceConsumptions += 1;
              return Object.freeze({ ...handle, state: "NONCE_CONSUMED" as const });
            },
            onChildSpawned: () => {
              spawns += 1;
            },
          }),
        ),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof InheritedSupervisorError &&
          (error.code === "AEN_INHERITED_SUPERVISOR_INPUT_INVALID" ||
            error.code === "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID"),
      );
      expect(nonceConsumptions).toBe(0);
      expect(spawns).toBe(0);
      expect(prepared.activation.state).toBe("CHALLENGE_ISSUED");
      expect(await readdir(fixture.socketRoot)).toEqual([]);
    },
  );

  it("rejects a structurally plausible but unbranded A2 materialization before spawn", async () => {
    const fixture = await fixtureExecutable("normal");
    const fixtureInput = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    const spawned = false;
    const forgedMaterialization = Object.freeze({
      kind: "agng.aen.a2.point-of-use-materialization.v1",
      status: "EXACT_PRELAUNCH_BYTES_SEMANTICALLY_VERIFIED_NONAUTHORIZING",
      activationAuthority: "NONE",
      runtimeAuthority: "NONE",
      executable: false,
      candidate: {
        operatorBoundary: {
          inheritedProtocol: "FD3_FD4_FD6_CAPSULE_GATE_LIFETIME_AND_STOPPED_ACK_V2",
          pathOrArgumentActivationAuthority: false,
        },
      },
      assertStable: async () => undefined,
    });
    await expect(
      superviseInheritedD1ANode({
        materialization: forgedMaterialization,
        evidenceRootPolicy: {
          runtimeRoot: fixture.root,
          repositoryRoot: "/private/tmp/agng-forged-repository",
          synchronizedRoots: [],
        },
        provisionReceiptBytes: fixtureInput.provisionReceiptBytes,
        activation: fixtureInput.activation,
        signerLease: fixtureInput.signerLease,
        socketRoot: fixtureInput.socketRoot,
        signal: fixtureInput.signal,
      } as unknown as Parameters<typeof superviseInheritedD1ANode>[0]),
    ).rejects.toMatchObject({ code: "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID" });
    expect(spawned).toBe(false);
  });

  it("rejects a cloned signer handle before nonce consumption or child spawn", async () => {
    const executableFixture = await fixtureExecutable("normal");
    const runtimeFixture = await createRuntimeFixture();
    let genuineHandle: SignerLeaseHandle | undefined;
    try {
      const baseInput = frozenInput(
        executableFixture.executablePath,
        executableFixture.socketRoot,
        new AbortController().signal,
      );
      const signerPolicy = {
        ...runtimeFixture.policy,
        authorityRoot: runtimeFixture.authorityRoot,
        runtimeInstanceId: baseInput.activation.policy.runtimeInstanceId,
        chainId: baseInput.activation.policy.chainId,
        genesisSha256: baseInput.activation.policy.genesisSha256,
        fencingAuthorityPublicKeySha256: "e".repeat(64),
        minimumSignerStaleMs: 1_000,
      };
      await initializeSignerRegistry(signerPolicy);
      genuineHandle = await acquireSignerLease({
        registryPolicy: signerPolicy,
        fingerprint: FIXTURE_CONSENSUS_FINGERPRINT_SHA256 as ConsensusPublicKeyFingerprint,
        owner: currentProcessIdentity(),
      });
      const activation = Object.freeze({
        ...baseInput.activation,
        policy: Object.freeze({
          ...baseInput.activation.policy,
          nodeRuntimeRoot: genuineHandle.registryPolicy.runtimeRoot,
          signerAuthorityRoot: genuineHandle.registryPolicy.authorityRoot,
          repositoryRoot: genuineHandle.registryPolicy.repositoryRoot,
          synchronizedRoots: Object.freeze([...genuineHandle.registryPolicy.synchronizedRoots]),
        }),
        owner: genuineHandle.lease.owner,
      }) as unknown as PreparedActivationClaimHandle;
      const clonedSignerHandle = Object.freeze({
        registryPolicy: Object.freeze({
          ...genuineHandle.registryPolicy,
          synchronizedRoots: Object.freeze([...genuineHandle.registryPolicy.synchronizedRoots]),
        }),
        lease: Object.freeze({
          ...genuineHandle.lease,
          owner: Object.freeze({ ...genuineHandle.lease.owner }),
        }),
      }) as unknown as SignerLeaseHandle;
      const hostileInput = Object.freeze({
        ...baseInput,
        activation,
        signerLease: clonedSignerHandle,
        runtimeBinding: Object.freeze({
          ...baseInput.runtimeBinding,
          runtimeRoot: genuineHandle.registryPolicy.runtimeRoot,
        }),
      });
      let nonceConsumptions = 0;
      let spawns = 0;

      await expect(
        superviseInheritedD1AFixtureForTestOnly(
          hostileInput,
          defaultDependencies(hostileInput, {
            assertSignerLeaseHeld: inspectSignerLeaseHeld,
            consumeActivation: async (handle) => {
              nonceConsumptions += 1;
              return Object.freeze({ ...handle, state: "NONCE_CONSUMED" as const });
            },
            onChildSpawned: () => {
              spawns += 1;
            },
          }),
        ),
      ).rejects.toMatchObject({ code: "AEN_SIGNER_HANDLE_UNREGISTERED" });
      expect(nonceConsumptions).toBe(0);
      expect(spawns).toBe(0);
      expect(await readdir(executableFixture.socketRoot)).toEqual([]);
      await expect(inspectSignerLeaseHeld(genuineHandle)).resolves.toBeUndefined();
    } finally {
      if (genuineHandle !== undefined) {
        await releaseSignerLease({ handle: genuineHandle });
      }
      await runtimeFixture.cleanup();
    }
  });

  it("holds one signer callback continuously from GRANTED through matching END and COMPLETED", async () => {
    const fixture = await fixtureExecutable("normal");
    const controller = new AbortController();
    const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
    const events: InheritedSupervisorProtocolEvent[] = [];
    let authorityHeld = false;
    let callbacks = 0;
    let childPid = 0;
    const dependencies = defaultDependencies(input, {
      holdSignerAuthority: async <T>(
        _handle: SignerLeaseHandle,
        operation: (signal: AbortSignal) => T | Promise<T>,
      ) => {
        expect(authorityHeld).toBe(false);
        authorityHeld = true;
        try {
          const result = await operation(new AbortController().signal);
          callbacks += 1;
          if (callbacks === 2) setTimeout(() => controller.abort(), 10);
          return result;
        } finally {
          authorityHeld = false;
        }
      },
      onProtocolEvent: (event) => {
        events.push(event);
        if (["GRANTED_SENT", "END_RECEIVED", "COMPLETED_SENT"].includes(event)) {
          expect(authorityHeld).toBe(true);
        }
      },
      onChildSpawned: (pid) => {
        childPid = pid;
        observedPids.add(pid);
      },
    });

    const completed = await superviseInheritedD1AFixtureForTestOnly(input, dependencies);
    const receipt = completed.receipt;
    expect(receipt).toMatchObject({
      schemaVersion: 2,
      kind: "agng.aen.d1a.inherited-supervisor-closed-receipt.v2",
      status: "CLOSED_PRIVATE_FD_SESSION_AFTER_REQUESTED_STOP_NONAUTHORIZING",
      completedSigningOperations: 2,
      childPidEvidenceOnly: childPid,
      termination: "EXACT_CHILD_HANDLE_TERMINATED",
      childExit: {
        closeEventObserved: true,
        stopRequestedBeforeExitObservation: true,
        code: 0,
        signal: null,
        spawnErrorObserved: false,
        sigtermIssued: false,
        sigkillIssued: false,
      },
      processIdentityAuthority:
        "EXACT_DARWIN_PROCESS_EXECUTABLE_AT_PRE_AND_POST_NONCE_GATES_NONAUTHORIZING",
      stoppedCheckpoint: {
        schemaVersion: "agng-aen-d1a-stopped-checkpoint-v1",
        kind: "agng.aen.d1a.stopped-checkpoint.v1",
        status: "STOPPED_DURABLE_CHECKPOINT_NONAUTHORIZING",
        processPid: childPid,
        activationNonceSha256: input.activation.nonceSha256,
        chainId: "agng-aen-devnet-1",
        genesisSha256: FIXTURE_GENESIS_SHA256,
        genesisAppHashSha256: FIXTURE_GENESIS_APP_HASH_SHA256,
        consensusPublicKeyFingerprintSha256: FIXTURE_CONSENSUS_FINGERPRINT_SHA256,
        checkpoint: {
          height: 8,
          blockHashSha256: "6".repeat(64),
          appHashSha256: "7".repeat(64),
        },
        signingHrs: { height: 9, round: 0, step: 1 },
        transactionAuthority: "DISABLED",
        stoppedEvidenceAuthority: "NONE",
        activationAuthority: "NONE",
        observedAfterStopRequest: true,
        observedBeforeChildClose: true,
      },
      signingGateStop: {
        kind: "STOP_DRAINED",
        phase: "IDLE",
        activeSequence: null,
      },
      activationAuthority: "NONE",
    });
    expect(receipt.processExecutableReceiptSha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(receipt.processIdentitySha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(receipt.stoppedCheckpoint.processIdentitySha256).toBe(receipt.processIdentitySha256);
    expect(receipt.stoppedCheckpoint.capsuleSha256).toBe(receipt.capsuleSha256);
    expect(receipt.stoppedCheckpoint.runtimeInstanceId).toBe(
      input.signerLease.lease.runtimeInstanceId,
    );
    expect(receipt.stoppedCheckpoint.canonicalMessageSha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(receipt.stoppedCheckpoint.canonicalMessageBytes).toBeGreaterThan(0);
    expect(receipt.stoppedCheckpoint.canonicalMessageBytes).toBeLessThan(4 * 1024);
    const {
      canonicalMessageSha256,
      canonicalMessageBytes,
      observedAfterStopRequest: _observedAfterStopRequest,
      observedBeforeChildClose: _observedBeforeChildClose,
      ...exactChildMessage
    } = receipt.stoppedCheckpoint;
    const exactChildBytes = JSON.stringify(exactChildMessage);
    expect(_observedAfterStopRequest).toBe(true);
    expect(_observedBeforeChildClose).toBe(true);
    expect(canonicalMessageSha256).toBe(sha256(exactChildBytes));
    expect(canonicalMessageBytes).toBe(Buffer.byteLength(exactChildBytes, "utf8"));
    expect(receipt).not.toHaveProperty("live");
    expect(receipt).not.toHaveProperty("runtimeRoot");
    expect(receipt.activationNonceSha256).toBe(input.activation.nonceSha256);
    expect(completed.consumedActivation.state).toBe("NONCE_CONSUMED");
    expect(completed.activationAuthority).toBe("NONE");
    expect(events).toEqual([
      "CAPSULE_SENT",
      "BEGIN_RECEIVED",
      "GRANTED_SENT",
      "END_RECEIVED",
      "COMPLETED_SENT",
      "BEGIN_RECEIVED",
      "GRANTED_SENT",
      "END_RECEIVED",
      "COMPLETED_SENT",
    ]);
    expect(authorityHeld).toBe(false);
    await expectDead(childPid);
    expect(await readdir(fixture.socketRoot)).toEqual([]);
  });

  it("allows a delayed clean requested stop through the full graceful window", async () => {
    const fixture = await fixtureExecutable("requested-stop-delayed-clean");
    const controller = new AbortController();
    const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
    const issuedSignals: Array<"SIGTERM" | "SIGKILL"> = [];
    let callbacks = 0;
    let childPid = 0;

    const completed = await superviseInheritedD1AFixtureForTestOnly(
      input,
      defaultDependencies(input, {
        terminationTimeoutMs: 300,
        holdSignerAuthority: async <T>(
          _handle: SignerLeaseHandle,
          operation: (signal: AbortSignal) => T | Promise<T>,
        ) => {
          const result = await operation(new AbortController().signal);
          callbacks += 1;
          if (callbacks === 2) setTimeout(() => controller.abort(), 10);
          return result;
        },
        onChildSpawned: (pid) => {
          childPid = pid;
          observedPids.add(pid);
        },
        signalChildForTestOnly: (pid, signal) => {
          issuedSignals.push(signal);
          return process.kill(pid, signal);
        },
      }),
    );

    expect(callbacks).toBe(2);
    expect(issuedSignals).toEqual([]);
    expect(completed.receipt.childExit).toEqual({
      closeEventObserved: true,
      stopRequestedBeforeExitObservation: true,
      code: 0,
      signal: null,
      spawnErrorObserved: false,
      sigtermIssued: false,
      sigkillIssued: false,
    });
    await expectDead(childPid);
  });

  it("accepts only the exact height-zero genesis checkpoint before the first commit", async () => {
    const fixture = await fixtureExecutable("stopped-initial");
    const controller = new AbortController();
    const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
    let callbacks = 0;
    const completed = await superviseInheritedD1AFixtureForTestOnly(
      input,
      defaultDependencies(input, {
        holdSignerAuthority: async <T>(
          _handle: SignerLeaseHandle,
          operation: (signal: AbortSignal) => T | Promise<T>,
        ) => {
          const result = await operation(new AbortController().signal);
          callbacks += 1;
          if (callbacks === 2) setTimeout(() => controller.abort(), 10);
          return result;
        },
      }),
    );
    expect(completed.receipt.stoppedCheckpoint).toMatchObject({
      checkpoint: { height: 0, blockHashSha256: "0".repeat(64) },
      signingHrs: { height: 0, round: 0, step: 0 },
    });
  });

  it.each([
    ["short invalid message", "stopped-short", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    ["truncated short read", "stopped-truncated", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    ["oversized message", "stopped-oversized", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    ["trailing bytes", "stopped-trailing", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    ["duplicate key", "stopped-duplicate", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    ["wrong process PID", "stopped-wrong-process", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    [
      "wrong process identity",
      "stopped-wrong-process-identity",
      "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
    ],
    ["wrong chain", "stopped-wrong-chain", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    ["wrong genesis", "stopped-wrong-genesis", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    [
      "wrong genesis application hash",
      "stopped-wrong-genesis-app",
      "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
    ],
    ["wrong runtime", "stopped-wrong-runtime", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    [
      "wrong signer fingerprint",
      "stopped-wrong-fingerprint",
      "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
    ],
    ["replayed nonce", "stopped-replayed-nonce", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    ["replayed capsule", "stopped-replayed-capsule", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    ["stale checkpoint", "stopped-stale-checkpoint", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    ["malformed HRS", "stopped-invalid-hrs", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    [
      "checkpoint-zero application hash mismatch",
      "stopped-initial-wrong-app",
      "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
    ],
    [
      "same-height non-precommit HRS",
      "stopped-same-height-nonprecommit",
      "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
    ],
    ["evidence before stop", "stopped-early", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
    ["evidence after child exit", "stopped-after-exit", "AEN_INHERITED_SUPERVISOR_CHILD_EXITED"],
    ["missing evidence", "stopped-none", "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID"],
  ] as const)("emits no closed receipt for %s", async (_label, mode, expectedCode) => {
    const fixture = await fixtureExecutable(mode);
    const controller = new AbortController();
    const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
    let callbacks = 0;
    let childPid = 0;
    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          holdSignerAuthority: async <T>(
            _handle: SignerLeaseHandle,
            operation: (signal: AbortSignal) => T | Promise<T>,
          ) => {
            const result = await operation(new AbortController().signal);
            callbacks += 1;
            if (callbacks === 2) setTimeout(() => controller.abort(), 10);
            return result;
          },
          onChildSpawned: (pid) => {
            childPid = pid;
            observedPids.add(pid);
          },
        }),
      ),
    ).rejects.toMatchObject({ code: expectedCode });
    expect(childPid).toBeGreaterThan(0);
    await expectDead(childPid);
  });

  it.each([
    ["a nonzero exit", "requested-stop-nonzero"],
    ["a signaled exit", "requested-stop-signaled"],
  ] as const)(
    "never maps %s at the requested-stop boundary to a clean receipt",
    async (_, mode) => {
      const fixture = await fixtureExecutable(mode);
      const controller = new AbortController();
      const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
      let callbacks = 0;
      let childPid = 0;

      await expect(
        superviseInheritedD1AFixtureForTestOnly(
          input,
          defaultDependencies(input, {
            holdSignerAuthority: async <T>(
              _handle: SignerLeaseHandle,
              operation: (signal: AbortSignal) => T | Promise<T>,
            ) => {
              const result = await operation(new AbortController().signal);
              callbacks += 1;
              if (callbacks === 2) setTimeout(() => controller.abort(), 10);
              return result;
            },
            onChildSpawned: (pid) => {
              childPid = pid;
              observedPids.add(pid);
            },
          }),
        ),
      ).rejects.toMatchObject({ code: "AEN_INHERITED_SUPERVISOR_CHILD_EXITED" });

      expect(callbacks).toBe(2);
      await expectDead(childPid);
    },
  );

  it("never maps a SIGTERM/SIGKILL-forced death to a clean receipt", async () => {
    const fixture = await fixtureExecutable("ignore-sigterm-retain-after-lifetime");
    const controller = new AbortController();
    const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
    const issuedSignals: Array<"SIGTERM" | "SIGKILL"> = [];
    let callbacks = 0;
    let childPid = 0;

    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          terminationTimeoutMs: 20,
          holdSignerAuthority: async <T>(
            _handle: SignerLeaseHandle,
            operation: (signal: AbortSignal) => T | Promise<T>,
          ) => {
            const result = await operation(new AbortController().signal);
            callbacks += 1;
            if (callbacks === 2) setTimeout(() => controller.abort(), 10);
            return result;
          },
          onChildSpawned: (pid) => {
            childPid = pid;
            observedPids.add(pid);
          },
          signalChildForTestOnly: (pid, signal) => {
            issuedSignals.push(signal);
            return process.kill(pid, signal);
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "AEN_INHERITED_SUPERVISOR_CHILD_EXITED" });

    expect(callbacks).toBe(2);
    expect(issuedSignals).toEqual(["SIGTERM", "SIGKILL"]);
    await expectDead(childPid);
  });

  it("never maps an early zero exit before requested stop to a clean receipt", async () => {
    const fixture = await fixtureExecutable("early-exit-zero");
    const input = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    let childPid = 0;

    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          onChildSpawned: (pid) => {
            childPid = pid;
            observedPids.add(pid);
          },
        }),
      ),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof InheritedSupervisorError &&
        (error.code === "AEN_INHERITED_SUPERVISOR_CHILD_EXITED" ||
          error.code === "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID" ||
          error.code === "AEN_INHERITED_SUPERVISOR_LIFETIME_LOST"),
    );

    expect(childPid).toBeGreaterThan(0);
    await expectDead(childPid);
  });

  it("never maps a zero exit at the stop-request boundary to a clean receipt", async () => {
    const fixture = await fixtureExecutable("early-zero-at-stop-boundary");
    const controller = new AbortController();
    const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
    let callbacks = 0;
    let childPid = 0;

    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          holdSignerAuthority: async <T>(
            _handle: SignerLeaseHandle,
            operation: (signal: AbortSignal) => T | Promise<T>,
          ) => {
            const result = await operation(new AbortController().signal);
            callbacks += 1;
            if (callbacks === 2) setTimeout(() => controller.abort(), 10);
            return result;
          },
          onChildSpawned: (pid) => {
            childPid = pid;
            observedPids.add(pid);
          },
        }),
      ),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof InheritedSupervisorError &&
        (error.code === "AEN_INHERITED_SUPERVISOR_CHILD_EXITED" ||
          error.code === "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID" ||
          error.code === "AEN_INHERITED_SUPERVISOR_LIFETIME_LOST"),
    );

    expect(callbacks).toBe(2);
    await expectDead(childPid);
  });

  it.each(["pathname replacement", "in-place rewrite"] as const)(
    "executes the authenticated descriptor snapshot after a hostile %s at the final spawn seam",
    async (attack) => {
      const fixture = await fixtureExecutable("normal");
      const controller = new AbortController();
      const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
      let callbacks = 0;
      let spawnSeamEntered = false;

      const completed = await superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          beforeInheritedExecutableSpawn: async (launchPath) => {
            spawnSeamEntered = true;
            if (process.platform === "linux") {
              expect(launchPath).toBeNull();
            } else {
              expect(launchPath).not.toBeNull();
            }
            const hostileSource = await renderedFixtureSource("malformed");
            if (attack === "pathname replacement") {
              await rename(fixture.executablePath, `${fixture.executablePath}.replaced`);
            }
            await writeFile(fixture.executablePath, hostileSource, { mode: 0o700 });
            await chmod(fixture.executablePath, 0o700);
          },
          holdSignerAuthority: async <T>(
            _handle: SignerLeaseHandle,
            operation: (signal: AbortSignal) => T | Promise<T>,
          ) => {
            const result = await operation(new AbortController().signal);
            callbacks += 1;
            if (callbacks === 2) setTimeout(() => controller.abort(), 10);
            return result;
          },
        }),
      );

      expect(spawnSeamEntered).toBe(true);
      expect(callbacks).toBe(2);
      expect(completed.receipt.completedSigningOperations).toBe(2);
      expect(await readFile(fixture.executablePath, "utf8")).toContain('const mode = "malformed";');
      expect(await readdir(fixture.socketRoot)).toEqual([]);
    },
  );

  it
    .runIf(process.platform === "darwin")
    .each(["retained pathname substitution", "retained inode rewrite"] as const)(
    "blocks %s before nonce or capsule and proves child death",
    async (attack) => {
      const fixture = await fixtureExecutable("normal");
      const input = frozenInput(
        fixture.executablePath,
        fixture.socketRoot,
        new AbortController().signal,
      );
      let childPid = 0;
      let nonceConsumptions = 0;
      const events: InheritedSupervisorProtocolEvent[] = [];

      await expect(
        superviseInheritedD1AFixtureForTestOnly(
          input,
          defaultDependencies(input, {
            beforeInheritedExecutableSpawn: async (launchPath) => {
              expect(launchPath).not.toBeNull();
              const exactPath = launchPath!;
              const hostileSource = await renderedFixtureSource("malformed");
              if (attack === "retained pathname substitution") {
                await rename(exactPath, `${exactPath}.retained-original`);
              } else {
                await chmod(exactPath, 0o700);
              }
              await writeFile(exactPath, hostileSource, { mode: 0o500 });
              await chmod(exactPath, 0o500);
            },
            consumeActivation: async (handle) => {
              nonceConsumptions += 1;
              return Object.freeze({ ...handle, state: "NONCE_CONSUMED" as const });
            },
            onProtocolEvent: (event) => events.push(event),
            onChildSpawned: (pid) => {
              childPid = pid;
              observedPids.add(pid);
            },
          }),
        ),
      ).rejects.toThrow(/BLOCKED_CRITICAL_RETAINED_EXECUTABLE_PATH/u);

      expect(nonceConsumptions).toBe(0);
      expect(events).not.toContain("CAPSULE_SENT");
      await expectDead(childPid);
    },
  );

  it("proves the child dead and consumes no nonce when PRE_NONCE executable proof fails", async () => {
    const fixture = await fixtureExecutable("normal");
    const input = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    let childPid = 0;
    let nonceConsumptions = 0;
    const events: InheritedSupervisorProtocolEvent[] = [];

    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          attestSpawnedExecutableForTestOnly: async (_pid, phase) => {
            if (phase === "PRE_NONCE") throw new Error("hostile pre-nonce proof failure");
          },
          consumeActivation: async (handle) => {
            nonceConsumptions += 1;
            return Object.freeze({ ...handle, state: "NONCE_CONSUMED" as const });
          },
          onProtocolEvent: (event) => events.push(event),
          onChildSpawned: (pid) => {
            childPid = pid;
            observedPids.add(pid);
          },
        }),
      ),
    ).rejects.toThrow(/hostile pre-nonce proof failure/u);

    expect(childPid).toBeGreaterThan(0);
    expect(nonceConsumptions).toBe(0);
    expect(events).not.toContain("CAPSULE_SENT");
    await expectDead(childPid);
  });

  it("rejects a different second canonical process receipt before capsule authority", async () => {
    const fixture = await fixtureExecutable("normal");
    const input = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    let childPid = 0;
    let nonceConsumptions = 0;
    const events: InheritedSupervisorProtocolEvent[] = [];

    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          attestSpawnedExecutableForTestOnly: async (_pid, phase) => phase,
          consumeActivation: async (handle) => {
            nonceConsumptions += 1;
            return Object.freeze({ ...handle, state: "NONCE_CONSUMED" as const });
          },
          onProtocolEvent: (event) => events.push(event),
          onChildSpawned: (pid) => {
            childPid = pid;
            observedPids.add(pid);
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID" });

    expect(nonceConsumptions).toBe(1);
    expect(events).not.toContain("CAPSULE_SENT");
    await expectDead(childPid);
  });

  it("detects exact child exit between process proofs and never sends the capsule", async () => {
    const fixture = await fixtureExecutable("normal");
    const input = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    let childPid = 0;
    let nonceConsumptions = 0;
    const events: InheritedSupervisorProtocolEvent[] = [];

    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          attestSpawnedExecutableForTestOnly: async (pid, phase) => {
            if (phase === "POST_NONCE") {
              process.kill(pid, "SIGKILL");
              await expectDead(pid);
            }
          },
          consumeActivation: async (handle) => {
            nonceConsumptions += 1;
            return Object.freeze({ ...handle, state: "NONCE_CONSUMED" as const });
          },
          onProtocolEvent: (event) => events.push(event),
          onChildSpawned: (pid) => {
            childPid = pid;
            observedPids.add(pid);
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "AEN_INHERITED_SUPERVISOR_CHILD_EXITED" });

    expect(nonceConsumptions).toBe(1);
    expect(events).not.toContain("CAPSULE_SENT");
    await expectDead(childPid);
  });

  it.each([
    [
      "trailing output",
      "process.stdin.resume();process.stdin.on('end',()=>process.stdout.write('{}\\nextra\\n'));",
    ],
    ["nonzero exit", "process.stdin.resume();process.stdin.on('end',()=>process.exit(7));"],
    ["timeout", "process.stdin.resume();setInterval(()=>undefined,1000);"],
  ] as const)("proves helper death and rejects %s", async (_label, source) => {
    let helperPid = 0;
    await expect(
      runProcessProbeTransportForTestOnly({
        command: process.execPath,
        arguments: ["--input-type=module", "--eval", source],
        request: Buffer.from("{}\n", "utf8"),
        timeoutMs: 30,
        onChildSpawned: (pid) => {
          helperPid = pid;
          observedPids.add(pid);
        },
      }),
    ).rejects.toMatchObject({ code: "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID" });
    expect(helperPid).toBeGreaterThan(0);
    await expectDead(helperPid);
  });

  it.runIf(process.platform === "darwin")(
    "binds a real owner-Mac Mach-O PID through the exact retained helper composition",
    async () => {
      const fixture = await fixtureExecutable("normal");
      const target = path.join(fixture.root, "native-go-sleep-fixture");
      const processProbe = path.join(fixture.root, "aen-process-probe");
      const targetSource = path.join(fixture.root, "native-go-sleep-fixture.go");
      await writeFile(
        targetSource,
        'package main\n\nimport "time"\n\nfunc main() { time.Sleep(30 * time.Second) }\n',
        { mode: 0o600 },
      );
      const nodeModuleRoot = fileURLToPath(new URL("../../../aen/node/", import.meta.url));
      const goEnvironment = offlineGoEnvironment(fixture.root);
      const targetBuild = spawnSync("/opt/homebrew/bin/go", ["build", "-o", target, targetSource], {
        cwd: fixture.root,
        encoding: "utf8",
        env: goEnvironment,
      });
      expect(targetBuild.status, targetBuild.stderr).toBe(0);
      await chmod(target, 0o700);
      const build = spawnSync(
        "/opt/homebrew/bin/go",
        ["build", "-o", processProbe, "./cmd/aen-process-probe"],
        {
          cwd: nodeModuleRoot,
          encoding: "utf8",
          env: goEnvironment,
        },
      );
      expect(build.status, build.stderr).toBe(0);
      await chmod(processProbe, 0o700);
      let childPid = 0;

      const receipt = await exerciseDarwinProcessProbeCompositionForTestOnly({
        targetExecutablePath: target,
        targetArguments: [],
        processProbeExecutablePath: processProbe,
        snapshotRoot: fixture.socketRoot,
        timeoutMs: 1_000,
        onChildSpawned: (pid) => {
          childPid = pid;
          observedPids.add(pid);
          expect(() => process.kill(pid, 0)).not.toThrow();
        },
      });

      expect(receipt.childPidEvidenceOnly).toBe(childPid);
      expect(receipt.receiptSha256).toMatch(/^[a-f0-9]{64}$/u);
      expect(receipt.processIdentitySha256).toMatch(/^[a-f0-9]{64}$/u);
      await expectDead(childPid);
    },
    20_000,
  );

  it("returns only a BLOCKED_CRITICAL retained-child failure when exact death cannot be proved", async () => {
    const fixture = await fixtureExecutable("retain-after-lifetime");
    const controller = new AbortController();
    const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
    const attemptedSignals: Array<"SIGTERM" | "SIGKILL"> = [];
    let callbacks = 0;
    let childPid = 0;

    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          terminationTimeoutMs: 20,
          holdSignerAuthority: async <T>(
            _handle: SignerLeaseHandle,
            operation: (signal: AbortSignal) => T | Promise<T>,
          ) => {
            const result = await operation(new AbortController().signal);
            callbacks += 1;
            if (callbacks === 2) setTimeout(() => controller.abort(), 10);
            return result;
          },
          onChildSpawned: (pid) => {
            childPid = pid;
            observedPids.add(pid);
          },
          signalChildForTestOnly: (_pid, signal) => {
            attemptedSignals.push(signal);
            return true;
          },
        }),
      ),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof InheritedSupervisorError &&
        error.code === "AEN_INHERITED_SUPERVISOR_CHILD_EXITED" &&
        error.message.includes("BLOCKED_CRITICAL_RETAINED_CHILD"),
    );

    expect(callbacks).toBe(2);
    expect(childPid).toBeGreaterThan(0);
    expect(attemptedSignals).toContain("SIGTERM");
    expect(attemptedSignals).toContain("SIGKILL");
    expect(() => process.kill(childPid, 0)).not.toThrow();
  });

  it("preserves preexisting socket-root entries while cleaning only randomized owned listeners", async () => {
    const fixture = await fixtureExecutable("normal");
    const gateSentinel = path.join(fixture.socketRoot, "operator-gate.sock");
    const lifetimeSentinel = path.join(fixture.socketRoot, "operator-lifetime.sock");
    await writeFile(gateSentinel, "gate-sentinel\n", { mode: 0o600 });
    await writeFile(lifetimeSentinel, "lifetime-sentinel\n", { mode: 0o600 });
    const controller = new AbortController();
    const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
    let callbacks = 0;

    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          holdSignerAuthority: async <T>(
            _handle: SignerLeaseHandle,
            operation: (signal: AbortSignal) => T | Promise<T>,
          ) => {
            const result = await operation(new AbortController().signal);
            callbacks += 1;
            if (callbacks === 2) setTimeout(() => controller.abort(), 10);
            return result;
          },
        }),
      ),
    ).resolves.toMatchObject({ activationAuthority: "NONE" });

    expect(await readFile(gateSentinel, "utf8")).toBe("gate-sentinel\n");
    expect(await readFile(lifetimeSentinel, "utf8")).toBe("lifetime-sentinel\n");
    expect((await readdir(fixture.socketRoot)).sort()).toEqual([
      "operator-gate.sock",
      "operator-lifetime.sock",
    ]);
  });

  it("allows concurrent supervisors to share a socket root without pathname collisions", async () => {
    const fixture = await fixtureExecutable("normal");
    const firstController = new AbortController();
    const secondController = new AbortController();
    const firstInput = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      firstController.signal,
    );
    const secondInput = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      secondController.signal,
    );
    const dependenciesFor = (
      input: SuperviseInheritedD1AFixtureForTestOnlyInput,
      controller: AbortController,
    ): InheritedSupervisorTestDependencies => {
      let callbacks = 0;
      return defaultDependencies(input, {
        holdSignerAuthority: async <T>(
          _handle: SignerLeaseHandle,
          operation: (signal: AbortSignal) => T | Promise<T>,
        ) => {
          const result = await operation(new AbortController().signal);
          callbacks += 1;
          if (callbacks === 2) setTimeout(() => controller.abort(), 10);
          return result;
        },
      });
    };

    await expect(
      Promise.all([
        superviseInheritedD1AFixtureForTestOnly(
          firstInput,
          dependenciesFor(firstInput, firstController),
        ),
        superviseInheritedD1AFixtureForTestOnly(
          secondInput,
          dependenciesFor(secondInput, secondController),
        ),
      ]),
    ).resolves.toHaveLength(2);
    expect(await readdir(fixture.socketRoot)).toEqual([]);
  });

  for (const mode of ["malformed", "duplicate", "wrong-digest", "end-first", "replay"]) {
    it(`closes FD4/FD3 and terminates the exact child on ${mode}`, async () => {
      const fixture = await fixtureExecutable(mode);
      const input = frozenInput(
        fixture.executablePath,
        fixture.socketRoot,
        new AbortController().signal,
      );
      let pid = 0;
      await expect(
        superviseInheritedD1AFixtureForTestOnly(
          input,
          defaultDependencies(input, {
            onChildSpawned: (observed) => {
              pid = observed;
              observedPids.add(observed);
            },
          }),
        ),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof InheritedSupervisorError &&
          error.code === "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
      );
      expect(pid).toBeGreaterThan(0);
      await expectDead(pid);
    });
  }

  it("fails closed on a protocol timeout while signer authority is held", async () => {
    const fixture = await fixtureExecutable("timeout");
    const input = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    let held = false;
    let pid = 0;
    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          protocolTimeoutMs: 50,
          holdSignerAuthority: async <T>(
            _handle: SignerLeaseHandle,
            operation: (signal: AbortSignal) => T | Promise<T>,
          ) => {
            held = true;
            try {
              return await operation(new AbortController().signal);
            } finally {
              held = false;
            }
          },
          onChildSpawned: (observed) => {
            pid = observed;
            observedPids.add(observed);
          },
        }),
      ),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof InheritedSupervisorError &&
        error.code === "AEN_INHERITED_SUPERVISOR_PROTOCOL_TIMEOUT",
    );
    expect(held).toBe(false);
    await expectDead(pid);
  });

  it("fails closed when a granted child refuses the matching END during stop", async () => {
    const fixture = await fixtureExecutable("timeout");
    const controller = new AbortController();
    const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
    let held = false;
    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          protocolTimeoutMs: 5_000,
          holdSignerAuthority: async <T>(
            _handle: SignerLeaseHandle,
            operation: (signal: AbortSignal) => T | Promise<T>,
          ) => {
            held = true;
            try {
              return await operation(new AbortController().signal);
            } finally {
              held = false;
            }
          },
          onProtocolEvent: (event) => {
            if (event === "GRANTED_SENT") {
              expect(held).toBe(true);
              controller.abort();
            }
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "AEN_INHERITED_SUPERVISOR_AUTHORITY_FAILED" });
    expect(held).toBe(false);
  });

  it("returns typed STOPPING for BEGIN_UNGRANTED and invokes no signer callback", async () => {
    const fixture = await fixtureExecutable("normal");
    const controller = new AbortController();
    const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
    let callbacks = 0;
    const events: InheritedSupervisorProtocolEvent[] = [];
    const completed = await superviseInheritedD1AFixtureForTestOnly(
      input,
      defaultDependencies(input, {
        holdSignerAuthority: async <T>(
          _handle: SignerLeaseHandle,
          operation: (signal: AbortSignal) => T | Promise<T>,
        ) => {
          callbacks += 1;
          return operation(new AbortController().signal);
        },
        onProtocolEvent: (event) => {
          events.push(event);
          if (event === "BEGIN_RECEIVED") controller.abort();
        },
      }),
    );
    expect(callbacks).toBe(0);
    expect(completed.receipt.completedSigningOperations).toBe(0);
    expect(completed.receipt.signingGateStop).toEqual({
      kind: "STOP_DRAINED",
      phase: "IDLE",
      activeSequence: null,
    });
    expect(events).toEqual(["CAPSULE_SENT", "BEGIN_RECEIVED", "STOPPING_SENT"]);
  });

  it("keeps FD3 open for a granted END/COMPLETED exchange after FD4 requests stop", async () => {
    const fixture = await fixtureExecutable("stop-after-granted");
    const controller = new AbortController();
    const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
    let authorityHeld = false;
    const completed = await superviseInheritedD1AFixtureForTestOnly(
      input,
      defaultDependencies(input, {
        holdSignerAuthority: async <T>(
          _handle: SignerLeaseHandle,
          operation: (signal: AbortSignal) => T | Promise<T>,
        ) => {
          authorityHeld = true;
          try {
            return await operation(new AbortController().signal);
          } finally {
            authorityHeld = false;
          }
        },
        onProtocolEvent: (event) => {
          if (event === "GRANTED_SENT") {
            expect(authorityHeld).toBe(true);
            controller.abort();
          }
        },
      }),
    );
    expect(authorityHeld).toBe(false);
    expect(completed.receipt.completedSigningOperations).toBe(1);
    expect(completed.receipt.childExit).toMatchObject({
      code: 0,
      signal: null,
      sigtermIssued: false,
      sigkillIssued: false,
    });
  });

  it.runIf(process.platform === "darwin")(
    "drains a granted operation through the TypeScript supervisor and compiled aend",
    async () => {
      const fixture = await fixtureExecutable("compiled-aend");
      const controller = new AbortController();
      const native = await buildNativeInteropExecutables(fixture);
      const { input, runtimeBinding } = await prepareNativeInteropSession(
        fixture,
        native,
        controller,
        "granted-0001",
      );

      const events: InheritedSupervisorProtocolEvent[] = [];
      let runtimeListening = false;
      let stopGrantEventIndex = -1;
      let childPid = 0;
      const listenerObservation = observeFixedLoopbackRpc().then((observed) => {
        runtimeListening = observed;
        return observed;
      });
      const completed = await superviseInheritedD1ANativeFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          protocolTimeoutMs: 10_000,
          terminationTimeoutMs: 5_000,
          onChildSpawned: (pid) => {
            childPid = pid;
            observedPids.add(pid);
          },
          onProtocolEvent: (event) => {
            events.push(event);
            if (event === "GRANTED_SENT" && runtimeListening && stopGrantEventIndex === -1) {
              stopGrantEventIndex = events.length - 1;
              controller.abort();
            }
          },
        }),
      );

      expect(await listenerObservation).toBe(true);
      expect(stopGrantEventIndex).toBeGreaterThanOrEqual(0);
      const endEventIndex = events.indexOf("END_RECEIVED", stopGrantEventIndex + 1);
      const completedEventIndex = events.indexOf("COMPLETED_SENT", endEventIndex + 1);
      expect(endEventIndex).toBeGreaterThan(stopGrantEventIndex);
      expect(completedEventIndex).toBeGreaterThan(endEventIndex);
      expect(events.slice(completedEventIndex + 1)).not.toContain("GRANTED_SENT");
      expect(completed.receipt.completedSigningOperations).toBeGreaterThan(0);
      expect(completed.receipt.signingGateStop).toEqual({
        kind: "STOP_DRAINED",
        phase: "IDLE",
        activeSequence: null,
      });
      expect(completed.receipt.stoppedCheckpoint.genesisAppHashSha256).toBe(
        runtimeBinding.genesisAppHashSha256,
      );
      expect(completed.receipt.childExit).toMatchObject({
        code: 0,
        signal: null,
        sigtermIssued: false,
        sigkillIssued: false,
      });
      expect(childPid).toBeGreaterThan(0);
      await expectDead(childPid);
    },
    60_000,
  );

  it.runIf(process.platform === "darwin")(
    "stops the compiled aend before GRANTED with a durable height-zero checkpoint",
    async () => {
      const fixture = await fixtureExecutable("compiled-aend-pregrant");
      const native = await buildNativeInteropExecutables(fixture);
      const controller = new AbortController();
      const { input, runtimeBinding } = await prepareNativeInteropSession(
        fixture,
        native,
        controller,
        "pregrant-0001",
      );
      const events: InheritedSupervisorProtocolEvent[] = [];
      let callbacks = 0;
      let childPid = 0;
      const completed = await superviseInheritedD1ANativeFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          protocolTimeoutMs: 10_000,
          terminationTimeoutMs: 5_000,
          holdSignerAuthority: async <T>(
            _handle: SignerLeaseHandle,
            operation: (signal: AbortSignal) => T | Promise<T>,
          ) => {
            callbacks += 1;
            return operation(new AbortController().signal);
          },
          onChildSpawned: (pid) => {
            childPid = pid;
            observedPids.add(pid);
          },
          onProtocolEvent: (event) => {
            events.push(event);
            if (event === "BEGIN_RECEIVED") controller.abort();
          },
        }),
      );

      expect(callbacks).toBe(0);
      expect(events).toContain("STOPPING_SENT");
      expect(events).not.toContain("GRANTED_SENT");
      expect(completed.receipt.completedSigningOperations).toBe(0);
      expect(completed.receipt.signingGateStop).toEqual({
        kind: "STOP_DRAINED",
        phase: "IDLE",
        activeSequence: null,
      });
      expect(completed.receipt.stoppedCheckpoint).toMatchObject({
        genesisAppHashSha256: runtimeBinding.genesisAppHashSha256,
        checkpoint: {
          height: 0,
          blockHashSha256: "0".repeat(64),
          appHashSha256: runtimeBinding.genesisAppHashSha256,
        },
        signingHrs: { height: 0, round: 0, step: 0 },
      });
      expect(completed.receipt.childExit).toMatchObject({
        code: 0,
        signal: null,
        sigtermIssued: false,
        sigkillIssued: false,
      });
      expect(childPid).toBeGreaterThan(0);
      await expectDead(childPid);
    },
    60_000,
  );

  it("terminates the exact child when FD4 is lost", async () => {
    const fixture = await fixtureExecutable("fd4-loss");
    const input = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    let pid = 0;
    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          onChildSpawned: (observed) => {
            pid = observed;
            observedPids.add(observed);
          },
        }),
      ),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof InheritedSupervisorError &&
        error.code === "AEN_INHERITED_SUPERVISOR_LIFETIME_LOST",
    );
    await expectDead(pid);
  });

  it("fails closed when the lease callback rejects before GRANTED", async () => {
    const fixture = await fixtureExecutable("normal");
    const input = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    let pid = 0;
    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          holdSignerAuthority: async () => {
            throw new Error("fixture lease revoked");
          },
          onChildSpawned: (observed) => {
            pid = observed;
            observedPids.add(observed);
          },
        }),
      ),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof InheritedSupervisorError &&
        error.code === "AEN_INHERITED_SUPERVISOR_AUTHORITY_FAILED",
    );
    await expectDead(pid);
  });

  it("rejects a durable claim that no longer matches before spawning", async () => {
    const fixture = await fixtureExecutable("normal");
    const input = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    let spawned = false;
    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          inspectPreparedActivation: async () => ({
            ...inspection(input),
            activeClaim: null,
            activeClaimSha256: null,
          }),
          onChildSpawned: () => {
            spawned = true;
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID" });
    expect(spawned).toBe(false);
  });

  it("consumes only after socket and signer preconditions and refuses a second invocation", async () => {
    const firstFixture = await fixtureExecutable("normal");
    const firstController = new AbortController();
    const firstInput = frozenInput(
      firstFixture.executablePath,
      firstFixture.socketRoot,
      firstController.signal,
    );
    let consumed = false;
    let signerChecks = 0;
    let callbacks = 0;
    let spawnCount = 0;
    let expectedSocketRoot = firstFixture.socketRoot;
    const consumeOnce: InheritedSupervisorTestDependencies["consumeActivation"] = async (
      handle,
    ) => {
      expect(signerChecks).toBeGreaterThanOrEqual(2);
      expect(
        (await readdir(expectedSocketRoot)).every((entry) =>
          entry.startsWith(".agng-inherited-executable-"),
        ),
      ).toBe(true);
      if (consumed) throw new Error("fixture nonce was already consumed");
      consumed = true;
      return Object.freeze({ ...handle, state: "NONCE_CONSUMED" as const });
    };
    const firstDependencies = defaultDependencies(firstInput, {
      assertSignerLeaseHeld: async () => {
        signerChecks += 1;
      },
      consumeActivation: consumeOnce,
      holdSignerAuthority: async <T>(
        _handle: SignerLeaseHandle,
        operation: (signal: AbortSignal) => T | Promise<T>,
      ) => {
        const result = await operation(new AbortController().signal);
        callbacks += 1;
        if (callbacks === 2) setTimeout(() => firstController.abort(), 10);
        return result;
      },
      onChildSpawned: (pid) => {
        spawnCount += 1;
        observedPids.add(pid);
      },
    });
    await expect(
      superviseInheritedD1AFixtureForTestOnly(firstInput, firstDependencies),
    ).resolves.toMatchObject({
      consumedActivation: { state: "NONCE_CONSUMED" },
      activationAuthority: "NONE",
    });

    const secondFixture = await fixtureExecutable("normal");
    const secondInput = frozenInput(
      secondFixture.executablePath,
      secondFixture.socketRoot,
      new AbortController().signal,
    );
    expectedSocketRoot = secondFixture.socketRoot;
    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        secondInput,
        defaultDependencies(secondInput, {
          inspectPreparedActivation: async () => {
            const observed = inspection(secondInput);
            return consumed
              ? {
                  ...observed,
                  activeClaim: {
                    ...observed.activeClaim!,
                    phase: "NONCE_CONSUMED" as const,
                  },
                }
              : observed;
          },
          assertSignerLeaseHeld: async () => {
            signerChecks += 1;
          },
          consumeActivation: consumeOnce,
          onChildSpawned: (pid) => {
            spawnCount += 1;
            observedPids.add(pid);
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID" });
    expect(spawnCount).toBe(1);
  });

  it("keeps executing the authenticated snapshot when its source changes after nonce consumption", async () => {
    const fixture = await fixtureExecutable("normal");
    const controller = new AbortController();
    const input = frozenInput(fixture.executablePath, fixture.socketRoot, controller.signal);
    let spawned = false;
    let consumed = false;
    let durableChecks = 0;
    let leaseChecks = 0;
    let callbacks = 0;
    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          assertSignerLeaseHeld: async () => {
            leaseChecks += 1;
          },
          consumeActivation: async (handle) => {
            consumed = true;
            await chmod(fixture.executablePath, 0o600);
            return Object.freeze({ ...handle, state: "NONCE_CONSUMED" as const });
          },
          verifyConsumedActivation: async (handle) => {
            durableChecks += 1;
            return handle;
          },
          holdSignerAuthority: async <T>(
            _handle: SignerLeaseHandle,
            operation: (signal: AbortSignal) => T | Promise<T>,
          ) => {
            const result = await operation(new AbortController().signal);
            callbacks += 1;
            if (callbacks === 2) setTimeout(() => controller.abort(), 10);
            return result;
          },
          onChildSpawned: () => {
            spawned = true;
          },
        }),
      ),
    ).resolves.toMatchObject({ activationAuthority: "NONE" });
    expect(consumed).toBe(true);
    expect(durableChecks).toBe(4);
    expect(leaseChecks).toBe(6);
    expect(spawned).toBe(true);
  });

  it("sends no capsule when the consumed journal loses final closure", async () => {
    const fixture = await fixtureExecutable("normal");
    const input = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    let durableChecks = 0;
    let leaseChecks = 0;
    let spawned = false;
    let childPid = 0;
    const events: InheritedSupervisorProtocolEvent[] = [];
    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          assertSignerLeaseHeld: async () => {
            leaseChecks += 1;
          },
          verifyConsumedActivation: async (handle) => {
            durableChecks += 1;
            if (durableChecks === 2) throw new Error("fixture consumed journal lost closure");
            return handle;
          },
          onProtocolEvent: (event) => events.push(event),
          onChildSpawned: (pid) => {
            spawned = true;
            childPid = pid;
            observedPids.add(pid);
          },
        }),
      ),
    ).rejects.toThrow(/consumed journal lost closure/u);
    expect(durableChecks).toBe(2);
    expect(leaseChecks).toBe(5);
    expect(spawned).toBe(true);
    expect(events).not.toContain("CAPSULE_SENT");
    await expectDead(childPid);
  });

  it("sends no capsule when the signer lease is lost after the second process proof", async () => {
    const fixture = await fixtureExecutable("normal");
    const input = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    let leaseChecks = 0;
    let durableChecks = 0;
    let spawned = false;
    let childPid = 0;
    const events: InheritedSupervisorProtocolEvent[] = [];
    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        input,
        defaultDependencies(input, {
          assertSignerLeaseHeld: async () => {
            leaseChecks += 1;
            if (leaseChecks === 6) {
              expect(durableChecks).toBe(2);
              throw new Error("fixture lease lost at final gate");
            }
          },
          verifyConsumedActivation: async (handle) => {
            durableChecks += 1;
            return handle;
          },
          onProtocolEvent: (event) => events.push(event),
          onChildSpawned: (pid) => {
            spawned = true;
            childPid = pid;
            observedPids.add(pid);
          },
        }),
      ),
    ).rejects.toThrow(/fixture lease lost at final gate/u);
    expect(leaseChecks).toBe(6);
    expect(durableChecks).toBe(2);
    expect(spawned).toBe(true);
    expect(events).not.toContain("CAPSULE_SENT");
    await expectDead(childPid);
  });

  it("linearizes concurrent invocations of the same prepared handle to one consume and spawn", async () => {
    const firstFixture = await fixtureExecutable("normal");
    const secondFixture = await fixtureExecutable("normal");
    const firstController = new AbortController();
    const secondController = new AbortController();
    const firstInput = frozenInput(
      firstFixture.executablePath,
      firstFixture.socketRoot,
      firstController.signal,
    );
    const secondInput = Object.freeze({
      ...frozenInput(
        secondFixture.executablePath,
        secondFixture.socketRoot,
        secondController.signal,
      ),
      activation: firstInput.activation,
    });
    let consumed = false;
    let consumeAttempts = 0;
    let successfulConsumes = 0;
    let spawnCount = 0;
    const consumeOnce: InheritedSupervisorTestDependencies["consumeActivation"] = async (
      handle,
    ) => {
      consumeAttempts += 1;
      if (consumed) throw new Error("fixture nonce was already consumed");
      consumed = true;
      successfulConsumes += 1;
      await Promise.resolve();
      return Object.freeze({ ...handle, state: "NONCE_CONSUMED" as const });
    };
    const dependenciesFor = (
      input: SuperviseInheritedD1AFixtureForTestOnlyInput,
      controller: AbortController,
    ): InheritedSupervisorTestDependencies => {
      let callbacks = 0;
      return defaultDependencies(input, {
        consumeActivation: consumeOnce,
        holdSignerAuthority: async <T>(
          _handle: SignerLeaseHandle,
          operation: (signal: AbortSignal) => T | Promise<T>,
        ) => {
          const result = await operation(new AbortController().signal);
          callbacks += 1;
          if (callbacks === 2) setTimeout(() => controller.abort(), 10);
          return result;
        },
        onChildSpawned: (pid) => {
          spawnCount += 1;
          observedPids.add(pid);
        },
      });
    };

    const outcomes = await Promise.allSettled([
      superviseInheritedD1AFixtureForTestOnly(
        firstInput,
        dependenciesFor(firstInput, firstController),
      ),
      superviseInheritedD1AFixtureForTestOnly(
        secondInput,
        dependenciesFor(secondInput, secondController),
      ),
    ]);

    expect(consumeAttempts).toBe(1);
    expect(successfulConsumes).toBe(1);
    expect(spawnCount).toBe(1);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.find((outcome) => outcome.status === "rejected");
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: { code: "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID" },
    });
  });

  it("rejects a caller-supplied consumed handle before transport or spawn", async () => {
    const fixture = await fixtureExecutable("normal");
    const prepared = frozenInput(
      fixture.executablePath,
      fixture.socketRoot,
      new AbortController().signal,
    );
    let spawned = false;
    const hostile = {
      ...prepared,
      activation: Object.freeze({ ...prepared.activation, state: "NONCE_CONSUMED" as const }),
    } as unknown as SuperviseInheritedD1AFixtureForTestOnlyInput;
    await expect(
      superviseInheritedD1AFixtureForTestOnly(
        hostile,
        defaultDependencies(hostile, {
          onChildSpawned: () => {
            spawned = true;
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID" });
    expect(spawned).toBe(false);
  });
});
