import { createHash } from "node:crypto";

import { z } from "zod";

import { parseCompletedSignerRecoveryMaintenanceForAudit } from "./signer-lease.js";

const CONTROLLER_COMPLETION_DOMAIN = "AGNG_AEN_D1A_CONTROLLER_SUPERVISOR_COMPLETION_V2\0";
const RUNTIME_AUDIT_PACKET_DOMAIN = "AGNG_AEN_D1A_RUNTIME_AUDIT_PACKET_V3\0";
const RUNTIME_AUDIT_BINDING_DOMAIN = "AGNG_AEN_D1A_RUNTIME_AUDIT_BINDING_V2\0";
const ROUTE_PROBE_RECEIPT_DOMAIN = "AGNG_AEN_D1A_STRICT_LOOPBACK_RPC_ROUTE_RECEIPT_V1\0";
const LISTENER_INVENTORY_RECEIPT_DOMAIN = "AGNG_AEN_D1A_PROCESS_LISTENER_INVENTORY_RECEIPT_V3\0";
const FINALIZED_PROGRESS_RECEIPT_DOMAIN = "AGNG_AEN_D1A_STRICT_LOOPBACK_FINALITY_RECEIPT_V1\0";
const RPC_RUNTIME_BINDING_DOMAIN = "AGNG_AEN_D1A_STRICT_LOOPBACK_RPC_RUNTIME_BINDING_V1\0";
const RPC_PROBE_DOMAIN = "AGNG_AEN_D1A_STRICT_LOOPBACK_RPC_PROBE_V1\0";
const RESTART_CONTINUITY_RECEIPT_DOMAIN = "AGNG_AEN_D1A_RESTART_CONTINUITY_RECEIPT_V1\0";
const BACKUP_RECEIPT_DOMAIN = "AGNG_AEN_D1A_COHERENT_BACKUP_RECEIPT_V1\0";
const RESTORE_RECEIPT_DOMAIN = "AGNG_AEN_D1A_OFFLINE_RESTORE_RECEIPT_V1\0";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);
const gitObjectSchema = z.string().regex(/^[a-f0-9]{40}$/u);
const identifierSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:@+-]*$/u);

const runtimeBindingSchema = z
  .object({
    profile: z.literal("local-one"),
    chainId: z.literal("agng-aen-devnet-1"),
    runtimeInstanceId: sha256Schema,
    genesisTemplateSha256: sha256Schema,
    genesisSha256: sha256Schema,
    genesisAppHashSha256: sha256Schema,
    consensusPublicKeyFingerprintSha256: sha256Schema,
    candidateIdentitySha256: sha256Schema,
    sourceCommit: gitObjectSchema,
    sourceTree: gitObjectSchema,
    binarySha256: sha256Schema,
    twoBuildReceiptSha256: sha256Schema,
    binarySbomSha256: sha256Schema,
    releaseSecurityClosureSha256: sha256Schema,
    evidenceRootBindingSha256: sha256Schema,
    completeInventorySha256: sha256Schema,
    materializationIdentitySha256: sha256Schema,
    rpcRouteFingerprintSha256: sha256Schema,
    targetPlatform: z.literal("darwin/arm64"),
    composition: z.literal("COMETBFT_ONLY_ABCI_BOOTSTRAP"),
    cometbftVersion: z.literal("v1.0.1"),
    cgoEnabled: z.literal(false),
  })
  .strict();

export type D1ARuntimeAuditBinding = Readonly<z.infer<typeof runtimeBindingSchema>>;

const finalizedCheckpointSchema = z
  .object({
    height: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    blockHashSha256: sha256Schema,
    appHashSha256: sha256Schema,
  })
  .strict();

const controllerTransitionSchema = z
  .object({
    sequence: z.number().int().positive(),
    from: z.string().min(1),
    to: z.string().min(1),
  })
  .strict();

const supervisorReceiptSchema = z
  .object({
    schemaVersion: z.literal(2),
    kind: z.literal("agng.aen.d1a.inherited-supervisor-closed-receipt.v2"),
    status: z.literal("CLOSED_PRIVATE_FD_SESSION_AFTER_REQUESTED_STOP_NONAUTHORIZING"),
    capsuleSha256: sha256Schema,
    activationNonceSha256: sha256Schema,
    completedSigningOperations: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    childPidEvidenceOnly: z.number().int().positive(),
    termination: z.literal("EXACT_CHILD_HANDLE_TERMINATED"),
    childExit: z
      .object({
        closeEventObserved: z.literal(true),
        stopRequestedBeforeExitObservation: z.literal(true),
        code: z.literal(0),
        signal: z.null(),
        spawnErrorObserved: z.literal(false),
        sigtermIssued: z.literal(false),
        sigkillIssued: z.literal(false),
      })
      .strict(),
    processIdentityAuthority: z.literal(
      "EXACT_DARWIN_PROCESS_EXECUTABLE_AT_PRE_AND_POST_NONCE_GATES_NONAUTHORIZING",
    ),
    processExecutableReceiptSha256: sha256Schema,
    processIdentitySha256: sha256Schema,
    stoppedCheckpoint: z
      .object({
        schemaVersion: z.literal("agng-aen-d1a-stopped-checkpoint-v1"),
        kind: z.literal("agng.aen.d1a.stopped-checkpoint.v1"),
        status: z.literal("STOPPED_DURABLE_CHECKPOINT_NONAUTHORIZING"),
        processPid: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        processIdentitySha256: sha256Schema,
        activationNonceSha256: sha256Schema,
        capsuleSha256: sha256Schema,
        runtimeInstanceId: sha256Schema,
        chainId: z.literal("agng-aen-devnet-1"),
        genesisSha256: sha256Schema,
        genesisAppHashSha256: sha256Schema,
        consensusPublicKeyFingerprintSha256: sha256Schema,
        checkpoint: z
          .object({
            height: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
            blockHashSha256: sha256Schema,
            appHashSha256: sha256Schema,
          })
          .strict(),
        signingHrs: z
          .object({
            height: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
            round: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
            step: z.number().int().min(0).max(3),
          })
          .strict(),
        transactionAuthority: z.literal("DISABLED"),
        stoppedEvidenceAuthority: z.literal("NONE"),
        activationAuthority: z.literal("NONE"),
        canonicalMessageSha256: sha256Schema,
        canonicalMessageBytes: z.number().int().positive().max(4_095),
        observedAfterStopRequest: z.literal(true),
        observedBeforeChildClose: z.literal(true),
      })
      .strict(),
    signingGateStop: z
      .object({
        kind: z.literal("STOP_DRAINED"),
        phase: z.literal("IDLE"),
        activeSequence: z.null(),
      })
      .strict(),
    activationAuthority: z.literal("NONE"),
  })
  .strict()
  .superRefine((value, context) => {
    const stopped = value.stoppedCheckpoint;
    const genesisUncommitted =
      stopped.checkpoint.height === 0 &&
      stopped.checkpoint.blockHashSha256 === "0".repeat(64) &&
      stopped.checkpoint.appHashSha256 === stopped.genesisAppHashSha256 &&
      stopped.signingHrs.height === 0 &&
      stopped.signingHrs.round === 0 &&
      stopped.signingHrs.step === 0;
    const genesisSigningAhead =
      stopped.checkpoint.height === 0 &&
      stopped.checkpoint.blockHashSha256 === "0".repeat(64) &&
      stopped.checkpoint.appHashSha256 === stopped.genesisAppHashSha256 &&
      stopped.signingHrs.height === 1 &&
      stopped.signingHrs.step >= 1 &&
      stopped.signingHrs.step <= 3;
    const committedHeight =
      stopped.checkpoint.height > 0 &&
      stopped.signingHrs.height === stopped.checkpoint.height &&
      stopped.signingHrs.step === 3;
    const nextHeight =
      stopped.checkpoint.height > 0 &&
      stopped.signingHrs.height === stopped.checkpoint.height + 1 &&
      stopped.signingHrs.step >= 1 &&
      stopped.signingHrs.step <= 3;
    if (!genesisUncommitted && !genesisSigningAhead && !committedHeight && !nextHeight) {
      context.addIssue({ code: "custom", message: "stopped signing HRS is out of bounds" });
    }
  });

const activationCompletionSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal("agng.aen.activation-claim-completion.v1"),
    status: z.literal("ACTIVATION_LIFECYCLE_CLAIM_COMPLETED_NON_AUTHORIZING"),
    claimId: identifierSchema,
    operationId: identifierSchema,
    action: z.enum(["START", "RESTART"]),
    completionReceiptSha256: sha256Schema,
    finalRecordSha256: sha256Schema,
    activationAuthority: z.literal("NONE"),
  })
  .strict();

const controllerClosedResultSchema = z
  .object({
    schemaVersion: z.literal(2),
    kind: z.literal("agng.aen.d1a.controller-closed-result.v2"),
    status: z.literal("D1A_SUPERVISOR_SESSION_CLOSED_NONAUTHORIZING"),
    action: z.enum(["START", "RESTART"]),
    profile: z.literal("local-one"),
    transactionAuthority: z.literal("DISABLED"),
    publicNetworkAuthority: z.literal("NONE"),
    realValueAuthority: z.literal("NONE"),
    providerAuthority: z.literal("NONE"),
    activationAuthority: z.literal("NONE"),
    runtimeAcceptance: z.literal("NOT_AUDITED"),
    runtimeBinding: runtimeBindingSchema,
    controllerRunIdentitySha256: sha256Schema,
    liveObservationTranscriptSha256: sha256Schema,
    supervisorReceipt: supervisorReceiptSchema,
    activationCompletion: activationCompletionSchema,
    transitions: z.array(controllerTransitionSchema).length(10),
    cleanup: z
      .object({ signerLease: z.literal("RELEASED"), materialization: z.literal("CLOSED") })
      .strict(),
  })
  .strict();

function rejectedRouteSchema(
  name: "check_tx" | "broadcast_tx_commit" | "broadcast_tx_sync" | "broadcast_tx_async",
  classification:
    | "TRANSACTION_INGRESS_REJECTED_BY_APPLICATION"
    | "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL",
) {
  return z
    .object({
      name: z.literal(name),
      method: z.literal("GET"),
      classification: z.literal(classification),
      probeResult: z.literal("TRANSACTION_REJECTED"),
      httpStatus: name === "check_tx" ? z.literal(200) : z.literal(500),
      requestProbeSha256: sha256Schema,
    })
    .strict();
}

const routeProbeReceiptSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal("agng.aen.d1a.strict-loopback-rpc-route-receipt.v1"),
    evidenceClass: z.literal("ACTUAL_FIXED_LOOPBACK_COMETBFT_V1_0_1_RPC_OBSERVATION"),
    receiptSha256: sha256Schema,
    runtimeBinding: runtimeBindingSchema,
    runtimeBindingSha256: sha256Schema,
    processIdentity: z
      .object({
        pid: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        processIdentitySha256: sha256Schema,
      })
      .strict(),
    endpoint: z
      .object({ scheme: z.literal("http"), host: z.literal("127.0.0.1"), port: z.literal(27_657) })
      .strict(),
    transportPolicy: z.literal("DIRECT_NUMERIC_IPV4_NO_PROXY_NO_REDIRECT_FIXED_ROUTES_BOUNDED"),
    observedAtFinalizedHeight: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    rpcRouteFingerprintSha256: sha256Schema,
    transactionRoutes: z.tuple([
      rejectedRouteSchema("check_tx", "TRANSACTION_INGRESS_REJECTED_BY_APPLICATION"),
      rejectedRouteSchema("broadcast_tx_commit", "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL"),
      rejectedRouteSchema("broadcast_tx_sync", "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL"),
      rejectedRouteSchema("broadcast_tx_async", "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL"),
    ]),
    broadcastEvidence: z
      .object({
        name: z.literal("broadcast_evidence"),
        method: z.literal("GET"),
        classification: z.literal("CONSENSUS_EVIDENCE_INGRESS_PRESENT_NON_TRANSACTION"),
        probeResult: z.literal("PRESENT_NON_TRANSACTION_CONSENSUS_EVIDENCE"),
        httpStatus: z.literal(500),
        requestProbeSha256: sha256Schema,
      })
      .strict(),
    absentUnsafeOrAdminRoutes: z.tuple([
      z.literal("dial_seeds"),
      z.literal("dial_peers"),
      z.literal("unsafe_flush_mempool"),
    ]),
    rawResponseRetained: z.literal(false),
    transactionAuthority: z.literal("DISABLED"),
    publicNetworkAuthority: z.literal("NONE"),
    providerAuthority: z.literal("NONE"),
    realValueAuthority: z.literal("NONE"),
  })
  .strict();

const p2pListenerSchema = z
  .object({
    role: z.literal("COMET_P2P"),
    fd: z.number().int().nonnegative(),
    transport: z.literal("TCP"),
    addressFamily: z.literal("IPv4"),
    host: z.literal("127.0.0.1"),
    port: z.literal(27_656),
  })
  .strict();

const rpcListenerSchema = z
  .object({
    role: z.literal("COMET_RPC"),
    fd: z.number().int().nonnegative(),
    transport: z.literal("TCP"),
    addressFamily: z.literal("IPv4"),
    host: z.literal("127.0.0.1"),
    port: z.literal(27_657),
  })
  .strict();

const listenerInventorySchema = z
  .object({
    schemaVersion: z.literal(3),
    kind: z.literal("agng.aen.d1a.process-listener-inventory.v3"),
    evidenceClass: z.literal("ACTUAL_PROCESS_SOCKET_FD_INVENTORY"),
    receiptSha256: sha256Schema,
    processPid: z.number().int().positive(),
    processIdentitySha256: sha256Schema,
    observationInvocationSha256: sha256Schema,
    nativeInventorySha256: sha256Schema,
    allProcessSocketFileDescriptorsAccountedFor: z.literal(true),
    allInternetSocketFileDescriptorsAccountedFor: z.literal(true),
    stableNativeInventoryPasses: z.literal(2),
    wildcardOrNonLoopbackListenerCount: z.literal(0),
    observedAtFinalizedHeight: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    listeners: z.tuple([p2pListenerSchema, rpcListenerSchema]),
    networkAuthority: z.literal("LOOPBACK_ONLY"),
  })
  .strict();

const finalizedProgressSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal("agng.aen.d1a.strict-loopback-finality-receipt.v1"),
    evidenceClass: z.literal("ACTUAL_FIXED_LOOPBACK_FINALIZED_EMPTY_BLOCK_READBACK"),
    receiptSha256: sha256Schema,
    runtimeBinding: runtimeBindingSchema,
    runtimeBindingSha256: sha256Schema,
    processIdentity: z
      .object({
        pid: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        processIdentitySha256: sha256Schema,
      })
      .strict(),
    endpoint: z
      .object({ scheme: z.literal("http"), host: z.literal("127.0.0.1"), port: z.literal(27_657) })
      .strict(),
    sourceRoutes: z.tuple([z.literal("blockchain"), z.literal("block_results")]),
    first: finalizedCheckpointSchema,
    last: finalizedCheckpointSchema,
    checkpoints: z.tuple([finalizedCheckpointSchema, finalizedCheckpointSchema]),
    consecutiveFinalizedBlocks: z.literal(2),
    allObservedBlocksEmptyOrSystemOnly: z.literal(true),
    observedUserTransactionCount: z.literal(0),
    rawResponseRetained: z.literal(false),
    transactionAuthority: z.literal("DISABLED"),
    publicNetworkAuthority: z.literal("NONE"),
    providerAuthority: z.literal("NONE"),
    realValueAuthority: z.literal("NONE"),
  })
  .strict();

const sessionSchema = z
  .object({
    binding: runtimeBindingSchema,
    controller: controllerClosedResultSchema,
    listenerInventoryBefore: listenerInventorySchema,
    routes: routeProbeReceiptSchema,
    finality: finalizedProgressSchema,
    listenerInventoryAfter: listenerInventorySchema,
  })
  .strict();

const restartContinuitySchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal("agng.aen.d1a.restart-continuity.v1"),
    evidenceClass: z.literal("ACTUAL_RETAINED_STATE_READBACK_AFTER_RESTART"),
    receiptSha256: sha256Schema,
    preRestartCheckpoint: finalizedCheckpointSchema,
    postRestartReadbackCheckpoint: finalizedCheckpointSchema,
    postRestartProcessIdentitySha256: sha256Schema,
    preRestartSupervisorReceiptSha256: sha256Schema,
    retainedStateReopened: z.literal(true),
  })
  .strict();

const signingPositionSchema = z
  .object({
    height: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    round: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    step: z.number().int().nonnegative().max(3),
  })
  .strict();

const backupReceiptSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal("agng.aen.d1a.coherent-backup-receipt.v1"),
    evidenceClass: z.literal("EXECUTED_STOPPED_COHERENT_BACKUP"),
    binding: runtimeBindingSchema,
    receiptSha256: sha256Schema,
    sourceProcessIdentitySha256: sha256Schema,
    sourceRuntimeRootIdentitySha256: sha256Schema,
    sourceCheckpoint: finalizedCheckpointSchema,
    signingPosition: signingPositionSchema,
    stateArtifact: z
      .object({
        kind: z.literal("STATE_BACKUP"),
        sha256: sha256Schema,
        bytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        validatorKeyMaterialIncluded: z.literal(false),
        signerAuthorityRegistryIncluded: z.literal(false),
        signerNonceAuthorityIncluded: z.literal(false),
        signingCapable: z.literal(false),
      })
      .strict(),
    validatorKeyArtifact: z
      .object({
        kind: z.literal("ENCRYPTED_VALIDATOR_KEY_BACKUP"),
        ciphertextSha256: sha256Schema,
        bytes: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        encryptionProfile: z.enum(["AGE_X25519", "AES_256_GCM_ENVELOPE"]),
        stateMaterialIncluded: z.literal(false),
        signerAuthorityRegistryIncluded: z.literal(false),
        signerNonceAuthorityIncluded: z.literal(false),
        signingCapable: z.literal(false),
      })
      .strict(),
    signerAuthority: z.literal("NONE"),
  })
  .strict();

const restoreReceiptSchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal("agng.aen.d1a.offline-restore-rehearsal-receipt.v1"),
    evidenceClass: z.literal("EXECUTED_OFFLINE_NON_SIGNING_RESTORE_REHEARSAL"),
    binding: runtimeBindingSchema,
    receiptSha256: sha256Schema,
    restoredRuntimeRootIdentitySha256: sha256Schema,
    restoredStateArtifactSha256: sha256Schema,
    restoredValidatorKeyCiphertextSha256: sha256Schema,
    restoredCheckpoint: finalizedCheckpointSchema,
    restoredSigningPosition: signingPositionSchema,
    networkEnabled: z.literal(false),
    signingEnabled: z.literal(false),
    transactionIngressEnabled: z.literal(false),
    snapshotChecksumVerified: z.literal(true),
    stateReadbackMatched: z.literal(true),
    encryptedValidatorKeyDecryptabilityVerified: z.literal(true),
    validatorKeyPlaintextEmitted: z.literal(false),
    originalSignerFence: z
      .object({
        status: z.literal("ORIGINAL_SIGNER_HALTED_AND_POSITIVELY_FENCED"),
        receiptSha256: sha256Schema,
      })
      .strict(),
    concurrentConsensusKeyUseObserved: z.literal(false),
    signerAuthority: z.literal("NONE"),
    providerAuthority: z.literal("NONE"),
    realValueAuthority: z.literal("NONE"),
  })
  .strict();

const recoveryMaintenanceBindingSchema = z
  .object({
    source: z.literal("DURABLE_SIGNER_REGISTRY_COMPLETED_RECORD"),
    record: z.unknown(),
  })
  .strict();

const authoritySchema = z
  .object({
    transactionAuthority: z.literal("DISABLED"),
    activationAuthority: z.literal("NONE"),
    signerAuthority: z.literal("NONE"),
    externalSignerAuthority: z.literal("NONE"),
    providerAuthority: z.literal("NONE"),
    publicNetworkAuthority: z.literal("NONE"),
    realValueAuthority: z.literal("NONE"),
  })
  .strict();

const auditPacketSchema = z
  .object({
    schemaVersion: z.literal(3),
    kind: z.literal("agng.aen.d1a.runtime-audit-packet.v3"),
    evidenceState: z.literal("D1A_DEPLOYED_AUDIT_PENDING_ONLY"),
    sameEffectiveOwnerBoundary: z.literal("TRUSTED_SAME_EFFECTIVE_UID_NOT_PRIVILEGE_SEPARATION"),
    binding: runtimeBindingSchema,
    authorities: authoritySchema,
    initialSession: sessionSchema,
    restartSession: sessionSchema,
    restartContinuity: restartContinuitySchema,
    backup: backupReceiptSchema,
    restore: restoreReceiptSchema,
    recoveryMaintenance: recoveryMaintenanceBindingSchema,
  })
  .strict();

export type D1ARuntimeAuditPacket = Readonly<z.infer<typeof auditPacketSchema>>;

export const D1A_RUNTIME_AUDIT_ERROR_CODES = [
  "AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID",
  "AEN_D1A_RUNTIME_AUDIT_BINDING_MISMATCH",
  "AEN_D1A_RUNTIME_AUDIT_CONTROLLER_INVALID",
  "AEN_D1A_RUNTIME_AUDIT_LISTENER_CONFINEMENT_FAILED",
  "AEN_D1A_RUNTIME_AUDIT_ROUTE_BEHAVIOR_FAILED",
  "AEN_D1A_RUNTIME_AUDIT_FINALITY_FAILED",
  "AEN_D1A_RUNTIME_AUDIT_RESTART_CONTINUITY_FAILED",
  "AEN_D1A_RUNTIME_AUDIT_RECOVERY_FAILED",
] as const;

export type D1ARuntimeAuditErrorCode = (typeof D1A_RUNTIME_AUDIT_ERROR_CODES)[number];

export class D1ARuntimeAuditError extends Error {
  readonly activationAuthority = "NONE" as const;
  readonly acceptanceAuthority = "NONE" as const;

  constructor(readonly code: D1ARuntimeAuditErrorCode) {
    super(`${code}: D1A runtime evidence stopped fail-closed`);
    this.name = "D1ARuntimeAuditError";
    Object.freeze(this);
  }
}

export interface D1ARuntimeAuditResult {
  readonly schemaVersion: 3;
  readonly kind: "agng.aen.d1a.runtime-audit-consistency-result.v3";
  readonly status: "EVIDENCE_PACKET_CONSISTENCY_CHECKED_NONAUTHORIZING";
  readonly evidenceState: "D1A_DEPLOYED_AUDIT_PENDING_ONLY";
  readonly runtimeAcceptance: "NOT_CLAIMED";
  readonly d1Acceptance: "NOT_CLAIMED";
  readonly sameEffectiveOwnerBoundary: "TRUSTED_SAME_EFFECTIVE_UID_NOT_PRIVILEGE_SEPARATION";
  readonly transactionAuthority: "DISABLED";
  readonly activationAuthority: "NONE";
  readonly signerAuthority: "NONE";
  readonly providerAuthority: "NONE";
  readonly publicNetworkAuthority: "NONE";
  readonly realValueAuthority: "NONE";
  readonly bindingSha256: string;
  readonly evidencePacketSha256: string;
  readonly checks: Readonly<{
    listenerConfinement: "RECEIPT_CONSISTENT";
    literalRouteBehavior: "RECEIPT_CONSISTENT";
    chainGenesisBuildBinding: "RECEIPT_CONSISTENT";
    finalizedBlockProgress: "RECEIPT_CONSISTENT";
    restartContinuity: "RECEIPT_CONSISTENT";
    offlineBackupRestore: "RECEIPT_CONSISTENT";
    recoveryMaintenanceBinding: "RECEIPT_CONSISTENT";
  }>;
}

const EXPECTED_CONTROLLER_STATES = [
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
] as const;

function fail(code: D1ARuntimeAuditErrorCode): never {
  throw new D1ARuntimeAuditError(code);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail("AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)))
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  fail("AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function digest(domain: string, value: unknown): string {
  return sha256(`${domain}${canonicalJson(value)}`);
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

function equalCanonical(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

function assertBinding(expected: D1ARuntimeAuditBinding, observed: unknown): void {
  if (!equalCanonical(expected, observed)) fail("AEN_D1A_RUNTIME_AUDIT_BINDING_MISMATCH");
}

function stoppedMessage(
  value: z.infer<typeof supervisorReceiptSchema>["stoppedCheckpoint"],
): Record<string, unknown> {
  return {
    schemaVersion: value.schemaVersion,
    kind: value.kind,
    status: value.status,
    processPid: value.processPid,
    processIdentitySha256: value.processIdentitySha256,
    activationNonceSha256: value.activationNonceSha256,
    capsuleSha256: value.capsuleSha256,
    runtimeInstanceId: value.runtimeInstanceId,
    chainId: value.chainId,
    genesisSha256: value.genesisSha256,
    genesisAppHashSha256: value.genesisAppHashSha256,
    consensusPublicKeyFingerprintSha256: value.consensusPublicKeyFingerprintSha256,
    checkpoint: {
      height: value.checkpoint.height,
      blockHashSha256: value.checkpoint.blockHashSha256,
      appHashSha256: value.checkpoint.appHashSha256,
    },
    signingHrs: {
      height: value.signingHrs.height,
      round: value.signingHrs.round,
      step: value.signingHrs.step,
    },
    transactionAuthority: value.transactionAuthority,
    stoppedEvidenceAuthority: value.stoppedEvidenceAuthority,
    activationAuthority: value.activationAuthority,
  };
}

function assertController(
  expected: D1ARuntimeAuditBinding,
  controller: z.infer<typeof controllerClosedResultSchema>,
  action: "START" | "RESTART",
): void {
  const transitionsValid = controller.transitions.every((transition, index) => {
    const to = EXPECTED_CONTROLLER_STATES[index];
    const from = index === 0 ? "NOT_STARTED" : EXPECTED_CONTROLLER_STATES[index - 1];
    return transition.sequence === index + 1 && transition.from === from && transition.to === to;
  });
  const completionReceiptSha256 = digest(
    CONTROLLER_COMPLETION_DOMAIN,
    controller.supervisorReceipt,
  );
  const controllerRunIdentitySha256 = sha256(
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
  const supervisor = controller.supervisorReceipt;
  const stopped = supervisor.stoppedCheckpoint;
  const canonicalStoppedMessage = JSON.stringify(stoppedMessage(stopped));
  if (
    !transitionsValid ||
    controller.action !== action ||
    controller.activationCompletion.action !== action ||
    controller.activationCompletion.completionReceiptSha256 !== completionReceiptSha256 ||
    controller.controllerRunIdentitySha256 !== controllerRunIdentitySha256 ||
    stopped.processPid !== supervisor.childPidEvidenceOnly ||
    stopped.processIdentitySha256 !== supervisor.processIdentitySha256 ||
    stopped.activationNonceSha256 !== supervisor.activationNonceSha256 ||
    stopped.capsuleSha256 !== supervisor.capsuleSha256 ||
    stopped.runtimeInstanceId !== expected.runtimeInstanceId ||
    stopped.chainId !== expected.chainId ||
    stopped.genesisSha256 !== expected.genesisSha256 ||
    stopped.genesisAppHashSha256 !== expected.genesisAppHashSha256 ||
    stopped.consensusPublicKeyFingerprintSha256 !== expected.consensusPublicKeyFingerprintSha256 ||
    stopped.canonicalMessageBytes !== Buffer.byteLength(canonicalStoppedMessage, "utf8") ||
    stopped.canonicalMessageSha256 !== sha256(canonicalStoppedMessage)
  ) {
    fail("AEN_D1A_RUNTIME_AUDIT_CONTROLLER_INVALID");
  }
}

function receiptBody<T extends { receiptSha256: string }>(receipt: T): Omit<T, "receiptSha256"> {
  const { receiptSha256: _receiptSha256, ...body } = receipt;
  void _receiptSha256;
  return body;
}

function assertListener(
  listener: z.infer<typeof listenerInventorySchema>,
  process: z.infer<typeof supervisorReceiptSchema>,
): void {
  if (
    listener.processPid !== process.childPidEvidenceOnly ||
    listener.processIdentitySha256 !== process.processIdentitySha256 ||
    listener.listeners[0].fd === listener.listeners[1].fd ||
    listener.receiptSha256 !== digest(LISTENER_INVENTORY_RECEIPT_DOMAIN, receiptBody(listener))
  ) {
    fail("AEN_D1A_RUNTIME_AUDIT_LISTENER_CONFINEMENT_FAILED");
  }
}

function requestProbeSha256(name: string, path: string): string {
  return digest(RPC_PROBE_DOMAIN, { method: "GET", name, path });
}

function assertSession(
  expected: D1ARuntimeAuditBinding,
  session: z.infer<typeof sessionSchema>,
  action: "START" | "RESTART",
): void {
  assertBinding(expected, session.binding);
  assertController(expected, session.controller, action);
  assertBinding(expected, session.controller.runtimeBinding);
  const process = session.controller.supervisorReceipt;
  const before = session.listenerInventoryBefore;
  const after = session.listenerInventoryAfter;
  assertListener(before, process);
  assertListener(after, process);
  if (
    before.observationInvocationSha256 === after.observationInvocationSha256 ||
    before.nativeInventorySha256 === after.nativeInventorySha256 ||
    !equalCanonical(before.listeners, after.listeners)
  ) {
    fail("AEN_D1A_RUNTIME_AUDIT_LISTENER_CONFINEMENT_FAILED");
  }
  const progress = session.finality;
  assertBinding(expected, progress.runtimeBinding);
  const rpcRuntimeBindingSha256 = digest(RPC_RUNTIME_BINDING_DOMAIN, expected);
  if (
    progress.runtimeBindingSha256 !== rpcRuntimeBindingSha256 ||
    progress.processIdentity.pid !== process.childPidEvidenceOnly ||
    progress.processIdentity.processIdentitySha256 !== process.processIdentitySha256 ||
    progress.last.height !== progress.first.height + 1 ||
    !equalCanonical(progress.checkpoints[0], progress.first) ||
    !equalCanonical(progress.checkpoints[1], progress.last) ||
    progress.first.blockHashSha256 === progress.last.blockHashSha256 ||
    progress.first.appHashSha256 === progress.last.appHashSha256 ||
    progress.receiptSha256 !== digest(FINALIZED_PROGRESS_RECEIPT_DOMAIN, receiptBody(progress)) ||
    before.receiptSha256 === after.receiptSha256 ||
    before.observedAtFinalizedHeight >= after.observedAtFinalizedHeight ||
    before.observedAtFinalizedHeight > progress.first.height ||
    after.observedAtFinalizedHeight < progress.last.height ||
    progress.last.height > process.stoppedCheckpoint.checkpoint.height ||
    (progress.last.height === process.stoppedCheckpoint.checkpoint.height &&
      !equalCanonical(progress.last, process.stoppedCheckpoint.checkpoint))
  ) {
    fail("AEN_D1A_RUNTIME_AUDIT_FINALITY_FAILED");
  }
  const routes = session.routes;
  assertBinding(expected, routes.runtimeBinding);
  const expectedProbes = [
    ["check_tx", "/check_tx?tx=0x00"],
    ["broadcast_tx_commit", "/broadcast_tx_commit?tx=0x00"],
    ["broadcast_tx_sync", "/broadcast_tx_sync?tx=0x00"],
    ["broadcast_tx_async", "/broadcast_tx_async?tx=0x00"],
  ] as const;
  const routeProbesValid = routes.transactionRoutes.every(
    (route, index) =>
      route.requestProbeSha256 ===
      requestProbeSha256(expectedProbes[index]![0], expectedProbes[index]![1]),
  );
  if (
    routes.runtimeBindingSha256 !== rpcRuntimeBindingSha256 ||
    routes.runtimeBindingSha256 !== progress.runtimeBindingSha256 ||
    routes.processIdentity.pid !== process.childPidEvidenceOnly ||
    routes.processIdentity.processIdentitySha256 !== process.processIdentitySha256 ||
    routes.rpcRouteFingerprintSha256 !== expected.rpcRouteFingerprintSha256 ||
    routes.observedAtFinalizedHeight !== progress.last.height ||
    !routeProbesValid ||
    routes.broadcastEvidence.requestProbeSha256 !==
      requestProbeSha256("broadcast_evidence", "/broadcast_evidence") ||
    routes.receiptSha256 !== digest(ROUTE_PROBE_RECEIPT_DOMAIN, receiptBody(routes))
  ) {
    fail("AEN_D1A_RUNTIME_AUDIT_ROUTE_BEHAVIOR_FAILED");
  }
  if (
    session.controller.liveObservationTranscriptSha256 !==
    liveObservationTranscriptSha256([
      before.observationInvocationSha256,
      before.receiptSha256,
      routes.receiptSha256,
      progress.receiptSha256,
      after.observationInvocationSha256,
      after.receiptSha256,
    ])
  ) {
    fail("AEN_D1A_RUNTIME_AUDIT_CONTROLLER_INVALID");
  }
}

function assertRecovery(
  expected: D1ARuntimeAuditBinding,
  packet: z.infer<typeof auditPacketSchema>,
): void {
  const backup = packet.backup;
  const restore = packet.restore;
  const maintenance = parseCompletedSignerRecoveryMaintenanceForAudit(
    packet.recoveryMaintenance.record,
  );
  assertBinding(expected, backup.binding);
  assertBinding(expected, restore.binding);
  const { receiptSha256: backupReceiptSha256, ...backupReceiptBody } = backup;
  const { receiptSha256: restoreReceiptSha256, ...restoreReceiptBody } = restore;
  const stopped = packet.restartSession.controller.supervisorReceipt.stoppedCheckpoint;
  const controllerCompletion =
    packet.restartSession.controller.activationCompletion.completionReceiptSha256;
  const continuityReceiptSha256 = packet.restartContinuity.receiptSha256;
  if (
    maintenance === undefined ||
    maintenance.runtimeInstanceId !== expected.runtimeInstanceId ||
    maintenance.chainId !== expected.chainId ||
    maintenance.genesisSha256 !== expected.genesisSha256 ||
    maintenance.fingerprint !== expected.consensusPublicKeyFingerprintSha256 ||
    maintenance.cleanStopReceiptSha256 !== stopped.canonicalMessageSha256 ||
    maintenance.controllerCompletionReceiptSha256 !== controllerCompletion ||
    maintenance.receipts.backupReceiptSha256 !== backupReceiptSha256 ||
    maintenance.receipts.restoreReceiptSha256 !== restoreReceiptSha256 ||
    maintenance.receipts.fencingReceiptSha256 !== restore.originalSignerFence.receiptSha256 ||
    maintenance.receipts.evidenceReceiptSha256 !== continuityReceiptSha256 ||
    backup.sourceProcessIdentitySha256 !==
      packet.restartSession.controller.supervisorReceipt.processIdentitySha256 ||
    !equalCanonical(backup.sourceCheckpoint, stopped.checkpoint) ||
    !equalCanonical(backup.signingPosition, stopped.signingHrs) ||
    backup.stateArtifact.sha256 === backup.validatorKeyArtifact.ciphertextSha256 ||
    backupReceiptSha256 !== digest(BACKUP_RECEIPT_DOMAIN, backupReceiptBody) ||
    restoreReceiptSha256 !== digest(RESTORE_RECEIPT_DOMAIN, restoreReceiptBody) ||
    backupReceiptSha256 === restoreReceiptSha256 ||
    backup.sourceRuntimeRootIdentitySha256 === restore.restoredRuntimeRootIdentitySha256 ||
    restore.restoredStateArtifactSha256 !== backup.stateArtifact.sha256 ||
    restore.restoredValidatorKeyCiphertextSha256 !== backup.validatorKeyArtifact.ciphertextSha256 ||
    !equalCanonical(restore.restoredCheckpoint, backup.sourceCheckpoint) ||
    !equalCanonical(restore.restoredSigningPosition, backup.signingPosition)
  ) {
    fail("AEN_D1A_RUNTIME_AUDIT_RECOVERY_FAILED");
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/**
 * Pure, offline verifier for sanitized D1A runtime receipts. It performs no
 * activation, socket inspection, RPC, filesystem, signer, or provider action.
 * A coherent result remains DEPLOYED_AUDIT_PENDING evidence and grants no
 * runtime, acceptance, signing, provider, public-network, or value authority.
 */
export function auditD1ARuntimeEvidence(
  expectedBindingInput: unknown,
  packetInput: unknown,
): D1ARuntimeAuditResult {
  const expectedResult = runtimeBindingSchema.safeParse(expectedBindingInput);
  const packetResult = auditPacketSchema.safeParse(packetInput);
  if (!expectedResult.success || !packetResult.success) {
    fail("AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");
  }
  const expected = expectedResult.data;
  const packet = packetResult.data;
  if (
    expected.sourceCommit === expected.sourceTree ||
    expected.genesisTemplateSha256 === expected.genesisSha256
  ) {
    fail("AEN_D1A_RUNTIME_AUDIT_INPUT_INVALID");
  }
  assertBinding(expected, packet.binding);
  assertSession(expected, packet.initialSession, "START");
  assertSession(expected, packet.restartSession, "RESTART");

  const initialProcess = packet.initialSession.controller.supervisorReceipt.processIdentitySha256;
  const restartProcess = packet.restartSession.controller.supervisorReceipt.processIdentitySha256;
  const initialStopped =
    packet.initialSession.controller.supervisorReceipt.stoppedCheckpoint.checkpoint;
  const continuity = packet.restartContinuity;
  const { receiptSha256: continuityReceiptSha256, ...continuityReceiptBody } = continuity;
  if (
    initialProcess === restartProcess ||
    packet.initialSession.controller.controllerRunIdentitySha256 ===
      packet.restartSession.controller.controllerRunIdentitySha256 ||
    !equalCanonical(continuity.preRestartCheckpoint, initialStopped) ||
    !equalCanonical(continuity.postRestartReadbackCheckpoint, continuity.preRestartCheckpoint) ||
    continuity.postRestartProcessIdentitySha256 !== restartProcess ||
    continuity.preRestartSupervisorReceiptSha256 !==
      packet.initialSession.controller.activationCompletion.completionReceiptSha256 ||
    continuityReceiptSha256 !== digest(RESTART_CONTINUITY_RECEIPT_DOMAIN, continuityReceiptBody) ||
    packet.restartSession.finality.first.height < continuity.postRestartReadbackCheckpoint.height ||
    packet.restartSession.finality.last.height <= continuity.postRestartReadbackCheckpoint.height ||
    (packet.restartSession.finality.first.height ===
      continuity.postRestartReadbackCheckpoint.height &&
      !equalCanonical(
        packet.restartSession.finality.first,
        continuity.postRestartReadbackCheckpoint,
      ))
  ) {
    fail("AEN_D1A_RUNTIME_AUDIT_RESTART_CONTINUITY_FAILED");
  }
  assertRecovery(expected, packet);

  return deepFreeze({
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
    bindingSha256: digest(RUNTIME_AUDIT_BINDING_DOMAIN, expected),
    evidencePacketSha256: digest(RUNTIME_AUDIT_PACKET_DOMAIN, packet),
    checks: {
      listenerConfinement: "RECEIPT_CONSISTENT",
      literalRouteBehavior: "RECEIPT_CONSISTENT",
      chainGenesisBuildBinding: "RECEIPT_CONSISTENT",
      finalizedBlockProgress: "RECEIPT_CONSISTENT",
      restartContinuity: "RECEIPT_CONSISTENT",
      offlineBackupRestore: "RECEIPT_CONSISTENT",
      recoveryMaintenanceBinding: "RECEIPT_CONSISTENT",
    },
  });
}

export const D1A_RUNTIME_AUDITOR_NONCLAIM =
  "This pure source-only auditor checks a closed sanitized receipt packet for internal consistency. " +
  "It does not collect runtime evidence, start or accept D1A, authorize signing, activate a provider, " +
  "open a network, prove backup recoverability by itself, or satisfy D1 acceptance. The runtime " +
  "boundary trusts the same effective owner and is not privilege separation from that owner.";
