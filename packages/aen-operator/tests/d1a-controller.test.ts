import { describe, expect, it, vi } from "vitest";

import type { A2PrelaunchPointOfUseMaterialization } from "../src/a2-point-of-use.js";
import type {
  CompletedActivationClaimReceipt,
  ConsumedActivationClaimHandle,
  PreparedActivationClaimHandle,
} from "../src/activation-journal.js";
import {
  D1AControllerError,
  runD1AControllerForTestOnly,
  type RunD1AControllerInput,
} from "../src/d1a-controller.js";
import type { InheritedSupervisorObservedRun } from "../src/inherited-supervisor.js";
import type { ProvisionReceiptV2 } from "../src/provision-receipt.js";
import type { SignerLeaseHandle } from "../src/signer-lease.js";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const SHA_C = "c".repeat(64);
const SHA_D = "d".repeat(64);
const SOURCE_COMMIT = "1".repeat(40);
const SOURCE_TREE = "2".repeat(40);
const RUNTIME_INSTANCE_ID = "3".repeat(64);

type TestOperations = Parameters<typeof runD1AControllerForTestOnly>[1];

interface OperationFixture {
  readonly input: RunD1AControllerInput;
  readonly operations: TestOperations;
  readonly abortController: AbortController;
  readonly calls: string[];
  readonly materialization: A2PrelaunchPointOfUseMaterialization;
  readonly preparedActivation: PreparedActivationClaimHandle;
  readonly consumedActivation: ConsumedActivationClaimHandle;
  readonly signerLease: SignerLeaseHandle;
  readonly supervisorRun: InheritedSupervisorObservedRun;
  readonly activationCompletion: CompletedActivationClaimReceipt;
  readonly close: ReturnType<typeof vi.fn>;
  readonly release: ReturnType<typeof vi.fn>;
}

function provisionReceipt(overrides: Partial<ProvisionReceiptV2> = {}): ProvisionReceiptV2 {
  return Object.freeze({
    schemaVersion: "agng-aen-d1a-provision-receipt-v2",
    kind: "agng.aen.d1a.provision-receipt.v2",
    status: "PROVISIONED_FRESH_ROOT_NON_ACTIVATING",
    chainId: "agng-aen-devnet-1",
    initialHeight: 1,
    runtimeInstanceId: RUNTIME_INSTANCE_ID,
    genesisSha256: SHA_B,
    consensusPublicKeyFingerprintSha256: SHA_C,
    validatorAddressHex: "4".repeat(40),
    nodeId: "5".repeat(40),
    activationAuthority: "NONE",
    transactionAuthority: "DISABLED",
    privateMaterialEmittedInPublicReceipt: false,
    ...overrides,
  });
}

function candidate() {
  return Object.freeze({
    milestone: "A2_PRELAUNCH_TRANSACTION_DISABLED_CANDIDATE",
    candidateIdentitySha256: SHA_A,
    releaseIdentity: Object.freeze({ sourceCommit: SOURCE_COMMIT, sourceTree: SOURCE_TREE }),
    build: Object.freeze({
      targetPlatform: "darwin/arm64",
      cgoEnabled: false,
      twoBuildReceipt: Object.freeze({ sha256: SHA_A }),
      binarySbom: Object.freeze({ sha256: SHA_B }),
      releaseSecurityClosure: Object.freeze({ sha256: SHA_C }),
    }),
    node: Object.freeze({
      binarySha256: SHA_D,
      composition: "COMETBFT_ONLY_ABCI_BOOTSTRAP",
      cometbftVersion: "v1.0.1",
    }),
    genesis: Object.freeze({
      cosmosChainId: "agng-aen-devnet-1",
      template: Object.freeze({ sha256: SHA_A }),
      resolvedInstance: Object.freeze({ sha256: SHA_B }),
    }),
    compiledSurface: Object.freeze({
      rpcSurface: Object.freeze({
        allTransactionIngressRejected: true,
        routeFingerprintSha256: SHA_C,
      }),
    }),
    capabilities: Object.freeze({
      userTransactions: false,
      wallet: false,
      signingClient: false,
      cosmosSdk: false,
      cosmosEvm: false,
      geth: false,
      ibc: false,
      precompiles: false,
      stakingActions: false,
      governanceActions: false,
      bridge: false,
    }),
    externalAuthorities: Object.freeze({
      publicRpc: false,
      publicP2p: false,
      publicTestnet: false,
      mainnet: false,
      realValue: false,
      cloudToAen: false,
      phase6bBridge: false,
      custody: false,
      sale: false,
      airdrop: false,
    }),
  });
}

function controllerInput(abortController = new AbortController()): RunD1AControllerInput {
  const ownerUid = process.getuid!();
  const repositoryRoot = "/private/tmp/agng-d1a-controller-test/repository";
  const rootPolicy = (runtimeRoot: string) => ({
    runtimeRoot,
    repositoryRoot,
    synchronizedRoots: ["/private/tmp/agng-declared-synchronized-root"],
    expectedUid: ownerUid,
  });
  return {
    candidate: { fixture: "detached-input" },
    provisionReceiptBytes: new Uint8Array([1, 2, 3]),
    expectedEvidenceRootBindingSha256: SHA_A,
    roots: {
      evidenceRootPolicy: rootPolicy("/private/tmp/agng-d1a-controller-test/evidence"),
      nodeRuntimeRootPolicy: rootPolicy("/private/tmp/agng-d1a-controller-test/runtime"),
      lifecycleRoot: "/private/tmp/agng-d1a-controller-test/lifecycle",
      signerAuthorityRoot: "/private/tmp/agng-d1a-controller-test/signer-authority",
      socketRoot: "/private/tmp/agng-d1a-controller-test/sockets",
    },
    operationId: "d1a-test-start",
    fencingAuthorityPublicKeySha256: SHA_D,
    minimumSignerStaleMs: 60_000,
    action: "START",
    profile: "local-one",
    transactionAuthority: "DISABLED",
    publicNetworkAuthority: "NONE",
    realValueAuthority: "NONE",
    providerAuthority: "NONE",
    signal: abortController.signal,
  };
}

function operationFixture(
  options: {
    readonly receipt?: ProvisionReceiptV2;
    readonly supervisorError?: Error;
    readonly releaseError?: Error;
    readonly closeError?: Error;
    readonly abortAfterLease?: boolean;
    readonly action?: "START" | "RESTART";
  } = {},
): OperationFixture {
  const abortController = new AbortController();
  const input = controllerInput(abortController);
  Object.assign(input, { action: options.action ?? "START" });
  const calls: string[] = [];
  const close = vi.fn(async () => {
    calls.push("closeMaterialization");
    if (options.closeError !== undefined) throw options.closeError;
  });
  const testCandidate = candidate();
  const materialization = {
    kind: "agng.aen.a2.point-of-use-materialization.v1",
    status: "EXACT_PRELAUNCH_BYTES_SEMANTICALLY_VERIFIED_NONAUTHORIZING",
    candidate: testCandidate,
    candidateIdentitySha256: SHA_A,
    evidenceRootBindingSha256: SHA_A,
    completeInventorySha256: SHA_B,
    materializationIdentitySha256: SHA_C,
    inventory: {},
    files: [],
    semanticReceipts: [],
    executable: false,
    runtimeAuthority: "NONE",
    activationAuthority: "NONE",
    capturedBytes: () => Buffer.alloc(0),
    assertStable: async () => undefined,
    close,
    [Symbol.asyncDispose]: close,
  } as unknown as A2PrelaunchPointOfUseMaterialization;
  const owner = Object.freeze({
    hostId: "test-host",
    pid: process.pid,
    processStartId: "test-process-start",
  });
  const signerLease = Object.freeze({
    registryPolicy: Object.freeze({}),
    lease: Object.freeze({ fingerprint: SHA_C, owner }),
  }) as unknown as SignerLeaseHandle;
  const preparedActivation = Object.freeze({
    state: "CHALLENGE_ISSUED",
    policy: Object.freeze({ synchronizedRoots: Object.freeze([]) }),
    claimId: "claim-test-identity",
    operationId: "d1a-test-start",
    action: input.action,
    owner,
    challenge: "challenge",
    nonce: "nonce",
    challengeSha256: SHA_A,
    nonceSha256: SHA_B,
  }) as unknown as PreparedActivationClaimHandle;
  const consumedActivation = Object.freeze({
    ...preparedActivation,
    state: "NONCE_CONSUMED",
  }) as unknown as ConsumedActivationClaimHandle;
  const observedRuntimeBinding = Object.freeze({
    profile: "local-one" as const,
    chainId: "agng-aen-devnet-1" as const,
    runtimeInstanceId: RUNTIME_INSTANCE_ID,
    genesisTemplateSha256: SHA_A,
    genesisSha256: SHA_B,
    genesisAppHashSha256: SHA_B,
    consensusPublicKeyFingerprintSha256: SHA_C,
    candidateIdentitySha256: SHA_A,
    sourceCommit: SOURCE_COMMIT,
    sourceTree: SOURCE_TREE,
    binarySha256: SHA_D,
    twoBuildReceiptSha256: SHA_A,
    binarySbomSha256: SHA_B,
    releaseSecurityClosureSha256: SHA_C,
    evidenceRootBindingSha256: SHA_A,
    completeInventorySha256: SHA_B,
    materializationIdentitySha256: SHA_C,
    rpcRouteFingerprintSha256: SHA_C,
    targetPlatform: "darwin/arm64" as const,
    composition: "COMETBFT_ONLY_ABCI_BOOTSTRAP" as const,
    cometbftVersion: "v1.0.1" as const,
    cgoEnabled: false as const,
  });
  const supervisorRun = Object.freeze({
    consumedActivation,
    receipt: Object.freeze({
      schemaVersion: 2,
      kind: "agng.aen.d1a.inherited-supervisor-closed-receipt.v2",
      status: "CLOSED_PRIVATE_FD_SESSION_AFTER_REQUESTED_STOP_NONAUTHORIZING",
      capsuleSha256: SHA_A,
      activationNonceSha256: SHA_B,
      completedSigningOperations: 0,
      childPidEvidenceOnly: 123,
      termination: "EXACT_CHILD_HANDLE_TERMINATED",
      childExit: Object.freeze({
        closeEventObserved: true,
        stopRequestedBeforeExitObservation: true,
        code: 0,
        signal: null,
        spawnErrorObserved: false,
        sigtermIssued: false,
        sigkillIssued: false,
      }),
      processIdentityAuthority:
        "EXACT_DARWIN_PROCESS_EXECUTABLE_AT_PRE_AND_POST_NONCE_GATES_NONAUTHORIZING",
      processExecutableReceiptSha256: SHA_C,
      processIdentitySha256: SHA_D,
      stoppedCheckpoint: Object.freeze({
        schemaVersion: "agng-aen-d1a-stopped-checkpoint-v1",
        kind: "agng.aen.d1a.stopped-checkpoint.v1",
        status: "STOPPED_DURABLE_CHECKPOINT_NONAUTHORIZING",
        processPid: 123,
        processIdentitySha256: SHA_D,
        activationNonceSha256: SHA_B,
        capsuleSha256: SHA_A,
        runtimeInstanceId: RUNTIME_INSTANCE_ID,
        chainId: "agng-aen-devnet-1",
        genesisSha256: SHA_B,
        genesisAppHashSha256: SHA_B,
        consensusPublicKeyFingerprintSha256: SHA_C,
        checkpoint: Object.freeze({
          height: 1,
          blockHashSha256: SHA_A,
          appHashSha256: SHA_B,
        }),
        signingHrs: Object.freeze({ height: 1, round: 0, step: 3 }),
        transactionAuthority: "DISABLED",
        stoppedEvidenceAuthority: "NONE",
        activationAuthority: "NONE",
        canonicalMessageSha256: SHA_C,
        canonicalMessageBytes: 800,
        observedAfterStopRequest: true,
        observedBeforeChildClose: true,
      }),
      signingGateStop: Object.freeze({
        kind: "STOP_DRAINED",
        phase: "IDLE",
        activeSequence: null,
      }),
      activationAuthority: "NONE",
    }),
    liveObservation: Object.freeze({
      schemaVersion: 1,
      kind: "agng.aen.d1a.fixed-live-observation.v1",
      status: "COLLECTED_WHILE_AUTHENTICATED_CHILD_ALIVE_NONAUTHORIZING",
      runtimeBinding: observedRuntimeBinding,
      listenerInventoryBefore: Object.freeze({}) as never,
      routes: Object.freeze({}) as never,
      finality: Object.freeze({}) as never,
      listenerInventoryAfter: Object.freeze({}) as never,
      transcriptSha256: SHA_D,
      activationAuthority: "NONE",
      runtimeAcceptance: "NOT_AUDITED",
    }),
    activationAuthority: "NONE",
  }) satisfies InheritedSupervisorObservedRun;
  const activationCompletion = Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.activation-claim-completion.v1",
    status: "ACTIVATION_LIFECYCLE_CLAIM_COMPLETED_NON_AUTHORIZING",
    claimId: "claim-test-identity",
    operationId: "d1a-test-start",
    action: input.action,
    completionReceiptSha256: SHA_C,
    finalRecordSha256: SHA_D,
    activationAuthority: "NONE",
  }) satisfies CompletedActivationClaimReceipt;
  const release = vi.fn(async () => {
    calls.push("releaseSignerLease");
    if (options.releaseError !== undefined) throw options.releaseError;
  });
  const operations: TestOperations = {
    verifyProvisionReceipt: (body) => {
      calls.push("verifyProvisionReceipt");
      expect([...body]).toEqual([1, 2, 3]);
      return options.receipt ?? provisionReceipt();
    },
    materialize: async (_candidate, materializeOptions) => {
      calls.push("materialize");
      expect(materializeOptions.expectedEvidenceRootBindingSha256).toBe(SHA_A);
      return materialization;
    },
    initializeActivationJournal: async (policy) => {
      calls.push("initializeActivationJournal");
      expect(policy.lifecycleRoot).toBe(input.roots.lifecycleRoot);
      expect(policy.runtimeInstanceId).toBe(RUNTIME_INSTANCE_ID);
      expect(policy.candidateIdentitySha256).toBe(SHA_A);
      expect(policy.sourceCommit).toBe(SOURCE_COMMIT);
      expect(policy.sourceTree).toBe(SOURCE_TREE);
      expect(policy.binarySha256).toBe(SHA_D);
    },
    initializeSignerRegistry: async (policy) => {
      calls.push("initializeSignerRegistry");
      expect(policy.authorityRoot).toBe(input.roots.signerAuthorityRoot);
      expect(policy.runtimeInstanceId).toBe(RUNTIME_INSTANCE_ID);
      expect(policy.fencingAuthorityPublicKeySha256).toBe(SHA_D);
      return Object.freeze({}) as never;
    },
    currentProcessIdentity: () => {
      calls.push("currentProcessIdentity");
      return owner;
    },
    acquireSignerLease: async ({ fingerprint, owner: observedOwner }) => {
      calls.push("acquireSignerLease");
      expect(fingerprint).toBe(SHA_C);
      expect(observedOwner).toBe(owner);
      if (options.abortAfterLease === true) abortController.abort();
      return signerLease;
    },
    acquireActivationClaim: async ({ action, operationId, owner: observedOwner }) => {
      calls.push("acquireActivationClaim");
      expect(action).toBe(input.action);
      expect(operationId).toBe("d1a-test-start");
      expect(observedOwner).toBe(owner);
      return preparedActivation;
    },
    supervise: async (supervisorInput) => {
      calls.push("supervise");
      expect(supervisorInput.materialization).toBe(materialization);
      expect(supervisorInput.activation).toBe(preparedActivation);
      expect(supervisorInput.signerLease).toBe(signerLease);
      if (options.supervisorError !== undefined) throw options.supervisorError;
      return supervisorRun;
    },
    completeActivationClaim: async (handle, digest) => {
      calls.push("completeActivationClaim");
      expect(handle).toBe(consumedActivation);
      expect(digest).toMatch(/^[a-f0-9]{64}$/u);
      return activationCompletion;
    },
    releaseSignerLease: release,
  };
  return {
    input,
    operations,
    abortController,
    calls,
    materialization,
    preparedActivation,
    consumedActivation,
    signerLease,
    supervisorRun,
    activationCompletion,
    close,
    release,
  };
}

describe("D1A controller source candidate", () => {
  it("composes the exact local-one lifecycle and returns only an immutable nonauthorizing result", async () => {
    const fixture = operationFixture();
    const result = await runD1AControllerForTestOnly(fixture.input, fixture.operations);

    expect(fixture.calls).toEqual([
      "verifyProvisionReceipt",
      "materialize",
      "initializeActivationJournal",
      "initializeSignerRegistry",
      "currentProcessIdentity",
      "acquireSignerLease",
      "acquireActivationClaim",
      "supervise",
      "completeActivationClaim",
      "releaseSignerLease",
      "closeMaterialization",
    ]);
    expect(result.controller).toMatchObject({
      schemaVersion: 2,
      kind: "agng.aen.d1a.controller-closed-result.v2",
      status: "D1A_SUPERVISOR_SESSION_CLOSED_NONAUTHORIZING",
      action: "START",
      profile: "local-one",
      transactionAuthority: "DISABLED",
      publicNetworkAuthority: "NONE",
      realValueAuthority: "NONE",
      providerAuthority: "NONE",
      activationAuthority: "NONE",
      runtimeAcceptance: "NOT_AUDITED",
      cleanup: { signerLease: "RELEASED", materialization: "CLOSED" },
      runtimeBinding: {
        runtimeInstanceId: RUNTIME_INSTANCE_ID,
        chainId: "agng-aen-devnet-1",
        genesisTemplateSha256: SHA_A,
        genesisSha256: SHA_B,
        candidateIdentitySha256: SHA_A,
        sourceCommit: SOURCE_COMMIT,
        sourceTree: SOURCE_TREE,
        binarySha256: SHA_D,
        evidenceRootBindingSha256: SHA_A,
      },
    });
    expect(result.controller.transitions.map(({ to }) => to)).toEqual([
      "INPUT_VALIDATED",
      "PROVISION_RECEIPT_VERIFIED",
      "A2_MATERIALIZED",
      "CONTROL_REGISTRIES_READY",
      "SIGNER_LEASE_HELD",
      "ACTIVATION_CLAIM_PREPARED",
      "SUPERVISOR_SESSION_CLOSED",
      "ACTIVATION_CLAIM_COMPLETED",
      "SIGNER_LEASE_RELEASED",
      "MATERIALIZATION_CLOSED",
    ]);
    expect(result.controller.controllerRunIdentitySha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.controller.transitions)).toBe(true);
    expect(result.controller.transitions.every(Object.isFrozen)).toBe(true);
    expect(fixture.release).toHaveBeenCalledTimes(1);
    expect(fixture.close).toHaveBeenCalledTimes(1);
  });

  it("binds an explicit restart action through claim acquisition and the closed result", async () => {
    const fixture = operationFixture({ action: "RESTART" });
    const result = await runD1AControllerForTestOnly(fixture.input, fixture.operations);

    expect(result.controller.action).toBe("RESTART");
    expect(result.controller.activationCompletion.action).toBe("RESTART");
    expect(fixture.calls).toContain("acquireActivationClaim");
  });

  it("rejects authority widening and root overlap before invoking any operation", async () => {
    const authorityFixture = operationFixture();
    const widened = {
      ...authorityFixture.input,
      publicNetworkAuthority: "PUBLIC",
    } as unknown as RunD1AControllerInput;
    await expect(
      runD1AControllerForTestOnly(widened, authorityFixture.operations),
    ).rejects.toMatchObject({
      code: "AEN_D1A_CONTROLLER_INPUT_INVALID",
      lastState: "NOT_STARTED",
    });
    expect(authorityFixture.calls).toEqual([]);

    const overlapFixture = operationFixture();
    const overlapping = structuredClone(overlapFixture.input);
    Object.assign(overlapping.roots.evidenceRootPolicy, {
      runtimeRoot: `${overlapping.roots.evidenceRootPolicy.repositoryRoot}/evidence`,
    });
    Object.assign(overlapping, { signal: overlapFixture.abortController.signal });
    await expect(
      runD1AControllerForTestOnly(overlapping, overlapFixture.operations),
    ).rejects.toMatchObject({ code: "AEN_D1A_CONTROLLER_INPUT_INVALID" });
    expect(overlapFixture.calls).toEqual([]);

    const bindingFixture = operationFixture();
    const missingBinding = {
      ...bindingFixture.input,
      expectedEvidenceRootBindingSha256: undefined,
    } as unknown as RunD1AControllerInput;
    await expect(
      runD1AControllerForTestOnly(missingBinding, bindingFixture.operations),
    ).rejects.toMatchObject({ code: "AEN_D1A_CONTROLLER_INPUT_INVALID" });
    expect(bindingFixture.calls).toEqual([]);
  });

  it("rejects a provision receipt that is not bound to the materialized genesis", async () => {
    const fixture = operationFixture({ receipt: provisionReceipt({ genesisSha256: SHA_A }) });
    await expect(
      runD1AControllerForTestOnly(fixture.input, fixture.operations),
    ).rejects.toMatchObject({
      code: "AEN_D1A_CONTROLLER_OPERATION_FAILED",
      lastState: "PROVISION_RECEIPT_VERIFIED",
      activationClaimDisposition: "NOT_ACQUIRED",
      cleanup: { signerLease: "NOT_ACQUIRED", materialization: "CLOSED" },
    });
    expect(fixture.calls).toEqual([
      "verifyProvisionReceipt",
      "materialize",
      "closeMaterialization",
    ]);
  });

  it("releases the signer and closes captured evidence when abort wins before claim acquisition", async () => {
    const fixture = operationFixture({ abortAfterLease: true });
    await expect(
      runD1AControllerForTestOnly(fixture.input, fixture.operations),
    ).rejects.toMatchObject({
      code: "AEN_D1A_CONTROLLER_OPERATION_FAILED",
      lastState: "SIGNER_LEASE_HELD",
      activationClaimDisposition: "NOT_ACQUIRED",
      cleanup: { signerLease: "RELEASED", materialization: "CLOSED" },
    });
    expect(fixture.calls).not.toContain("acquireActivationClaim");
    expect(fixture.release).toHaveBeenCalledTimes(1);
    expect(fixture.close).toHaveBeenCalledTimes(1);
  });

  it("preserves an acquired claim for manual reconciliation and redacts an operational failure", async () => {
    const fixture = operationFixture({
      supervisorError: new Error("sensitive-private-root-and-runtime-detail"),
    });
    let observed: unknown;
    try {
      await runD1AControllerForTestOnly(fixture.input, fixture.operations);
    } catch (error) {
      observed = error;
    }
    expect(observed).toBeInstanceOf(D1AControllerError);
    expect(observed).toMatchObject({
      code: "AEN_D1A_CONTROLLER_OPERATION_FAILED",
      lastState: "ACTIVATION_CLAIM_PREPARED",
      activationClaimDisposition: "PRESERVED_FOR_EXACT_MANUAL_RECONCILIATION",
      cleanup: { signerLease: "RELEASED", materialization: "CLOSED" },
      activationAuthority: "NONE",
    });
    expect((observed as Error).message).not.toContain("sensitive-private-root");
    expect(Object.isFrozen(observed)).toBe(true);
    expect(fixture.release).toHaveBeenCalledTimes(1);
    expect(fixture.close).toHaveBeenCalledTimes(1);
  });

  it("still closes the materialization once when signer cleanup itself fails", async () => {
    const fixture = operationFixture({
      supervisorError: new Error("supervisor stopped"),
      releaseError: new Error("lease release failed"),
    });
    await expect(
      runD1AControllerForTestOnly(fixture.input, fixture.operations),
    ).rejects.toMatchObject({
      code: "AEN_D1A_CONTROLLER_CLEANUP_FAILED",
      activationClaimDisposition: "PRESERVED_FOR_EXACT_MANUAL_RECONCILIATION",
      cleanup: { signerLease: "RELEASE_FAILED", materialization: "CLOSED" },
    });
    expect(fixture.release).toHaveBeenCalledTimes(1);
    expect(fixture.close).toHaveBeenCalledTimes(1);
  });
});
