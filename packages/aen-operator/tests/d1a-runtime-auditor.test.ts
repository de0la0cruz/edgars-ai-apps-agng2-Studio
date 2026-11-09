import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import * as packageExports from "../src/index.js";
import { auditD1ARuntimeEvidence, D1ARuntimeAuditError } from "../src/d1a-runtime-auditor.js";
import { completedSignerRecoveryMaintenanceDigestForAudit } from "../src/signer-lease.js";

const CONTROLLER_COMPLETION_DOMAIN = "AGNG_AEN_D1A_CONTROLLER_SUPERVISOR_COMPLETION_V2\0";
const ROUTE_PROBE_RECEIPT_DOMAIN = "AGNG_AEN_D1A_STRICT_LOOPBACK_RPC_ROUTE_RECEIPT_V1\0";
const LISTENER_INVENTORY_RECEIPT_DOMAIN = "AGNG_AEN_D1A_PROCESS_LISTENER_INVENTORY_RECEIPT_V3\0";
const FINALIZED_PROGRESS_RECEIPT_DOMAIN = "AGNG_AEN_D1A_STRICT_LOOPBACK_FINALITY_RECEIPT_V1\0";
const RPC_RUNTIME_BINDING_DOMAIN = "AGNG_AEN_D1A_STRICT_LOOPBACK_RPC_RUNTIME_BINDING_V1\0";
const RPC_PROBE_DOMAIN = "AGNG_AEN_D1A_STRICT_LOOPBACK_RPC_PROBE_V1\0";
const RESTART_CONTINUITY_RECEIPT_DOMAIN = "AGNG_AEN_D1A_RESTART_CONTINUITY_RECEIPT_V1\0";
const BACKUP_RECEIPT_DOMAIN = "AGNG_AEN_D1A_COHERENT_BACKUP_RECEIPT_V1\0";
const RESTORE_RECEIPT_DOMAIN = "AGNG_AEN_D1A_OFFLINE_RESTORE_RECEIPT_V1\0";

function sha(character: string): string {
  return character.repeat(64);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)))
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function controllerTransitions() {
  const states = [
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
  ];
  return states.map((to, index) => ({
    sequence: index + 1,
    from: index === 0 ? "NOT_STARTED" : states[index - 1]!,
    to,
  }));
}

function rawControllerFixture(
  action: "START" | "RESTART",
  processIdentitySha256: string,
  childPid: number,
  stoppedAt: ReturnType<typeof checkpoint>,
) {
  const binding = bindingFixture();
  const capsuleSha256 = action === "START" ? sha("1") : sha("2");
  const activationNonceSha256 = action === "START" ? sha("3") : sha("4");
  const stoppedMessage = {
    schemaVersion: "agng-aen-d1a-stopped-checkpoint-v1",
    kind: "agng.aen.d1a.stopped-checkpoint.v1",
    status: "STOPPED_DURABLE_CHECKPOINT_NONAUTHORIZING",
    processPid: childPid,
    processIdentitySha256,
    activationNonceSha256,
    capsuleSha256,
    runtimeInstanceId: binding.runtimeInstanceId,
    chainId: binding.chainId,
    genesisSha256: binding.genesisSha256,
    genesisAppHashSha256: binding.genesisAppHashSha256,
    consensusPublicKeyFingerprintSha256: binding.consensusPublicKeyFingerprintSha256,
    checkpoint: structuredClone(stoppedAt),
    signingHrs: { height: stoppedAt.height, round: 0, step: 3 },
    transactionAuthority: "DISABLED",
    stoppedEvidenceAuthority: "NONE",
    activationAuthority: "NONE",
  };
  const stoppedBytes = JSON.stringify(stoppedMessage);
  return {
    schemaVersion: 2,
    kind: "agng.aen.d1a.controller-closed-result.v2",
    status: "D1A_SUPERVISOR_SESSION_CLOSED_NONAUTHORIZING",
    action,
    profile: "local-one",
    transactionAuthority: "DISABLED",
    publicNetworkAuthority: "NONE",
    realValueAuthority: "NONE",
    providerAuthority: "NONE",
    activationAuthority: "NONE",
    runtimeAcceptance: "NOT_AUDITED",
    runtimeBinding: binding,
    controllerRunIdentitySha256: sha("0"),
    liveObservationTranscriptSha256: sha("0"),
    supervisorReceipt: {
      schemaVersion: 2,
      kind: "agng.aen.d1a.inherited-supervisor-closed-receipt.v2",
      status: "CLOSED_PRIVATE_FD_SESSION_AFTER_REQUESTED_STOP_NONAUTHORIZING",
      capsuleSha256,
      activationNonceSha256,
      completedSigningOperations: 4,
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
      processExecutableReceiptSha256: action === "START" ? sha("5") : sha("6"),
      processIdentitySha256,
      stoppedCheckpoint: {
        ...stoppedMessage,
        canonicalMessageSha256: digest(stoppedBytes),
        canonicalMessageBytes: Buffer.byteLength(stoppedBytes),
        observedAfterStopRequest: true,
        observedBeforeChildClose: true,
      },
      signingGateStop: {
        kind: "STOP_DRAINED",
        phase: "IDLE",
        activeSequence: null,
      },
      activationAuthority: "NONE",
    },
    activationCompletion: {
      schemaVersion: 1,
      kind: "agng.aen.activation-claim-completion.v1",
      status: "ACTIVATION_LIFECYCLE_CLAIM_COMPLETED_NON_AUTHORIZING",
      claimId: action === "START" ? "initial-claim-0001" : "restart-claim-0001",
      operationId: action === "START" ? "initial-start" : "retained-restart",
      action,
      completionReceiptSha256: sha("0"),
      finalRecordSha256: action === "START" ? sha("7") : sha("8"),
      activationAuthority: "NONE",
    },
    transitions: controllerTransitions(),
    cleanup: { signerLease: "RELEASED", materialization: "CLOSED" },
  };
}

type ControllerFixture = ReturnType<typeof rawControllerFixture>;

function sealStoppedCheckpoint(controller: ControllerFixture): void {
  const stopped = controller.supervisorReceipt.stoppedCheckpoint;
  const {
    canonicalMessageSha256: _canonicalMessageSha256,
    canonicalMessageBytes: _canonicalMessageBytes,
    observedAfterStopRequest: _observedAfterStopRequest,
    observedBeforeChildClose: _observedBeforeChildClose,
    ...message
  } = stopped;
  void _canonicalMessageSha256;
  void _canonicalMessageBytes;
  void _observedAfterStopRequest;
  void _observedBeforeChildClose;
  const bytes = JSON.stringify(message);
  stopped.canonicalMessageSha256 = digest(bytes);
  stopped.canonicalMessageBytes = Buffer.byteLength(bytes);
}

function sealController(controller: ControllerFixture): void {
  controller.activationCompletion.completionReceiptSha256 = digest(
    `${CONTROLLER_COMPLETION_DOMAIN}${canonicalJson(controller.supervisorReceipt)}`,
  );
  controller.controllerRunIdentitySha256 = digest(
    canonicalJson({
      action: controller.action,
      profile: controller.profile,
      runtimeBinding: controller.runtimeBinding,
      liveObservationTranscriptSha256: controller.liveObservationTranscriptSha256,
      supervisorReceipt: controller.supervisorReceipt,
      activationCompletion: controller.activationCompletion,
      transitions: controller.transitions,
    }),
  );
}

function controllerFixture(
  action: "START" | "RESTART",
  processIdentitySha256: string,
  childPid: number,
  stoppedAt: ReturnType<typeof checkpoint>,
): ControllerFixture {
  const controller = rawControllerFixture(action, processIdentitySha256, childPid, stoppedAt);
  sealController(controller);
  return controller;
}

function bindingFixture() {
  return {
    profile: "local-one",
    chainId: "agng-aen-devnet-1",
    runtimeInstanceId: sha("a"),
    genesisTemplateSha256: sha("b"),
    genesisSha256: sha("c"),
    genesisAppHashSha256: sha("9"),
    consensusPublicKeyFingerprintSha256: sha("d"),
    candidateIdentitySha256: sha("e"),
    sourceCommit: "1".repeat(40),
    sourceTree: "2".repeat(40),
    binarySha256: sha("f"),
    twoBuildReceiptSha256: sha("0"),
    binarySbomSha256: sha("1"),
    releaseSecurityClosureSha256: sha("2"),
    evidenceRootBindingSha256: sha("3"),
    completeInventorySha256: sha("4"),
    materializationIdentitySha256: sha("5"),
    rpcRouteFingerprintSha256: sha("6"),
    targetPlatform: "darwin/arm64",
    composition: "COMETBFT_ONLY_ABCI_BOOTSTRAP",
    cometbftVersion: "v1.0.1",
    cgoEnabled: false,
  };
}

function sealReceipt<T extends { receiptSha256: string }>(domain: string, receipt: T): void {
  const body = Object.fromEntries(
    Object.entries(receipt).filter(([key]) => key !== "receiptSha256"),
  );
  receipt.receiptSha256 = digest(`${domain}${canonicalJson(body)}`);
}

function liveObservationTranscriptSha256(receipts: readonly string[]): string {
  const hash = createHash("sha256");
  for (const value of ["AGNG_AEN_D1A_FIXED_LIVE_OBSERVATION_V2\0", ...receipts]) {
    const body = Buffer.from(value, "utf8");
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(body.byteLength));
    hash.update(length);
    hash.update(body);
  }
  return hash.digest("hex");
}

function sealObservedSession(session: {
  controller: ControllerFixture;
  listenerInventoryBefore: { observationInvocationSha256: string; receiptSha256: string };
  routes: { receiptSha256: string };
  finality: { receiptSha256: string };
  listenerInventoryAfter: { observationInvocationSha256: string; receiptSha256: string };
}): void {
  session.controller.liveObservationTranscriptSha256 = liveObservationTranscriptSha256([
    session.listenerInventoryBefore.observationInvocationSha256,
    session.listenerInventoryBefore.receiptSha256,
    session.routes.receiptSha256,
    session.finality.receiptSha256,
    session.listenerInventoryAfter.observationInvocationSha256,
    session.listenerInventoryAfter.receiptSha256,
  ]);
  sealController(session.controller);
}

function checkpoint(height: number, blockCharacter: string, appCharacter: string) {
  return { height, blockHashSha256: sha(blockCharacter), appHashSha256: sha(appCharacter) };
}

function listenerFixture(
  processIdentitySha256: string,
  processPid: number,
  height: number,
  invocationCharacter: string,
) {
  const observationInvocationSha256 = sha(invocationCharacter);
  const receipt = {
    schemaVersion: 3,
    kind: "agng.aen.d1a.process-listener-inventory.v3",
    evidenceClass: "ACTUAL_PROCESS_SOCKET_FD_INVENTORY",
    receiptSha256: sha("0"),
    processPid,
    processIdentitySha256,
    observationInvocationSha256,
    nativeInventorySha256: digest(`native-inventory:${observationInvocationSha256}`),
    allProcessSocketFileDescriptorsAccountedFor: true,
    allInternetSocketFileDescriptorsAccountedFor: true,
    stableNativeInventoryPasses: 2,
    wildcardOrNonLoopbackListenerCount: 0,
    observedAtFinalizedHeight: height,
    listeners: [
      {
        role: "COMET_P2P",
        fd: 11,
        transport: "TCP",
        addressFamily: "IPv4",
        host: "127.0.0.1",
        port: 27_656,
      },
      {
        role: "COMET_RPC",
        fd: 12,
        transport: "TCP",
        addressFamily: "IPv4",
        host: "127.0.0.1",
        port: 27_657,
      },
    ],
    networkAuthority: "LOOPBACK_ONLY",
  };
  sealReceipt(LISTENER_INVENTORY_RECEIPT_DOMAIN, receipt);
  return receipt;
}

function finalityFixture(
  processIdentitySha256: string,
  processPid: number,
  first: ReturnType<typeof checkpoint>,
  last: ReturnType<typeof checkpoint>,
) {
  const binding = bindingFixture();
  const checkpoints = [structuredClone(first), structuredClone(last)];
  const receipt = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.strict-loopback-finality-receipt.v1",
    evidenceClass: "ACTUAL_FIXED_LOOPBACK_FINALIZED_EMPTY_BLOCK_READBACK",
    receiptSha256: sha("0"),
    runtimeBinding: binding,
    runtimeBindingSha256: digest(`${RPC_RUNTIME_BINDING_DOMAIN}${canonicalJson(binding)}`),
    processIdentity: { pid: processPid, processIdentitySha256 },
    endpoint: { scheme: "http", host: "127.0.0.1", port: 27_657 },
    sourceRoutes: ["blockchain", "block_results"],
    first,
    last,
    checkpoints,
    consecutiveFinalizedBlocks: 2,
    allObservedBlocksEmptyOrSystemOnly: true,
    observedUserTransactionCount: 0,
    rawResponseRetained: false,
    transactionAuthority: "DISABLED",
    publicNetworkAuthority: "NONE",
    providerAuthority: "NONE",
    realValueAuthority: "NONE",
  };
  sealReceipt(FINALIZED_PROGRESS_RECEIPT_DOMAIN, receipt);
  return receipt;
}

function routeFixture(processIdentitySha256: string, processPid: number, height: number) {
  const binding = bindingFixture();
  const probe = (name: string, path: string) =>
    digest(`${RPC_PROBE_DOMAIN}${canonicalJson({ method: "GET", name, path })}`);
  const receipt = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.strict-loopback-rpc-route-receipt.v1",
    evidenceClass: "ACTUAL_FIXED_LOOPBACK_COMETBFT_V1_0_1_RPC_OBSERVATION",
    receiptSha256: sha("0"),
    runtimeBinding: binding,
    runtimeBindingSha256: digest(`${RPC_RUNTIME_BINDING_DOMAIN}${canonicalJson(binding)}`),
    processIdentity: { pid: processPid, processIdentitySha256 },
    endpoint: { scheme: "http", host: "127.0.0.1", port: 27_657 },
    transportPolicy: "DIRECT_NUMERIC_IPV4_NO_PROXY_NO_REDIRECT_FIXED_ROUTES_BOUNDED",
    observedAtFinalizedHeight: height,
    rpcRouteFingerprintSha256: bindingFixture().rpcRouteFingerprintSha256,
    transactionRoutes: [
      {
        name: "check_tx",
        method: "GET",
        classification: "TRANSACTION_INGRESS_REJECTED_BY_APPLICATION",
        probeResult: "TRANSACTION_REJECTED",
        httpStatus: 200,
        requestProbeSha256: probe("check_tx", "/check_tx?tx=0x00"),
      },
      {
        name: "broadcast_tx_commit",
        method: "GET",
        classification: "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL",
        probeResult: "TRANSACTION_REJECTED",
        httpStatus: 500,
        requestProbeSha256: probe("broadcast_tx_commit", "/broadcast_tx_commit?tx=0x00"),
      },
      {
        name: "broadcast_tx_sync",
        method: "GET",
        classification: "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL",
        probeResult: "TRANSACTION_REJECTED",
        httpStatus: 500,
        requestProbeSha256: probe("broadcast_tx_sync", "/broadcast_tx_sync?tx=0x00"),
      },
      {
        name: "broadcast_tx_async",
        method: "GET",
        classification: "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL",
        probeResult: "TRANSACTION_REJECTED",
        httpStatus: 500,
        requestProbeSha256: probe("broadcast_tx_async", "/broadcast_tx_async?tx=0x00"),
      },
    ],
    broadcastEvidence: {
      name: "broadcast_evidence",
      method: "GET",
      classification: "CONSENSUS_EVIDENCE_INGRESS_PRESENT_NON_TRANSACTION",
      probeResult: "PRESENT_NON_TRANSACTION_CONSENSUS_EVIDENCE",
      httpStatus: 500,
      requestProbeSha256: probe("broadcast_evidence", "/broadcast_evidence"),
    },
    absentUnsafeOrAdminRoutes: ["dial_seeds", "dial_peers", "unsafe_flush_mempool"],
    rawResponseRetained: false,
    transactionAuthority: "DISABLED",
    publicNetworkAuthority: "NONE",
    providerAuthority: "NONE",
    realValueAuthority: "NONE",
  };
  sealReceipt(ROUTE_PROBE_RECEIPT_DOMAIN, receipt);
  return receipt;
}

function recoveryMaintenanceFixture(packet: {
  readonly binding: ReturnType<typeof bindingFixture>;
  readonly restartSession: { readonly controller: ReturnType<typeof controllerFixture> };
  readonly restartContinuity: { readonly receiptSha256: string };
  readonly backup: { readonly receiptSha256: string };
  readonly restore: {
    readonly receiptSha256: string;
    readonly originalSignerFence: { readonly receiptSha256: string };
  };
}) {
  const record = {
    version: 1,
    kind: "agng.aen.signer-recovery-maintenance.v1",
    registryId: "runtime-audit-registry",
    runtimeInstanceId: packet.binding.runtimeInstanceId,
    chainId: packet.binding.chainId,
    genesisSha256: packet.binding.genesisSha256,
    maintenanceId: "runtime-audit-maintenance",
    operationId: "runtime-audit-maintenance-enter",
    fingerprint: packet.binding.consensusPublicKeyFingerprintSha256,
    priorLeaseId: "runtime-audit-prior-lease",
    owner: {
      hostId: "runtime-audit-host",
      pid: 7002,
      processStartId: "runtime-audit-process",
    },
    cleanStopReceiptSha256:
      packet.restartSession.controller.supervisorReceipt.stoppedCheckpoint.canonicalMessageSha256,
    controllerCompletionReceiptSha256:
      packet.restartSession.controller.activationCompletion.completionReceiptSha256,
    enterJournalSequence: 2,
    enterPreviousEntrySha256: sha("a"),
    previousMaintenanceRecordSha256: null,
    authority: "NONE",
    activatedAt: "2026-08-05T18:35:00.000Z",
    status: "COMPLETED",
    activatedRecordSha256: sha("b"),
    completionOperationId: "runtime-audit-maintenance-complete",
    completionJournalSequence: 3,
    completionPreviousEntrySha256: sha("c"),
    receipts: {
      backupReceiptSha256: packet.backup.receiptSha256,
      restoreReceiptSha256: packet.restore.receiptSha256,
      fencingReceiptSha256: packet.restore.originalSignerFence.receiptSha256,
      evidenceReceiptSha256: packet.restartContinuity.receiptSha256,
    },
    completedAt: "2026-08-05T18:36:00.000Z",
    recordSha256: sha("0"),
  };
  const recordSha256 = completedSignerRecoveryMaintenanceDigestForAudit(record);
  if (recordSha256 === undefined) throw new Error("runtime-audit recovery fixture is invalid");
  return {
    source: "DURABLE_SIGNER_REGISTRY_COMPLETED_RECORD" as const,
    record: { ...record, recordSha256 },
  };
}

function packetFixture() {
  const binding = bindingFixture();
  const initialProcess = sha("6");
  const restartProcess = sha("7");
  const initialFirst = checkpoint(1, "8", "9");
  const retained = checkpoint(2, "a", "b");
  const restartLast = checkpoint(3, "c", "d");
  const packet = {
    schemaVersion: 3,
    kind: "agng.aen.d1a.runtime-audit-packet.v3",
    evidenceState: "D1A_DEPLOYED_AUDIT_PENDING_ONLY",
    sameEffectiveOwnerBoundary: "TRUSTED_SAME_EFFECTIVE_UID_NOT_PRIVILEGE_SEPARATION",
    binding: structuredClone(binding),
    authorities: {
      transactionAuthority: "DISABLED",
      activationAuthority: "NONE",
      signerAuthority: "NONE",
      externalSignerAuthority: "NONE",
      providerAuthority: "NONE",
      publicNetworkAuthority: "NONE",
      realValueAuthority: "NONE",
    },
    initialSession: {
      binding: structuredClone(binding),
      controller: controllerFixture("START", initialProcess, 7001, retained),
      listenerInventoryBefore: listenerFixture(initialProcess, 7001, 1, "1"),
      routes: routeFixture(initialProcess, 7001, 2),
      finality: finalityFixture(initialProcess, 7001, initialFirst, retained),
      listenerInventoryAfter: listenerFixture(initialProcess, 7001, 2, "2"),
    },
    restartSession: {
      binding: structuredClone(binding),
      controller: controllerFixture("RESTART", restartProcess, 7002, restartLast),
      listenerInventoryBefore: listenerFixture(restartProcess, 7002, 2, "3"),
      routes: routeFixture(restartProcess, 7002, 3),
      finality: finalityFixture(restartProcess, 7002, structuredClone(retained), restartLast),
      listenerInventoryAfter: listenerFixture(restartProcess, 7002, 3, "4"),
    },
    restartContinuity: {
      schemaVersion: 1,
      kind: "agng.aen.d1a.restart-continuity.v1",
      evidenceClass: "ACTUAL_RETAINED_STATE_READBACK_AFTER_RESTART",
      receiptSha256: sha("0"),
      preRestartCheckpoint: structuredClone(retained),
      postRestartReadbackCheckpoint: structuredClone(retained),
      postRestartProcessIdentitySha256: restartProcess,
      preRestartSupervisorReceiptSha256: sha("0"),
      retainedStateReopened: true,
    },
    backup: {
      schemaVersion: 1,
      kind: "agng.aen.d1a.coherent-backup-receipt.v1",
      evidenceClass: "EXECUTED_STOPPED_COHERENT_BACKUP",
      binding: structuredClone(binding),
      receiptSha256: sha("e"),
      sourceProcessIdentitySha256: restartProcess,
      sourceRuntimeRootIdentitySha256: sha("f"),
      sourceCheckpoint: structuredClone(restartLast),
      signingPosition: { height: 3, round: 0, step: 3 },
      stateArtifact: {
        kind: "STATE_BACKUP",
        sha256: sha("1"),
        bytes: 10_000,
        validatorKeyMaterialIncluded: false,
        signerAuthorityRegistryIncluded: false,
        signerNonceAuthorityIncluded: false,
        signingCapable: false,
      },
      validatorKeyArtifact: {
        kind: "ENCRYPTED_VALIDATOR_KEY_BACKUP",
        ciphertextSha256: sha("2"),
        bytes: 512,
        encryptionProfile: "AGE_X25519",
        stateMaterialIncluded: false,
        signerAuthorityRegistryIncluded: false,
        signerNonceAuthorityIncluded: false,
        signingCapable: false,
      },
      signerAuthority: "NONE",
    },
    restore: {
      schemaVersion: 1,
      kind: "agng.aen.d1a.offline-restore-rehearsal-receipt.v1",
      evidenceClass: "EXECUTED_OFFLINE_NON_SIGNING_RESTORE_REHEARSAL",
      binding: structuredClone(binding),
      receiptSha256: sha("3"),
      restoredRuntimeRootIdentitySha256: sha("0"),
      restoredStateArtifactSha256: sha("1"),
      restoredValidatorKeyCiphertextSha256: sha("2"),
      restoredCheckpoint: structuredClone(restartLast),
      restoredSigningPosition: { height: 3, round: 0, step: 3 },
      networkEnabled: false,
      signingEnabled: false,
      transactionIngressEnabled: false,
      snapshotChecksumVerified: true,
      stateReadbackMatched: true,
      encryptedValidatorKeyDecryptabilityVerified: true,
      validatorKeyPlaintextEmitted: false,
      originalSignerFence: {
        status: "ORIGINAL_SIGNER_HALTED_AND_POSITIVELY_FENCED",
        receiptSha256: sha("4"),
      },
      concurrentConsensusKeyUseObserved: false,
      signerAuthority: "NONE",
      providerAuthority: "NONE",
      realValueAuthority: "NONE",
    },
  };
  sealObservedSession(packet.initialSession);
  sealObservedSession(packet.restartSession);
  packet.restartContinuity.preRestartSupervisorReceiptSha256 =
    packet.initialSession.controller.activationCompletion.completionReceiptSha256;
  sealReceipt(RESTART_CONTINUITY_RECEIPT_DOMAIN, packet.restartContinuity);
  sealReceipt(BACKUP_RECEIPT_DOMAIN, packet.backup);
  sealReceipt(RESTORE_RECEIPT_DOMAIN, packet.restore);
  return {
    ...packet,
    recoveryMaintenance: recoveryMaintenanceFixture(packet),
  };
}

type PacketFixture = ReturnType<typeof packetFixture>;

function expectFailure(packet: unknown, code?: string): void {
  let observed: unknown;
  try {
    auditD1ARuntimeEvidence(bindingFixture(), packet);
  } catch (error) {
    observed = error;
  }
  expect(observed).toBeInstanceOf(D1ARuntimeAuditError);
  if (code !== undefined) expect(observed).toMatchObject({ code });
}

describe("D1A runtime auditor source milestone", () => {
  it("returns a deterministic immutable result carrying no acceptance or authority", () => {
    const first = auditD1ARuntimeEvidence(bindingFixture(), packetFixture());
    const second = auditD1ARuntimeEvidence(bindingFixture(), packetFixture());

    expect(first).toEqual(second);
    expect(first).toMatchObject({
      schemaVersion: 3,
      kind: "agng.aen.d1a.runtime-audit-consistency-result.v3",
      status: "EVIDENCE_PACKET_CONSISTENCY_CHECKED_NONAUTHORIZING",
      evidenceState: "D1A_DEPLOYED_AUDIT_PENDING_ONLY",
      runtimeAcceptance: "NOT_CLAIMED",
      d1Acceptance: "NOT_CLAIMED",
      sameEffectiveOwnerBoundary: "TRUSTED_SAME_EFFECTIVE_UID_NOT_PRIVILEGE_SEPARATION",
      transactionAuthority: "DISABLED",
      activationAuthority: "NONE",
      signerAuthority: "NONE",
      providerAuthority: "NONE",
      publicNetworkAuthority: "NONE",
      realValueAuthority: "NONE",
    });
    expect(first.bindingSha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(first.evidencePacketSha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.checks)).toBe(true);
  });

  it("rejects unknown fields and every attempted authority widening", () => {
    const legacyV1 = packetFixture();
    legacyV1.schemaVersion = 1;
    legacyV1.kind = "agng.aen.d1a.runtime-audit-packet.v1";
    expectFailure(legacyV1, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const unknownField = packetFixture();
    Object.assign(unknownField, { privateRuntimePath: "/sensitive/forbidden" });
    expectFailure(unknownField, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    for (const authority of [
      "signerAuthority",
      "externalSignerAuthority",
      "providerAuthority",
      "publicNetworkAuthority",
      "realValueAuthority",
    ] as const) {
      const packet = packetFixture();
      packet.authorities[authority] = "GRANTED";
      expectFailure(packet, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");
    }
  });

  it("rejects chain, genesis, build, and evidence-root substitution", () => {
    const mutations: ((packet: PacketFixture) => void)[] = [
      (packet) => {
        packet.restartSession.binding.binarySha256 = sha("9");
      },
      (packet) => {
        packet.restartSession.binding.genesisAppHashSha256 = sha("8");
      },
      (packet) => {
        packet.backup.binding.genesisSha256 = sha("9");
      },
      (packet) => {
        packet.restore.binding.sourceCommit = "9".repeat(40);
      },
      (packet) => {
        packet.initialSession.binding.releaseSecurityClosureSha256 = sha("9");
      },
      (packet) => {
        packet.binding.evidenceRootBindingSha256 = sha("9");
      },
      (packet) => {
        packet.initialSession.controller.runtimeBinding.binarySha256 = sha("9");
        sealController(packet.initialSession.controller);
      },
    ];
    for (const mutate of mutations) {
      const packet = packetFixture();
      mutate(packet);
      expectFailure(packet, "AEN_D1A_RUNTIME_AUDIT_BINDING_MISMATCH");
    }
  });

  it("rejects forged controller order, action, digest, and process linkage", () => {
    const order = packetFixture();
    order.initialSession.controller.transitions[4]!.sequence = 99;
    sealController(order.initialSession.controller);
    expectFailure(order, "AEN_D1A_RUNTIME_AUDIT_CONTROLLER_INVALID");

    const action = packetFixture();
    action.restartSession.controller.activationCompletion.action = "START";
    sealController(action.restartSession.controller);
    expectFailure(action, "AEN_D1A_RUNTIME_AUDIT_CONTROLLER_INVALID");

    const digestForgery = packetFixture();
    digestForgery.initialSession.controller.controllerRunIdentitySha256 = sha("9");
    expectFailure(digestForgery, "AEN_D1A_RUNTIME_AUDIT_CONTROLLER_INVALID");

    const processSubstitution = packetFixture();
    processSubstitution.initialSession.controller.supervisorReceipt.processIdentitySha256 =
      sha("9");
    sealController(processSubstitution.initialSession.controller);
    expectFailure(processSubstitution, "AEN_D1A_RUNTIME_AUDIT_CONTROLLER_INVALID");

    const stoppedDigest = packetFixture();
    stoppedDigest.initialSession.controller.supervisorReceipt.stoppedCheckpoint.canonicalMessageSha256 =
      sha("9");
    sealController(stoppedDigest.initialSession.controller);
    expectFailure(stoppedDigest, "AEN_D1A_RUNTIME_AUDIT_CONTROLLER_INVALID");

    const stoppedRuntimeReplay = packetFixture();
    stoppedRuntimeReplay.restartSession.controller.supervisorReceipt.stoppedCheckpoint.runtimeInstanceId =
      sha("9");
    sealStoppedCheckpoint(stoppedRuntimeReplay.restartSession.controller);
    sealController(stoppedRuntimeReplay.restartSession.controller);
    expectFailure(stoppedRuntimeReplay, "AEN_D1A_RUNTIME_AUDIT_CONTROLLER_INVALID");

    const stoppedGenesisAppReplay = packetFixture();
    stoppedGenesisAppReplay.initialSession.controller.supervisorReceipt.stoppedCheckpoint.genesisAppHashSha256 =
      sha("8");
    sealStoppedCheckpoint(stoppedGenesisAppReplay.initialSession.controller);
    sealController(stoppedGenesisAppReplay.initialSession.controller);
    expectFailure(stoppedGenesisAppReplay, "AEN_D1A_RUNTIME_AUDIT_CONTROLLER_INVALID");
  });

  it("rejects wildcard, extra, incomplete, duplicate, or wrong-process listener evidence", () => {
    const wildcard = packetFixture();
    wildcard.initialSession.listenerInventoryBefore.listeners[0]!.host = "0.0.0.0";
    expectFailure(wildcard, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const incomplete = packetFixture();
    incomplete.initialSession.listenerInventoryBefore.allInternetSocketFileDescriptorsAccountedFor = false;
    expectFailure(incomplete, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const extra = packetFixture();
    extra.restartSession.listenerInventoryAfter.listeners.push({
      ...extra.restartSession.listenerInventoryAfter.listeners[1]!,
      fd: 13,
    });
    expectFailure(extra, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const duplicateFd = packetFixture();
    duplicateFd.restartSession.listenerInventoryAfter.listeners[1]!.fd = 11;
    sealReceipt(
      LISTENER_INVENTORY_RECEIPT_DOMAIN,
      duplicateFd.restartSession.listenerInventoryAfter,
    );
    expectFailure(duplicateFd, "AEN_D1A_RUNTIME_AUDIT_LISTENER_CONFINEMENT_FAILED");

    const wrongProcess = packetFixture();
    wrongProcess.restartSession.listenerInventoryBefore.processPid = 9999;
    sealReceipt(
      LISTENER_INVENTORY_RECEIPT_DOMAIN,
      wrongProcess.restartSession.listenerInventoryBefore,
    );
    expectFailure(wrongProcess, "AEN_D1A_RUNTIME_AUDIT_LISTENER_CONFINEMENT_FAILED");

    const digestForgery = packetFixture();
    digestForgery.initialSession.listenerInventoryBefore.receiptSha256 = sha("9");
    expectFailure(digestForgery, "AEN_D1A_RUNTIME_AUDIT_LISTENER_CONFINEMENT_FAILED");

    const relabeledNativeObservation = packetFixture();
    relabeledNativeObservation.restartSession.listenerInventoryAfter = {
      ...structuredClone(relabeledNativeObservation.restartSession.listenerInventoryBefore),
      observedAtFinalizedHeight: relabeledNativeObservation.restartSession.finality.last.height,
    };
    sealReceipt(
      LISTENER_INVENTORY_RECEIPT_DOMAIN,
      relabeledNativeObservation.restartSession.listenerInventoryAfter,
    );
    sealObservedSession(relabeledNativeObservation.restartSession);
    expectFailure(relabeledNativeObservation, "AEN_D1A_RUNTIME_AUDIT_LISTENER_CONFINEMENT_FAILED");

    const fdDrift = packetFixture();
    fdDrift.initialSession.listenerInventoryAfter.listeners[0]!.fd = 14;
    sealReceipt(LISTENER_INVENTORY_RECEIPT_DOMAIN, fdDrift.initialSession.listenerInventoryAfter);
    expectFailure(fdDrift, "AEN_D1A_RUNTIME_AUDIT_LISTENER_CONFINEMENT_FAILED");
  });

  it("rejects route-probe tampering, misclassification, absence drift, and process substitution", () => {
    const tamperedReceipt = packetFixture();
    tamperedReceipt.initialSession.routes.receiptSha256 = sha("9");
    expectFailure(tamperedReceipt, "AEN_D1A_RUNTIME_AUDIT_ROUTE_BEHAVIOR_FAILED");

    const transactionMisclassification = packetFixture();
    transactionMisclassification.initialSession.routes.transactionRoutes[0]!.classification =
      "READ_ONLY";
    expectFailure(transactionMisclassification, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const evidenceMisclassification = packetFixture();
    evidenceMisclassification.restartSession.routes.broadcastEvidence.classification =
      "TRANSACTION_INGRESS_REJECTED_BY_APPLICATION";
    expectFailure(evidenceMisclassification, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const missingUnsafeAbsence = packetFixture();
    missingUnsafeAbsence.restartSession.routes.absentUnsafeOrAdminRoutes.pop();
    expectFailure(missingUnsafeAbsence, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const wrongProcess = packetFixture();
    wrongProcess.restartSession.routes.processIdentity.pid = 9999;
    sealReceipt(ROUTE_PROBE_RECEIPT_DOMAIN, wrongProcess.restartSession.routes);
    expectFailure(wrongProcess, "AEN_D1A_RUNTIME_AUDIT_ROUTE_BEHAVIOR_FAILED");

    const probeDigest = packetFixture();
    probeDigest.restartSession.routes.transactionRoutes[2]!.requestProbeSha256 = sha("9");
    sealReceipt(ROUTE_PROBE_RECEIPT_DOMAIN, probeDigest.restartSession.routes);
    expectFailure(probeDigest, "AEN_D1A_RUNTIME_AUDIT_ROUTE_BEHAVIOR_FAILED");

    const routeOrder = packetFixture();
    routeOrder.initialSession.routes.transactionRoutes.reverse();
    expectFailure(routeOrder, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const routeHeight = packetFixture();
    routeHeight.initialSession.routes.observedAtFinalizedHeight = 1;
    sealReceipt(ROUTE_PROBE_RECEIPT_DOMAIN, routeHeight.initialSession.routes);
    expectFailure(routeHeight, "AEN_D1A_RUNTIME_AUDIT_ROUTE_BEHAVIOR_FAILED");
  });

  it("rejects strict RPC runtime-binding body and digest substitution", () => {
    const routeBody = packetFixture();
    routeBody.initialSession.routes.runtimeBinding.binarySha256 = sha("9");
    routeBody.initialSession.routes.runtimeBindingSha256 = digest(
      `${RPC_RUNTIME_BINDING_DOMAIN}${canonicalJson(routeBody.initialSession.routes.runtimeBinding)}`,
    );
    sealReceipt(ROUTE_PROBE_RECEIPT_DOMAIN, routeBody.initialSession.routes);
    expectFailure(routeBody, "AEN_D1A_RUNTIME_AUDIT_BINDING_MISMATCH");

    const finalityBindingDigest = packetFixture();
    finalityBindingDigest.restartSession.finality.runtimeBindingSha256 = sha("9");
    sealReceipt(FINALIZED_PROGRESS_RECEIPT_DOMAIN, finalityBindingDigest.restartSession.finality);
    expectFailure(finalityBindingDigest, "AEN_D1A_RUNTIME_AUDIT_FINALITY_FAILED");
  });

  it("requires exact listener/RPC/finality height bracketing", () => {
    const beforeLate = packetFixture();
    beforeLate.initialSession.listenerInventoryBefore.observedAtFinalizedHeight = 2;
    sealReceipt(
      LISTENER_INVENTORY_RECEIPT_DOMAIN,
      beforeLate.initialSession.listenerInventoryBefore,
    );
    expectFailure(beforeLate, "AEN_D1A_RUNTIME_AUDIT_FINALITY_FAILED");

    const afterEarly = packetFixture();
    afterEarly.restartSession.listenerInventoryAfter.observedAtFinalizedHeight = 2;
    sealReceipt(
      LISTENER_INVENTORY_RECEIPT_DOMAIN,
      afterEarly.restartSession.listenerInventoryAfter,
    );
    expectFailure(afterEarly, "AEN_D1A_RUNTIME_AUDIT_FINALITY_FAILED");

    const stopBeforeLiveFinality = packetFixture();
    const stopped =
      stopBeforeLiveFinality.initialSession.controller.supervisorReceipt.stoppedCheckpoint;
    stopped.checkpoint = checkpoint(1, "8", "9");
    stopped.signingHrs = { height: 1, round: 0, step: 3 };
    sealStoppedCheckpoint(stopBeforeLiveFinality.initialSession.controller);
    sealController(stopBeforeLiveFinality.initialSession.controller);
    expectFailure(stopBeforeLiveFinality, "AEN_D1A_RUNTIME_AUDIT_FINALITY_FAILED");
  });

  it("rejects stalled, nonconsecutive, transactional, or cross-process finality evidence", () => {
    const stalled = packetFixture();
    stalled.initialSession.finality.last.height = stalled.initialSession.finality.first.height;
    expectFailure(stalled, "AEN_D1A_RUNTIME_AUDIT_FINALITY_FAILED");

    const nonconsecutive = packetFixture();
    nonconsecutive.restartSession.finality.consecutiveFinalizedBlocks = 99;
    expectFailure(nonconsecutive, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const transactional = packetFixture();
    transactional.initialSession.finality.observedUserTransactionCount = 1;
    expectFailure(transactional, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const crossProcess = packetFixture();
    crossProcess.initialSession.finality.processIdentity.processIdentitySha256 = sha("9");
    sealReceipt(FINALIZED_PROGRESS_RECEIPT_DOMAIN, crossProcess.initialSession.finality);
    expectFailure(crossProcess, "AEN_D1A_RUNTIME_AUDIT_FINALITY_FAILED");

    const vectorGap = packetFixture();
    vectorGap.restartSession.finality.checkpoints[1]!.height += 1;
    sealReceipt(FINALIZED_PROGRESS_RECEIPT_DOMAIN, vectorGap.restartSession.finality);
    expectFailure(vectorGap, "AEN_D1A_RUNTIME_AUDIT_FINALITY_FAILED");

    const vectorSubstitution = packetFixture();
    vectorSubstitution.initialSession.finality.checkpoints[1]!.blockHashSha256 = sha("9");
    expectFailure(vectorSubstitution, "AEN_D1A_RUNTIME_AUDIT_FINALITY_FAILED");

    const vectorOrder = packetFixture();
    vectorOrder.restartSession.finality.checkpoints.reverse();
    sealReceipt(FINALIZED_PROGRESS_RECEIPT_DOMAIN, vectorOrder.restartSession.finality);
    expectFailure(vectorOrder, "AEN_D1A_RUNTIME_AUDIT_FINALITY_FAILED");

    const repeatedAppHash = packetFixture();
    repeatedAppHash.initialSession.finality.last.appHashSha256 =
      repeatedAppHash.initialSession.finality.first.appHashSha256;
    repeatedAppHash.initialSession.finality.checkpoints[1]!.appHashSha256 =
      repeatedAppHash.initialSession.finality.first.appHashSha256;
    repeatedAppHash.initialSession.controller.supervisorReceipt.stoppedCheckpoint.checkpoint.appHashSha256 =
      repeatedAppHash.initialSession.finality.first.appHashSha256;
    sealStoppedCheckpoint(repeatedAppHash.initialSession.controller);
    sealController(repeatedAppHash.initialSession.controller);
    sealReceipt(FINALIZED_PROGRESS_RECEIPT_DOMAIN, repeatedAppHash.initialSession.finality);
    expectFailure(repeatedAppHash, "AEN_D1A_RUNTIME_AUDIT_FINALITY_FAILED");
  });

  it("rejects fake restart continuity and reused process identity", () => {
    const changedRetainedState = packetFixture();
    changedRetainedState.restartContinuity.postRestartReadbackCheckpoint.appHashSha256 = sha("9");
    expectFailure(changedRetainedState, "AEN_D1A_RUNTIME_AUDIT_RESTART_CONTINUITY_FAILED");

    const reusedProcess = packetFixture();
    const oldIdentity =
      reusedProcess.initialSession.controller.supervisorReceipt.processIdentitySha256;
    reusedProcess.restartSession.controller.supervisorReceipt.processIdentitySha256 = oldIdentity;
    reusedProcess.restartSession.controller.supervisorReceipt.stoppedCheckpoint.processIdentitySha256 =
      oldIdentity;
    reusedProcess.restartSession.listenerInventoryBefore.processIdentitySha256 = oldIdentity;
    reusedProcess.restartSession.listenerInventoryAfter.processIdentitySha256 = oldIdentity;
    reusedProcess.restartSession.finality.processIdentity.processIdentitySha256 = oldIdentity;
    reusedProcess.restartSession.routes.processIdentity.processIdentitySha256 = oldIdentity;
    reusedProcess.restartContinuity.postRestartProcessIdentitySha256 = oldIdentity;
    reusedProcess.backup.sourceProcessIdentitySha256 = oldIdentity;
    sealReceipt(
      LISTENER_INVENTORY_RECEIPT_DOMAIN,
      reusedProcess.restartSession.listenerInventoryBefore,
    );
    sealReceipt(
      LISTENER_INVENTORY_RECEIPT_DOMAIN,
      reusedProcess.restartSession.listenerInventoryAfter,
    );
    sealReceipt(FINALIZED_PROGRESS_RECEIPT_DOMAIN, reusedProcess.restartSession.finality);
    sealReceipt(ROUTE_PROBE_RECEIPT_DOMAIN, reusedProcess.restartSession.routes);
    sealStoppedCheckpoint(reusedProcess.restartSession.controller);
    sealObservedSession(reusedProcess.restartSession);
    expectFailure(reusedProcess, "AEN_D1A_RUNTIME_AUDIT_RESTART_CONTINUITY_FAILED");

    const missingCleanStopBinding = packetFixture();
    missingCleanStopBinding.restartContinuity.preRestartSupervisorReceiptSha256 = sha("9");
    sealReceipt(RESTART_CONTINUITY_RECEIPT_DOMAIN, missingCleanStopBinding.restartContinuity);
    expectFailure(missingCleanStopBinding, "AEN_D1A_RUNTIME_AUDIT_RESTART_CONTINUITY_FAILED");

    const continuityDigestForgery = packetFixture();
    continuityDigestForgery.restartContinuity.receiptSha256 = sha("9");
    expectFailure(continuityDigestForgery, "AEN_D1A_RUNTIME_AUDIT_RESTART_CONTINUITY_FAILED");
  });

  it("rejects incoherent, signing-capable, networked, or same-home recovery receipts", () => {
    const incoherentSigningState = packetFixture();
    incoherentSigningState.backup.signingPosition.height = 4;
    incoherentSigningState.restore.restoredSigningPosition.height = 4;
    expectFailure(incoherentSigningState, "AEN_D1A_RUNTIME_AUDIT_RECOVERY_FAILED");

    const sameArtifact = packetFixture();
    sameArtifact.backup.validatorKeyArtifact.ciphertextSha256 =
      sameArtifact.backup.stateArtifact.sha256;
    sameArtifact.restore.restoredValidatorKeyCiphertextSha256 =
      sameArtifact.backup.stateArtifact.sha256;
    expectFailure(sameArtifact, "AEN_D1A_RUNTIME_AUDIT_RECOVERY_FAILED");

    const sameHome = packetFixture();
    sameHome.restore.restoredRuntimeRootIdentitySha256 =
      sameHome.backup.sourceRuntimeRootIdentitySha256;
    expectFailure(sameHome, "AEN_D1A_RUNTIME_AUDIT_RECOVERY_FAILED");

    const networkedRestore = packetFixture();
    networkedRestore.restore.networkEnabled = true;
    expectFailure(networkedRestore, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const signingRestore = packetFixture();
    signingRestore.restore.signingEnabled = true;
    expectFailure(signingRestore, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const authorityLeak = packetFixture();
    authorityLeak.backup.stateArtifact.signerAuthorityRegistryIncluded = true;
    expectFailure(authorityLeak, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const backupSelfHashForgery = packetFixture();
    backupSelfHashForgery.backup.receiptSha256 = sha("9");
    expectFailure(backupSelfHashForgery, "AEN_D1A_RUNTIME_AUDIT_RECOVERY_FAILED");

    const restoreSelfHashForgery = packetFixture();
    restoreSelfHashForgery.restore.receiptSha256 = sha("9");
    expectFailure(restoreSelfHashForgery, "AEN_D1A_RUNTIME_AUDIT_RECOVERY_FAILED");
  });

  it("requires one exact completed authority-NONE recovery-maintenance record", () => {
    const missingMaintenance = packetFixture();
    const { recoveryMaintenance: _recoveryMaintenance, ...withoutMaintenance } = missingMaintenance;
    void _recoveryMaintenance;
    expectFailure(withoutMaintenance, "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");

    const forgedRecordDigest = packetFixture();
    forgedRecordDigest.recoveryMaintenance.record.recordSha256 = sha("9");
    expectFailure(forgedRecordDigest, "AEN_D1A_RUNTIME_AUDIT_RECOVERY_FAILED");

    const mismatchedFencingReceipt = packetFixture();
    mismatchedFencingReceipt.recoveryMaintenance.record.receipts.fencingReceiptSha256 = sha("9");
    const recomputed = completedSignerRecoveryMaintenanceDigestForAudit(
      mismatchedFencingReceipt.recoveryMaintenance.record,
    );
    if (recomputed === undefined)
      throw new Error("recovery-maintenance fixture recomputation failed");
    mismatchedFencingReceipt.recoveryMaintenance.record.recordSha256 = recomputed;
    expectFailure(mismatchedFencingReceipt, "AEN_D1A_RUNTIME_AUDIT_RECOVERY_FAILED");
  });

  it("remains absent from the package entrypoint", () => {
    expect(packageExports).not.toHaveProperty("auditD1ARuntimeEvidence");
    expect(packageExports).not.toHaveProperty("D1A_RUNTIME_AUDITOR_NONCLAIM");
  });
});
