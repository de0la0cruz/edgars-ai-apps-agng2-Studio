import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, type Hash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { chmod, lstat, open, realpath, unlink, type FileHandle } from "node:fs/promises";
import { createConnection, createServer, Socket, type Server } from "node:net";
import path from "node:path";

import { z } from "zod";

import {
  assertAuthenticA2PrelaunchPointOfUseMaterialization,
  assertAuthenticA2PrelaunchPointOfUseMaterializationStable,
  type A2MaterializedFileIdentity,
  type A2PrelaunchPointOfUseMaterialization,
} from "./a2-point-of-use.js";
import {
  consumeActivationNonce,
  inspectActivationJournal,
  verifyConsumedActivationNonceAtPointOfUse,
  type ActivationJournalInspection,
  type ConsumedActivationClaimHandle,
  type PreparedActivationClaimHandle,
} from "./activation-journal.js";
import {
  assertSecureRootSessionStable,
  openSecureRootSession,
  readSensitiveFile,
  type SecureRootSession,
} from "./filesystem.js";
import {
  collectD1ALoopbackFinalizedHead,
  collectD1ALoopbackRpcEvidenceAfter,
  type D1ALoopbackFinalityReceipt,
  type D1ALoopbackRouteProbeReceipt,
} from "./d1a-loopback-rpc-collector.js";
import {
  bindExpectedDarwinProcessIdentity,
  collectDarwinListenerInventory,
  prepareDarwinListenerProbeSession,
  type D1AProcessListenerInventoryReceipt,
  type DarwinListenerProbeSession,
} from "./darwin-listener-inventory.js";
import { verifyProvisionReceiptV2, type ProvisionReceiptV2 } from "./provision-receipt.js";
import type { RuntimeRootPolicy } from "./schemas.js";
import {
  inspectSignerLeaseHeld,
  withSignerAuthority,
  type SignerLeaseHandle,
} from "./signer-lease.js";

const MAX_FRAME_BYTES = 16 * 1024;
const MAX_QUEUED_FRAMES = 4;
const MAX_JSON_DEPTH = 8;
const MAX_JSON_VALUES = 64;
const PRODUCTION_PROTOCOL_TIMEOUT_MS = 10_000;
const PRODUCTION_TERMINATION_TIMEOUT_MS = 5_000;
const UNIX_SOCKET_PATH_MAX_BYTES = 103;
const PRIVATE_DIRECTORY_MODE = 0o700;
const PRIVATE_SOCKET_MODE = 0o600;
const PRIVATE_EXECUTABLE_MODE = 0o700;
const PRIVATE_EXECUTABLE_SNAPSHOT_MODE = 0o500;
const MAX_AUTHENTICATED_EXECUTABLE_BYTES = 512 * 1024 * 1024;
const MAX_PROCESS_PROBE_BYTES = 4 * 1024;
const MAX_STOPPED_EVIDENCE_BYTES = 4 * 1024;
const MAX_PROCESS_PROBE_VISIBILITY_ATTEMPTS = 8;
const INHERITED_EXECUTABLE_FD = 5;
const CAPSULE_SCHEMA = "agng-aen-d1a-activation-capsule-v2";
const CAPSULE_KIND = "agng.aen.d1a.activation-capsule.v2";
const CAPSULE_AUTHORITY = "INHERITED_OPERATOR_CHANNEL_ONLY";
const REQUEST_KIND = "agng.aen.d1a.signing-gate-request.v2";
const RESPONSE_KIND = "agng.aen.d1a.signing-gate-response.v2";
const EXECUTABLE_PROBE_REQUEST_SCHEMA = "agng-aen-d1a-process-executable-probe-request-v1";
const EXECUTABLE_PROBE_RECEIPT_SCHEMA = "agng-aen-d1a-darwin-process-executable-identity-v1";
const EXECUTABLE_PROBE_RECEIPT_KIND = "agng.aen.d1a.darwin-process-executable-identity.v1";
const EXECUTABLE_PROBE_IDENTITY_DOMAIN = "agng/aen/d1a/darwin-process-executable-identity/v1";
const EXECUTABLE_PROBE_AUTHORITY = "EXACT_PROCESS_VNODE_BYTES_MATCH_EXPECTED_NONAUTHORIZING";
const STOPPED_EVIDENCE_SCHEMA = "agng-aen-d1a-stopped-checkpoint-v1";
const STOPPED_EVIDENCE_KIND = "agng.aen.d1a.stopped-checkpoint.v1";
const STOPPED_EVIDENCE_STATUS = "STOPPED_DURABLE_CHECKPOINT_NONAUTHORIZING";
const STOPPED_EVIDENCE_ACK_SCHEMA = "agng-aen-d1a-stopped-checkpoint-ack-v1";
const STOPPED_EVIDENCE_ACK_KIND = "agng.aen.d1a.stopped-checkpoint-ack.v1";
const STOPPED_EVIDENCE_ACK_STATUS = "STOPPED_EVIDENCE_ACCEPTED_NONAUTHORIZING";
const GENESIS_APP_STATE_SCHEMA = "agng-aen-d1a-genesis-app-state-v1";
const GENESIS_PROFILE = "D1A_COMET_ONLY_EMPTY_BLOCKS_V1";
const CANONICAL_CHAIN_ID = "agng-aen-devnet-1";
const CANONICAL_NATIVE_ASSET_ID = "aen:agng-aen-devnet-1:native:aagng:v1";
const GENESIS_HASH_DOMAIN = "agng/aen/d1a/genesis/v1";
const inFlightPreparedActivationHandles = new WeakSet<object>();

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);
const gitObjectSchema = z.string().regex(/^[a-f0-9]{40}$/u);
const identifierSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:@+-]*$/u);
const activationIdentifierSchema = z
  .string()
  .min(16)
  .max(128)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u);

const runtimeBindingSchema = z
  .object({
    runtimeRoot: z.string().min(1),
    genesisAppHashSha256: sha256Schema,
    nodeKeySha256: sha256Schema,
    validatorKeySha256: sha256Schema,
    signingStateSha256: sha256Schema,
  })
  .strict();

const genesisAppStateSchema = z
  .object({
    schemaVersion: z.literal(GENESIS_APP_STATE_SCHEMA),
    profile: z.literal(GENESIS_PROFILE),
    chainId: z.literal(CANONICAL_CHAIN_ID),
    nativeAssetCanonicalId: z.literal(CANONICAL_NATIVE_ASSET_ID),
    selfBondIdentityCommitment: z
      .object({
        kind: z.literal("NATIVE_AGNG_SELF_BOND_IDENTITY_COMMITMENT_ONLY"),
        baseDenom: z.literal("aagng"),
        amountBaseUnits: z.literal("100000000000000000000000"),
        consensusPublicKeyFingerprintSha256: sha256Schema,
        consensusPower: z.literal(1),
        bankBalanceCreated: z.literal(false),
        stakingValidatorCreated: z.literal(false),
        delegationCreated: z.literal(false),
        tokenWeightedPower: z.literal(false),
        spendable: z.literal(false),
      })
      .strict(),
  })
  .strict();

const activationHandleFieldsSchema = z
  .object({
    policy: z
      .object({
        lifecycleRoot: z.string().min(1),
        nodeRuntimeRoot: z.string().min(1),
        signerAuthorityRoot: z.string().min(1),
        repositoryRoot: z.string().min(1),
        synchronizedRoots: z.array(z.string().min(1)),
        expectedUid: z.number().int().nonnegative().optional(),
        runtimeInstanceId: activationIdentifierSchema,
        chainId: identifierSchema,
        genesisSha256: sha256Schema,
        candidateIdentitySha256: sha256Schema,
        sourceCommit: gitObjectSchema,
        sourceTree: gitObjectSchema,
        binarySha256: sha256Schema,
      })
      .strict(),
    claimId: activationIdentifierSchema,
    operationId: identifierSchema,
    action: z.enum(["START", "RESTART"]),
    owner: z
      .object({
        hostId: identifierSchema,
        pid: z.number().int().positive(),
        processStartId: identifierSchema,
      })
      .strict(),
    challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
    challengeSha256: sha256Schema,
    nonceSha256: sha256Schema,
  })
  .strict();

const preparedActivationHandleSchema = activationHandleFieldsSchema.extend({
  state: z.literal("CHALLENGE_ISSUED"),
});

const consumedActivationHandleSchema = activationHandleFieldsSchema.extend({
  state: z.literal("NONCE_CONSUMED"),
});

const requestSchema = z
  .object({
    schemaVersion: z.literal(2),
    kind: z.literal(REQUEST_KIND),
    phase: z.enum(["BEGIN", "END"]),
    sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    capsuleSha256: sha256Schema,
    operationState: z.enum(["PENDING", "SUCCEEDED", "FAILED"]),
  })
  .strict();

const stoppedEvidenceSchema = z
  .object({
    schemaVersion: z.literal(STOPPED_EVIDENCE_SCHEMA),
    kind: z.literal(STOPPED_EVIDENCE_KIND),
    status: z.literal(STOPPED_EVIDENCE_STATUS),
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
  })
  .strict()
  .superRefine((value, context) => {
    const zeroCheckpoint =
      value.checkpoint.height === 0 &&
      value.checkpoint.blockHashSha256 === "0".repeat(64) &&
      value.checkpoint.appHashSha256 === value.genesisAppHashSha256;
    const validInitialState =
      zeroCheckpoint &&
      value.signingHrs.height === 0 &&
      value.signingHrs.round === 0 &&
      value.signingHrs.step === 0;
    const validGenesisSigningAhead =
      zeroCheckpoint &&
      value.signingHrs.height === 1 &&
      value.signingHrs.step >= 1 &&
      value.signingHrs.step <= 3;
    const validCommittedHeight =
      value.checkpoint.height > 0 &&
      value.signingHrs.height === value.checkpoint.height &&
      value.signingHrs.step === 3;
    const validNextHeight =
      value.checkpoint.height > 0 &&
      value.signingHrs.height === value.checkpoint.height + 1 &&
      value.signingHrs.step >= 1 &&
      value.signingHrs.step <= 3;
    if (
      !validInitialState &&
      !validGenesisSigningAhead &&
      !validCommittedHeight &&
      !validNextHeight
    ) {
      context.addIssue({
        code: "custom",
        message: "stopped checkpoint/genesis app hash or signing HRS is inconsistent",
      });
    }
  });

type StoppedEvidenceMessage = z.infer<typeof stoppedEvidenceSchema>;

const canonicalUintSchema = z.string().regex(/^(?:0|[1-9][0-9]{0,19})$/u);
const canonicalPositiveIntSchema = z.string().regex(/^[1-9][0-9]{0,18}$/u);
const executableProbeReceiptSchema = z
  .object({
    schemaVersion: z.literal(EXECUTABLE_PROBE_RECEIPT_SCHEMA),
    kind: z.literal(EXECUTABLE_PROBE_RECEIPT_KIND),
    pid: z.number().int().positive(),
    parentPid: z.number().int().positive(),
    effectiveUid: z.number().int().nonnegative(),
    realUid: z.number().int().nonnegative(),
    startedUnixSeconds: z.number().int().positive(),
    startedUnixMicroseconds: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    executableDevice: canonicalUintSchema,
    executableInode: canonicalUintSchema,
    executableUid: z.number().int().nonnegative(),
    executableMode: z.literal(PRIVATE_EXECUTABLE_SNAPSHOT_MODE),
    executableLinkCount: z.literal(1),
    executableBytes: z.number().int().positive().max(MAX_AUTHENTICATED_EXECUTABLE_BYTES),
    executableMtimeNs: canonicalPositiveIntSchema,
    executableCtimeNs: canonicalPositiveIntSchema,
    executableSha256: sha256Schema,
    identitySha256: sha256Schema,
    activationAuthority: z.literal("NONE"),
    executableAuthority: z.literal(EXECUTABLE_PROBE_AUTHORITY),
  })
  .strict()
  .superRefine((value, context) => {
    if (Math.floor(value.startedUnixMicroseconds / 1_000_000) !== value.startedUnixSeconds) {
      context.addIssue({ code: "custom", message: "process-probe start identity is inconsistent" });
    }
  });

type GateRequest = z.infer<typeof requestSchema>;

export const INHERITED_SUPERVISOR_ERROR_CODES = [
  "AEN_INHERITED_SUPERVISOR_INPUT_INVALID",
  "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
  "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
  "AEN_INHERITED_SUPERVISOR_TRANSPORT_INVALID",
  "AEN_INHERITED_SUPERVISOR_SPAWN_FAILED",
  "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
  "AEN_INHERITED_SUPERVISOR_PROTOCOL_TIMEOUT",
  "AEN_INHERITED_SUPERVISOR_AUTHORITY_FAILED",
  "AEN_INHERITED_SUPERVISOR_LIFETIME_LOST",
  "AEN_INHERITED_SUPERVISOR_CHILD_EXITED",
] as const;

export type InheritedSupervisorErrorCode = (typeof INHERITED_SUPERVISOR_ERROR_CODES)[number];

export class InheritedSupervisorError extends Error {
  readonly code: InheritedSupervisorErrorCode;

  constructor(code: InheritedSupervisorErrorCode, detail: string, cause?: unknown) {
    super(`${code}: ${detail}`, cause === undefined ? undefined : { cause });
    this.name = "InheritedSupervisorError";
    this.code = code;
  }
}

export interface InheritedSupervisorRuntimeBinding {
  readonly runtimeRoot: string;
  readonly genesisAppHashSha256: string;
  readonly nodeKeySha256: string;
  readonly validatorKeySha256: string;
  readonly signingStateSha256: string;
}

export interface SuperviseInheritedD1ANodeInput {
  readonly materialization: A2PrelaunchPointOfUseMaterialization;
  readonly evidenceRootPolicy: RuntimeRootPolicy;
  /** Exact canonical bytes emitted by the D1A provisioner, without its stdout newline. */
  readonly provisionReceiptBytes: Uint8Array;
  readonly activation: PreparedActivationClaimHandle;
  readonly signerLease: SignerLeaseHandle;
  readonly socketRoot: string;
  readonly signal: AbortSignal;
}

interface ResolvedSuperviseInheritedD1ANodeInput extends Omit<
  SuperviseInheritedD1ANodeInput,
  "provisionReceiptBytes"
> {
  readonly runtimeBinding: InheritedSupervisorRuntimeBinding;
}

export interface InheritedSupervisorClosedReceipt {
  readonly schemaVersion: 2;
  readonly kind: "agng.aen.d1a.inherited-supervisor-closed-receipt.v2";
  readonly status: "CLOSED_PRIVATE_FD_SESSION_AFTER_REQUESTED_STOP_NONAUTHORIZING";
  readonly capsuleSha256: string;
  readonly activationNonceSha256: string;
  readonly completedSigningOperations: number;
  readonly childPidEvidenceOnly: number;
  readonly termination: "EXACT_CHILD_HANDLE_TERMINATED";
  readonly childExit: {
    readonly closeEventObserved: true;
    readonly stopRequestedBeforeExitObservation: true;
    readonly code: 0;
    readonly signal: null;
    readonly spawnErrorObserved: false;
    readonly sigtermIssued: false;
    readonly sigkillIssued: false;
  };
  readonly processIdentityAuthority: "EXACT_DARWIN_PROCESS_EXECUTABLE_AT_PRE_AND_POST_NONCE_GATES_NONAUTHORIZING";
  readonly processExecutableReceiptSha256: string;
  readonly processIdentitySha256: string;
  readonly stoppedCheckpoint: StoppedEvidenceMessage & {
    readonly canonicalMessageSha256: string;
    readonly canonicalMessageBytes: number;
    readonly observedAfterStopRequest: true;
    readonly observedBeforeChildClose: true;
  };
  readonly signingGateStop: StopDrainedSettlement;
  readonly activationAuthority: "NONE";
}

export interface InheritedSupervisorCompletedRun {
  readonly consumedActivation: ConsumedActivationClaimHandle;
  readonly receipt: InheritedSupervisorClosedReceipt;
  readonly activationAuthority: "NONE";
}

export interface D1AFixedRuntimeAuditBinding {
  readonly profile: "local-one";
  readonly chainId: "agng-aen-devnet-1";
  readonly runtimeInstanceId: string;
  readonly genesisTemplateSha256: string;
  readonly genesisSha256: string;
  readonly genesisAppHashSha256: string;
  readonly consensusPublicKeyFingerprintSha256: string;
  readonly candidateIdentitySha256: string;
  readonly sourceCommit: string;
  readonly sourceTree: string;
  readonly binarySha256: string;
  readonly twoBuildReceiptSha256: string;
  readonly binarySbomSha256: string;
  readonly releaseSecurityClosureSha256: string;
  readonly evidenceRootBindingSha256: string;
  readonly completeInventorySha256: string;
  readonly materializationIdentitySha256: string;
  readonly rpcRouteFingerprintSha256: string;
  readonly targetPlatform: "darwin/arm64";
  readonly composition: "COMETBFT_ONLY_ABCI_BOOTSTRAP";
  readonly cometbftVersion: "v1.0.1";
  readonly cgoEnabled: false;
}

export interface D1AFixedLiveObservation {
  readonly schemaVersion: 1;
  readonly kind: "agng.aen.d1a.fixed-live-observation.v1";
  readonly status: "COLLECTED_WHILE_AUTHENTICATED_CHILD_ALIVE_NONAUTHORIZING";
  readonly runtimeBinding: D1AFixedRuntimeAuditBinding;
  readonly listenerInventoryBefore: D1AProcessListenerInventoryReceipt;
  readonly routes: D1ALoopbackRouteProbeReceipt;
  readonly finality: D1ALoopbackFinalityReceipt;
  readonly listenerInventoryAfter: D1AProcessListenerInventoryReceipt;
  readonly transcriptSha256: string;
  readonly activationAuthority: "NONE";
  readonly runtimeAcceptance: "NOT_AUDITED";
}

export interface InheritedSupervisorObservedRun extends InheritedSupervisorCompletedRun {
  readonly liveObservation: D1AFixedLiveObservation;
}

const authenticatedD1ALiveSessions = new WeakSet<object>();

interface AuthenticatedD1ALiveSession {
  readonly runtimeBinding: D1AFixedRuntimeAuditBinding;
  readonly expectedProcess: ReturnType<typeof bindExpectedDarwinProcessIdentity>;
  readonly activationAuthority: "NONE";
  readonly runtimeAcceptance: "NOT_AUDITED";
}

export type InheritedSupervisorProtocolEvent =
  | "CAPSULE_SENT"
  | "BEGIN_RECEIVED"
  | "STOPPING_SENT"
  | "GRANTED_SENT"
  | "END_RECEIVED"
  | "COMPLETED_SENT";

interface SupervisorSocketPair {
  readonly child: Socket;
  readonly supervisor: Socket;
}

interface OwnedUnixSocketPathIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly uid: bigint;
}

interface ChildExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly spawnError?: unknown;
}

interface ChildDeathState {
  observed: boolean;
}

type SigningGatePhase =
  | "IDLE"
  | "BEGIN_UNGRANTED"
  | "GRANT_IN_FLIGHT"
  | "GRANTED"
  | "END_RECEIVED"
  | "COMPLETION_IN_FLIGHT";

interface StopRequestState {
  requested: boolean;
  phase: SigningGatePhase;
  activeSequence: number | null;
  readonly requestedSignal: Promise<void>;
  request: () => void;
}

interface StopDrainedSettlement {
  readonly kind: "STOP_DRAINED";
  readonly phase: "IDLE";
  readonly activeSequence: null;
}

interface CollectedStoppedEvidence {
  readonly body: Buffer;
  readonly observedAfterStopRequest: true;
  readonly observedBeforeChildClose: true;
}

interface ChildTerminationObservation {
  readonly exit: ChildExit;
  readonly sigtermIssued: boolean;
  readonly sigkillIssued: boolean;
}

interface CleanChildTerminationObservation extends ChildTerminationObservation {
  readonly exit: {
    readonly code: 0;
    readonly signal: null;
  };
  readonly sigtermIssued: false;
  readonly sigkillIssued: false;
}

interface AuthenticatedExecutableIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly uid: bigint;
  readonly mode: bigint;
  readonly nlink: bigint;
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly sha256: string;
}

interface AuthenticatedExecutable {
  readonly handle: FileHandle;
  identity: AuthenticatedExecutableIdentity;
  launchPath: string | null;
}

interface SpawnedExecutableAttestation {
  readonly canonicalReceipt: string;
  readonly receiptSha256: string;
  readonly processIdentitySha256: string;
  readonly process?: Readonly<{
    pid: number;
    parentPid: number;
    effectiveUid: number;
    realUid: number;
    startedUnixSeconds: number;
    startedUnixMicroseconds: number;
  }>;
}

interface SupervisorDependencies {
  readonly executable: AuthenticatedExecutable;
  readonly runtimeAuditBinding?: D1AFixedRuntimeAuditBinding;
  readonly protocolTimeoutMs: number;
  readonly terminationTimeoutMs: number;
  readonly assertExecutableStable: () => Promise<void>;
  readonly spawnChild: (gate: Socket, lifetime: Socket, stoppedEvidence: Socket) => ChildProcess;
  readonly attestSpawnedExecutable: (
    child: ChildProcess,
    phase: "PRE_NONCE" | "POST_NONCE",
  ) => Promise<SpawnedExecutableAttestation>;
  readonly releaseExecutableLaunchPath: () => Promise<void>;
  readonly inspectPreparedActivation: (
    handle: PreparedActivationClaimHandle,
  ) => Promise<ActivationJournalInspection>;
  readonly assertSignerLeaseHeld: (handle: SignerLeaseHandle) => Promise<void>;
  readonly consumeActivation: (
    handle: PreparedActivationClaimHandle,
  ) => Promise<ConsumedActivationClaimHandle>;
  readonly verifyConsumedActivation: (
    handle: ConsumedActivationClaimHandle,
  ) => Promise<ConsumedActivationClaimHandle>;
  readonly holdSignerAuthority: <T>(
    handle: SignerLeaseHandle,
    operation: (signal: AbortSignal) => T | Promise<T>,
  ) => Promise<T>;
  readonly onProtocolEvent?: (event: InheritedSupervisorProtocolEvent) => void;
  readonly observeAuthenticatedLiveSession?: (
    session: AuthenticatedD1ALiveSession,
  ) => Promise<D1AFixedLiveObservation>;
  readonly onChildSpawned?: (pid: number) => void;
  readonly beforeInheritedExecutableSpawn?: (launchPath: string | null) => void | Promise<void>;
  readonly signalChild: (child: ChildProcess, signal: "SIGTERM" | "SIGKILL") => boolean;
}

export interface SuperviseInheritedD1AFixtureForTestOnlyInput extends Omit<
  SuperviseInheritedD1ANodeInput,
  "materialization" | "evidenceRootPolicy"
> {
  readonly fixtureExecutablePath: string;
  readonly runtimeBinding: InheritedSupervisorRuntimeBinding;
}

type ResolvedSuperviseInheritedD1AFixtureForTestOnlyInput = Omit<
  SuperviseInheritedD1AFixtureForTestOnlyInput,
  "provisionReceiptBytes"
>;

/** @internal Portable-test seam. Production callers cannot supply these callbacks. */
export interface InheritedSupervisorTestDependencies {
  readonly protocolTimeoutMs?: number;
  readonly terminationTimeoutMs?: number;
  readonly inspectPreparedActivation: (
    handle: PreparedActivationClaimHandle,
  ) => Promise<ActivationJournalInspection>;
  readonly assertSignerLeaseHeld: (handle: SignerLeaseHandle) => Promise<void>;
  readonly consumeActivation: (
    handle: PreparedActivationClaimHandle,
  ) => Promise<ConsumedActivationClaimHandle>;
  readonly verifyConsumedActivation: (
    handle: ConsumedActivationClaimHandle,
  ) => Promise<ConsumedActivationClaimHandle>;
  readonly holdSignerAuthority: <T>(
    handle: SignerLeaseHandle,
    operation: (signal: AbortSignal) => T | Promise<T>,
  ) => Promise<T>;
  readonly onProtocolEvent?: (event: InheritedSupervisorProtocolEvent) => void;
  readonly onChildSpawned?: (pid: number) => void;
  readonly beforeInheritedExecutableSpawn?: (launchPath: string | null) => void | Promise<void>;
  readonly attestSpawnedExecutableForTestOnly?: (
    childPid: number,
    phase: "PRE_NONCE" | "POST_NONCE",
  ) => void | string | Promise<void | string>;
  readonly signalChildForTestOnly?: (childPid: number, signal: "SIGTERM" | "SIGKILL") => boolean;
}

function fail(code: InheritedSupervisorErrorCode, detail: string, cause?: unknown): never {
  throw new InheritedSupervisorError(code, detail, cause);
}

function normalizeError(value: unknown, code: InheritedSupervisorErrorCode, detail: string): Error {
  return value instanceof Error ? value : new InheritedSupervisorError(code, detail, value);
}

function sha256(body: Uint8Array | string): string {
  return createHash("sha256").update(body).digest("hex");
}

function framedSha256(domain: string, fields: readonly Uint8Array[]): string {
  const hash = createHash("sha256");
  for (const value of [Buffer.from(domain, "utf8"), ...fields.map((field) => Buffer.from(field))]) {
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(value.byteLength));
    hash.update(length);
    hash.update(value);
  }
  return hash.digest("hex");
}

function genesisAppHashSha256(genesis: Uint8Array): string {
  let text: string;
  let decoded: unknown;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(genesis);
    assertNoDuplicateJsonKeys(text);
    decoded = JSON.parse(text);
  } catch (error) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "fixed runtime genesis is not exact duplicate-free UTF-8 JSON",
      error,
    );
  }
  if (typeof decoded !== "object" || decoded === null || !("app_state" in decoded)) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "fixed runtime genesis omits its application state",
    );
  }
  const parsed = genesisAppStateSchema.safeParse(
    (decoded as { readonly app_state?: unknown }).app_state,
  );
  if (!parsed.success) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "fixed runtime genesis application state is not the exact transaction-disabled D1A state",
      parsed.error,
    );
  }
  const commitment = parsed.data.selfBondIdentityCommitment;
  const canonical = Buffer.from(
    JSON.stringify({
      schemaVersion: parsed.data.schemaVersion,
      profile: parsed.data.profile,
      chainId: parsed.data.chainId,
      nativeAssetCanonicalId: parsed.data.nativeAssetCanonicalId,
      selfBondIdentityCommitment: {
        kind: commitment.kind,
        baseDenom: commitment.baseDenom,
        amountBaseUnits: commitment.amountBaseUnits,
        consensusPublicKeyFingerprintSha256: commitment.consensusPublicKeyFingerprintSha256,
        consensusPower: commitment.consensusPower,
        bankBalanceCreated: commitment.bankBalanceCreated,
        stakingValidatorCreated: commitment.stakingValidatorCreated,
        delegationCreated: commitment.delegationCreated,
        tokenWeightedPower: commitment.tokenWeightedPower,
        spendable: commitment.spendable,
      },
    }),
    "utf8",
  );
  const initialHeight = Buffer.alloc(8);
  initialHeight.writeBigInt64BE(1n);
  return framedSha256(GENESIS_HASH_DOMAIN, [
    Buffer.from(CANONICAL_CHAIN_ID, "utf8"),
    initialHeight,
    canonical,
  ]);
}

function mode(stats: BigIntStats): number {
  return Number(stats.mode & 0o777n);
}

function exactOwner(
  left: { hostId: string; pid: number; processStartId: string },
  right: {
    hostId: string;
    pid: number;
    processStartId: string;
  },
): boolean {
  return (
    left.hostId === right.hostId &&
    left.pid === right.pid &&
    left.processStartId === right.processStartId
  );
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === code
  );
}

function requireAbortSignal(signal: AbortSignal): void {
  if (
    signal === null ||
    typeof signal !== "object" ||
    typeof signal.addEventListener !== "function" ||
    typeof signal.aborted !== "boolean"
  ) {
    fail("AEN_INHERITED_SUPERVISOR_INPUT_INVALID", "an explicit AbortSignal is required");
  }
}

function normalizeAbsolutePath(value: string, label: string): string {
  if (!path.isAbsolute(value) || path.normalize(value) !== value) {
    fail("AEN_INHERITED_SUPERVISOR_INPUT_INVALID", `${label} must be an exact absolute path`);
  }
  return value;
}

function parseRuntimeBinding(input: InheritedSupervisorRuntimeBinding) {
  const parsed = runtimeBindingSchema.safeParse(input);
  if (!parsed.success) {
    fail(
      "AEN_INHERITED_SUPERVISOR_INPUT_INVALID",
      "runtime binding does not satisfy its closed schema",
      parsed.error,
    );
  }
  return Object.freeze({
    ...parsed.data,
    runtimeRoot: normalizeAbsolutePath(parsed.data.runtimeRoot, "runtime root"),
  });
}

function fixedRuntimeAuditBinding(
  materialization: A2PrelaunchPointOfUseMaterialization,
  receipt: ProvisionReceiptV2,
  runtime: InheritedSupervisorRuntimeBinding,
): D1AFixedRuntimeAuditBinding {
  const candidate = materialization.candidate;
  return Object.freeze({
    profile: "local-one",
    chainId: receipt.chainId,
    runtimeInstanceId: receipt.runtimeInstanceId,
    genesisTemplateSha256: candidate.genesis.template.sha256,
    genesisSha256: receipt.genesisSha256,
    genesisAppHashSha256: runtime.genesisAppHashSha256,
    consensusPublicKeyFingerprintSha256: receipt.consensusPublicKeyFingerprintSha256,
    candidateIdentitySha256: materialization.candidateIdentitySha256,
    sourceCommit: candidate.releaseIdentity.sourceCommit,
    sourceTree: candidate.releaseIdentity.sourceTree,
    binarySha256: candidate.node.binarySha256,
    twoBuildReceiptSha256: candidate.build.twoBuildReceipt.sha256,
    binarySbomSha256: candidate.build.binarySbom.sha256,
    releaseSecurityClosureSha256: candidate.build.releaseSecurityClosure.sha256,
    evidenceRootBindingSha256: materialization.evidenceRootBindingSha256,
    completeInventorySha256: materialization.completeInventorySha256,
    materializationIdentitySha256: materialization.materializationIdentitySha256,
    rpcRouteFingerprintSha256: candidate.compiledSurface.rpcSurface.routeFingerprintSha256,
    targetPlatform: candidate.build.targetPlatform,
    composition: candidate.node.composition,
    cometbftVersion: candidate.node.cometbftVersion,
    cgoEnabled: candidate.build.cgoEnabled,
  });
}

function mintAuthenticatedD1ALiveSession(input: {
  readonly runtimeBinding: D1AFixedRuntimeAuditBinding;
  readonly attestation: SpawnedExecutableAttestation;
}): AuthenticatedD1ALiveSession {
  if (input.attestation.process === undefined) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "authenticated live observation requires the full exact process identity",
    );
  }
  const session = Object.freeze({
    runtimeBinding: input.runtimeBinding,
    expectedProcess: bindExpectedDarwinProcessIdentity({
      ...input.attestation.process,
      authenticatedExecutableIdentitySha256: input.attestation.processIdentitySha256,
    }),
    activationAuthority: "NONE" as const,
    runtimeAcceptance: "NOT_AUDITED" as const,
  });
  authenticatedD1ALiveSessions.add(session);
  return session;
}

async function collectFixedLiveObservation(
  session: AuthenticatedD1ALiveSession,
  listenerProbe: DarwinListenerProbeSession,
): Promise<D1AFixedLiveObservation> {
  if (!authenticatedD1ALiveSessions.has(session)) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "live observation session was not minted by the authenticated supervisor",
    );
  }
  const rpcInput = Object.freeze({
    runtimeBinding: session.runtimeBinding,
    expectedProcessIdentity: Object.freeze({
      pid: session.expectedProcess.pid,
      processIdentitySha256: session.expectedProcess.authenticatedExecutableIdentitySha256,
    }),
  });
  const baseline = await collectD1ALoopbackFinalizedHead(rpcInput);
  const listenerInventoryBefore = (
    await collectDarwinListenerInventory({
      session: listenerProbe,
      expectedProcess: session.expectedProcess,
      observedFinalizedHeight: baseline.height,
    })
  ).receipt;
  const { routeProbe: routes, finality } = await collectD1ALoopbackRpcEvidenceAfter(
    rpcInput,
    baseline,
  );
  const listenerInventoryAfter = (
    await collectDarwinListenerInventory({
      session: listenerProbe,
      expectedProcess: session.expectedProcess,
      observedFinalizedHeight: finality.last.height,
    })
  ).receipt;
  if (
    listenerInventoryBefore.observationInvocationSha256 ===
      listenerInventoryAfter.observationInvocationSha256 ||
    listenerInventoryBefore.nativeInventorySha256 ===
      listenerInventoryAfter.nativeInventorySha256 ||
    listenerInventoryBefore.receiptSha256 === listenerInventoryAfter.receiptSha256 ||
    listenerInventoryBefore.observedAtFinalizedHeight >=
      listenerInventoryAfter.observedAtFinalizedHeight
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
      "fixed live observation did not produce two distinct ordered listener receipts",
    );
  }
  const transcriptSha256 = framedSha256("AGNG_AEN_D1A_FIXED_LIVE_OBSERVATION_V2\0", [
    Buffer.from(listenerInventoryBefore.observationInvocationSha256, "utf8"),
    Buffer.from(listenerInventoryBefore.receiptSha256, "utf8"),
    Buffer.from(routes.receiptSha256, "utf8"),
    Buffer.from(finality.receiptSha256, "utf8"),
    Buffer.from(listenerInventoryAfter.observationInvocationSha256, "utf8"),
    Buffer.from(listenerInventoryAfter.receiptSha256, "utf8"),
  ]);
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.fixed-live-observation.v1",
    status: "COLLECTED_WHILE_AUTHENTICATED_CHILD_ALIVE_NONAUTHORIZING",
    runtimeBinding: session.runtimeBinding,
    listenerInventoryBefore,
    routes,
    finality,
    listenerInventoryAfter,
    transcriptSha256,
    activationAuthority: "NONE",
    runtimeAcceptance: "NOT_AUDITED",
  });
}

function parsePreparedActivationHandle(
  input: PreparedActivationClaimHandle,
): PreparedActivationClaimHandle {
  const parsed = preparedActivationHandleSchema.safeParse(input);
  if (!parsed.success) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "prepared activation handle does not satisfy its closed schema",
      parsed.error,
    );
  }
  if (
    sha256(parsed.data.challenge) !== parsed.data.challengeSha256 ||
    sha256(parsed.data.nonce) !== parsed.data.nonceSha256 ||
    parsed.data.policy.sourceCommit === parsed.data.policy.sourceTree
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "prepared activation capability or release identities are internally inconsistent",
    );
  }
  return input;
}

function parseConsumedActivationHandle(
  input: ConsumedActivationClaimHandle,
): ConsumedActivationClaimHandle {
  const parsed = consumedActivationHandleSchema.safeParse(input);
  if (!parsed.success) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "consumed activation handle does not satisfy its closed schema",
      parsed.error,
    );
  }
  if (
    sha256(parsed.data.challenge) !== parsed.data.challengeSha256 ||
    sha256(parsed.data.nonce) !== parsed.data.nonceSha256 ||
    parsed.data.policy.sourceCommit === parsed.data.policy.sourceTree
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "consumed activation capability or release identities are internally inconsistent",
    );
  }
  return input;
}

function acquireInFlightPreparedActivationHandle(
  handle: PreparedActivationClaimHandle,
): () => void {
  if (inFlightPreparedActivationHandles.has(handle)) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "the exact prepared activation handle already has one in-flight supervisor",
    );
  }
  // Both public begin paths call this synchronously before their first
  // promise-returning operation. It prevents a same-process duplicate spawn;
  // the durable nonce journal remains the cross-process authority boundary.
  inFlightPreparedActivationHandles.add(handle);
  let released = false;
  return () => {
    if (!released) {
      released = true;
      inFlightPreparedActivationHandles.delete(handle);
    }
  };
}

function parseProvisionReceiptBytes(input: unknown): ProvisionReceiptV2 {
  if (!(input instanceof Uint8Array)) {
    fail("AEN_INHERITED_SUPERVISOR_INPUT_INVALID", "exact provision receipt bytes are required");
  }
  try {
    // Copy synchronously so neither the verifier nor the asynchronous launch
    // path retains caller-owned mutable receipt storage.
    return verifyProvisionReceiptV2(Uint8Array.from(input));
  } catch (error) {
    if (error instanceof InheritedSupervisorError) throw error;
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "provision receipt bytes are not the exact canonical v2 receipt",
      error,
    );
  }
}

function assertProvisionReceiptActivationSignerBindings(
  receipt: ProvisionReceiptV2,
  activation: PreparedActivationClaimHandle,
  signerLease: SignerLeaseHandle,
): void {
  const lease = signerLease.lease;
  const registry = signerLease.registryPolicy;
  if (
    receipt.chainId !== activation.policy.chainId ||
    receipt.chainId !== lease.chainId ||
    receipt.chainId !== registry.chainId ||
    receipt.genesisSha256 !== activation.policy.genesisSha256 ||
    receipt.genesisSha256 !== lease.genesisSha256 ||
    receipt.genesisSha256 !== registry.genesisSha256 ||
    receipt.runtimeInstanceId !== activation.policy.runtimeInstanceId ||
    receipt.runtimeInstanceId !== lease.runtimeInstanceId ||
    receipt.runtimeInstanceId !== registry.runtimeInstanceId ||
    receipt.consensusPublicKeyFingerprintSha256 !== lease.fingerprint
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "provision receipt is not bound to the exact activation and signer-registry domain",
    );
  }
}

function assertProvisionReceiptBindings(
  receipt: ProvisionReceiptV2,
  materialization: A2PrelaunchPointOfUseMaterialization,
  activation: PreparedActivationClaimHandle,
  signerLease: SignerLeaseHandle,
): void {
  assertProvisionReceiptActivationSignerBindings(receipt, activation, signerLease);
  if (
    receipt.chainId !== materialization.candidate.genesis.cosmosChainId ||
    receipt.genesisSha256 !== materialization.candidate.genesis.resolvedInstance.sha256
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "provision receipt is not bound to the exact materialized candidate",
    );
  }
}

function assertCrossDomainBindings(
  activation: PreparedActivationClaimHandle | ConsumedActivationClaimHandle,
  signerLease: SignerLeaseHandle,
  runtimeBinding: Readonly<InheritedSupervisorRuntimeBinding>,
): void {
  const lease = signerLease.lease;
  const policy = signerLease.registryPolicy;
  if (
    activation.policy.runtimeInstanceId !== lease.runtimeInstanceId ||
    activation.policy.runtimeInstanceId !== policy.runtimeInstanceId ||
    activation.policy.chainId !== lease.chainId ||
    activation.policy.chainId !== policy.chainId ||
    activation.policy.genesisSha256 !== lease.genesisSha256 ||
    activation.policy.genesisSha256 !== policy.genesisSha256 ||
    activation.policy.signerAuthorityRoot !== policy.authorityRoot ||
    activation.policy.nodeRuntimeRoot !== policy.runtimeRoot ||
    activation.policy.nodeRuntimeRoot !== runtimeBinding.runtimeRoot ||
    !exactOwner(activation.owner, lease.owner)
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "activation, signer lease, and runtime binding do not describe one exact authority domain",
    );
  }
}

async function assertDurablePreparedActivation(
  handle: PreparedActivationClaimHandle,
  inspect: SupervisorDependencies["inspectPreparedActivation"],
): Promise<void> {
  const observed = await inspect(handle);
  const active = observed.activeClaim;
  if (
    observed.activationAuthority !== "NONE" ||
    active === null ||
    active.phase !== "CHALLENGE_ISSUED" ||
    active.claimId !== handle.claimId ||
    active.operationId !== handle.operationId ||
    active.action !== handle.action ||
    active.runtimeInstanceId !== handle.policy.runtimeInstanceId ||
    active.chainId !== handle.policy.chainId ||
    active.genesisSha256 !== handle.policy.genesisSha256 ||
    active.candidateIdentitySha256 !== handle.policy.candidateIdentitySha256 ||
    active.sourceCommit !== handle.policy.sourceCommit ||
    active.sourceTree !== handle.policy.sourceTree ||
    active.binarySha256 !== handle.policy.binarySha256 ||
    active.challengeSha256 !== handle.challengeSha256 ||
    active.nonceSha256 !== handle.nonceSha256 ||
    !exactOwner(active.owner, handle.owner)
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "durable activation journal is not at the exact challenge-issued claim",
    );
  }
}

function assertConsumedDerivedFromPrepared(
  prepared: PreparedActivationClaimHandle,
  consumed: ConsumedActivationClaimHandle,
): void {
  if (
    !Object.isFrozen(consumed) ||
    consumed.claimId !== prepared.claimId ||
    consumed.operationId !== prepared.operationId ||
    consumed.action !== prepared.action ||
    consumed.owner !== prepared.owner ||
    consumed.policy !== prepared.policy ||
    consumed.challenge !== prepared.challenge ||
    consumed.nonce !== prepared.nonce ||
    consumed.challengeSha256 !== prepared.challengeSha256 ||
    consumed.nonceSha256 !== prepared.nonceSha256
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "nonce consumption did not return the exact frozen successor handle",
    );
  }
}

async function verifyExactConsumedActivation(
  handle: ConsumedActivationClaimHandle,
  verify: SupervisorDependencies["verifyConsumedActivation"],
): Promise<void> {
  const observed = parseConsumedActivationHandle(await verify(handle));
  if (observed !== handle || !Object.isFrozen(observed)) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "point-of-use consumed-nonce verifier did not retain the exact frozen handle",
    );
  }
}

async function assertPrivateDirectory(absolutePath: string): Promise<void> {
  const normalized = normalizeAbsolutePath(absolutePath, "socket root");
  let stats: BigIntStats;
  let resolved: string;
  try {
    [stats, resolved] = await Promise.all([
      lstat(normalized, { bigint: true }),
      realpath(normalized),
    ]);
  } catch (error) {
    fail("AEN_INHERITED_SUPERVISOR_TRANSPORT_INVALID", "socket root is unavailable", error);
  }
  const uid = typeof process.getuid === "function" ? process.getuid() : -1;
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    resolved !== normalized ||
    stats.uid !== BigInt(uid) ||
    mode(stats) !== PRIVATE_DIRECTORY_MODE
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_TRANSPORT_INVALID",
      "socket root must be one exact owner-only real directory",
    );
  }
}

async function assertPrivateExecutable(executablePath: string): Promise<void> {
  const normalized = normalizeAbsolutePath(executablePath, "fixture executable");
  let stats: BigIntStats;
  let resolved: string;
  try {
    [stats, resolved] = await Promise.all([
      lstat(normalized, { bigint: true }),
      realpath(normalized),
    ]);
  } catch (error) {
    fail("AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID", "executable is unavailable", error);
  }
  const uid = typeof process.getuid === "function" ? process.getuid() : -1;
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    resolved !== normalized ||
    stats.uid !== BigInt(uid) ||
    stats.nlink !== 1n ||
    mode(stats) !== PRIVATE_EXECUTABLE_MODE ||
    (mode(stats) & constants.S_IXUSR) === 0
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "executable must remain one owner-only, nonlinked regular file",
    );
  }
}

function executableIdentity(
  stats: BigIntStats,
  executableSha256: string,
): AuthenticatedExecutableIdentity {
  return {
    dev: stats.dev,
    ino: stats.ino,
    uid: stats.uid,
    mode: stats.mode,
    nlink: stats.nlink,
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
    sha256: executableSha256,
  };
}

function sameExecutableIdentity(
  left: AuthenticatedExecutableIdentity,
  right: AuthenticatedExecutableIdentity,
): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.uid === right.uid &&
    left.mode === right.mode &&
    left.nlink === right.nlink &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs &&
    left.sha256 === right.sha256
  );
}

async function readOpenExecutable(handle: FileHandle, size: bigint): Promise<Buffer> {
  if (size < 1n || size > BigInt(MAX_AUTHENTICATED_EXECUTABLE_BYTES)) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "authenticated executable size exceeds its fixed positive bound",
    );
  }
  const body = Buffer.alloc(Number(size));
  let offset = 0;
  while (BigInt(offset) < size) {
    const length = Math.min(64 * 1024, Number(size - BigInt(offset)));
    const { bytesRead } = await handle.read(body, offset, length, offset);
    if (bytesRead !== length) {
      fail(
        "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
        "authenticated executable ended during descriptor hashing",
      );
    }
    offset += bytesRead;
  }
  return body;
}

async function hashOpenExecutable(handle: FileHandle, size: bigint): Promise<string> {
  return sha256(await readOpenExecutable(handle, size));
}

async function openAuthenticatedExecutable(
  executablePath: string,
  snapshotRoot: string,
  expected?: A2MaterializedFileIdentity,
): Promise<AuthenticatedExecutable> {
  const normalized = normalizeAbsolutePath(executablePath, "authenticated executable");
  await Promise.all([assertPrivateExecutable(normalized), assertPrivateDirectory(snapshotRoot)]);
  let source: FileHandle | undefined;
  let staging: FileHandle | undefined;
  let inherited: FileHandle | undefined;
  let stagingPath: string | undefined;
  let stagingIdentity: BigIntStats | undefined;
  try {
    source = await open(normalized, constants.O_RDONLY | constants.O_NOFOLLOW);
    const before = await source.stat({ bigint: true });
    const [pathname, resolved] = await Promise.all([
      lstat(normalized, { bigint: true }),
      realpath(normalized),
    ]);
    const uid = typeof process.getuid === "function" ? process.getuid() : -1;
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.dev !== pathname.dev ||
      before.ino !== pathname.ino ||
      before.uid !== BigInt(uid) ||
      before.nlink !== 1n ||
      mode(before) !== PRIVATE_EXECUTABLE_MODE ||
      resolved !== normalized
    ) {
      fail(
        "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
        "authenticated executable descriptor does not match its exact owner-only pathname",
      );
    }
    const body = await readOpenExecutable(source, before.size);
    const executableSha256 = sha256(body);
    const after = await source.stat({ bigint: true });
    const sourceIdentity = executableIdentity(before, executableSha256);
    if (!sameExecutableIdentity(sourceIdentity, executableIdentity(after, executableSha256))) {
      fail(
        "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
        "authenticated executable changed while its descriptor was opened",
      );
    }
    if (
      expected !== undefined &&
      (before.size !== BigInt(expected.bytes) ||
        executableSha256 !== expected.sha256 ||
        before.uid !== BigInt(expected.ownerUid) ||
        mode(before) !== expected.mode ||
        before.nlink !== BigInt(expected.hardLinkCount) ||
        expected.type !== "REGULAR_FILE")
    ) {
      fail(
        "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
        "authenticated executable descriptor differs from the A2 materialized identity",
      );
    }

    stagingPath = path.join(
      snapshotRoot,
      `.agng-inherited-executable-${randomBytes(16).toString("hex")}`,
    );
    staging = await open(
      stagingPath,
      constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | constants.O_NOFOLLOW,
      PRIVATE_EXECUTABLE_SNAPSHOT_MODE,
    );
    await staging.writeFile(body);
    await staging.sync();
    const staged = await staging.stat({ bigint: true });
    if (
      !staged.isFile() ||
      staged.uid !== BigInt(uid) ||
      staged.nlink !== 1n ||
      staged.size !== before.size ||
      mode(staged) !== PRIVATE_EXECUTABLE_SNAPSHOT_MODE
    ) {
      fail(
        "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
        "private inherited-executable snapshot has an invalid kernel identity",
      );
    }
    stagingIdentity = staged;
    inherited = await open(stagingPath, constants.O_RDONLY | constants.O_NOFOLLOW);
    const inheritedBefore = await inherited.stat({ bigint: true });
    const snapshotPathIdentity = await lstat(stagingPath, { bigint: true });
    const inheritedSha256 = await hashOpenExecutable(inherited, inheritedBefore.size);
    const inheritedAfter = await inherited.stat({ bigint: true });
    if (
      inheritedBefore.dev !== staged.dev ||
      inheritedBefore.ino !== staged.ino ||
      snapshotPathIdentity.dev !== staged.dev ||
      snapshotPathIdentity.ino !== staged.ino ||
      !sameExecutableIdentity(
        executableIdentity(inheritedBefore, inheritedSha256),
        executableIdentity(inheritedAfter, inheritedSha256),
      ) ||
      inheritedSha256 !== executableSha256
    ) {
      fail(
        "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
        "private inherited-executable snapshot differs from authenticated bytes",
      );
    }
    await staging.close();
    staging = undefined;
    await source.close();
    source = undefined;
    if (process.platform === "darwin") {
      const retainedPath = stagingPath;
      const retained = await inherited.stat({ bigint: true });
      if (
        retained.nlink !== 1n ||
        retained.uid !== BigInt(uid) ||
        retained.size !== before.size ||
        mode(retained) !== PRIVATE_EXECUTABLE_SNAPSHOT_MODE
      ) {
        fail(
          "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
          "Darwin executable snapshot is not one retained owner-only launch vnode",
        );
      }
      stagingPath = undefined;
      return {
        handle: inherited,
        identity: executableIdentity(retained, inheritedSha256),
        launchPath: retainedPath,
      };
    }
    if (process.platform !== "linux") {
      fail(
        "AEN_INHERITED_SUPERVISOR_SPAWN_FAILED",
        "the current platform has no reviewed authenticated executable handoff",
      );
    }
    await unlink(stagingPath);
    await lstat(stagingPath).then(
      () =>
        fail(
          "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
          "private inherited-executable snapshot pathname survived unlink",
        ),
      (error: unknown) => {
        if (!isErrno(error, "ENOENT")) throw error;
      },
    );
    stagingPath = undefined;
    const unlinked = await inherited.stat({ bigint: true });
    if (
      unlinked.nlink !== 0n ||
      unlinked.uid !== BigInt(uid) ||
      unlinked.size !== before.size ||
      mode(unlinked) !== PRIVATE_EXECUTABLE_SNAPSHOT_MODE
    ) {
      fail(
        "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
        "inherited executable is not one unreachable read-only kernel snapshot",
      );
    }
    return {
      handle: inherited,
      identity: executableIdentity(unlinked, inheritedSha256),
      launchPath: null,
    };
  } catch (error) {
    await Promise.allSettled([
      ...(inherited === undefined ? [] : [inherited.close()]),
      ...(staging === undefined ? [] : [staging.close()]),
      ...(source === undefined ? [] : [source.close()]),
    ]);
    if (stagingPath !== undefined && stagingIdentity !== undefined) {
      await lstat(stagingPath, { bigint: true }).then(
        async (observed) => {
          if (
            observed.isFile() &&
            observed.dev === stagingIdentity?.dev &&
            observed.ino === stagingIdentity.ino &&
            observed.uid === stagingIdentity.uid
          ) {
            await unlink(stagingPath!);
          }
        },
        () => undefined,
      );
    }
    throw error;
  }
}

async function assertAuthenticatedExecutableStable(
  executable: AuthenticatedExecutable,
): Promise<void> {
  const before = await executable.handle.stat({ bigint: true });
  const executableSha256 = await hashOpenExecutable(executable.handle, before.size);
  const after = await executable.handle.stat({ bigint: true });
  let pathStable = executable.launchPath === null;
  if (executable.launchPath !== null) {
    const [pathname, resolved] = await Promise.all([
      lstat(executable.launchPath, { bigint: true }),
      realpath(executable.launchPath),
    ]);
    pathStable =
      resolved === executable.launchPath &&
      sameExecutableIdentity(executable.identity, executableIdentity(pathname, executableSha256));
  }
  if (
    !pathStable ||
    !sameExecutableIdentity(executable.identity, executableIdentity(before, executableSha256)) ||
    !sameExecutableIdentity(executable.identity, executableIdentity(after, executableSha256))
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "authenticated executable descriptor changed after point-of-use capture",
    );
  }
}

async function releaseAuthenticatedExecutableLaunchPath(
  executable: AuthenticatedExecutable,
): Promise<void> {
  const launchPath = executable.launchPath;
  if (launchPath === null) return;
  const observed = await lstat(launchPath, { bigint: true });
  if (
    !sameExecutableIdentity(
      executable.identity,
      executableIdentity(observed, executable.identity.sha256),
    )
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "BLOCKED_CRITICAL_RETAINED_EXECUTABLE_PATH: refusing to unlink a substituted executable launch pathname",
    );
  }
  await unlink(launchPath);
  await lstat(launchPath).then(
    () =>
      fail(
        "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
        "authenticated executable launch pathname survived exact unlink",
      ),
    (error: unknown) => {
      if (!isErrno(error, "ENOENT")) throw error;
    },
  );
  const unlinked = await executable.handle.stat({ bigint: true });
  const executableSha256 = await hashOpenExecutable(executable.handle, unlinked.size);
  if (
    unlinked.dev !== executable.identity.dev ||
    unlinked.ino !== executable.identity.ino ||
    unlinked.uid !== executable.identity.uid ||
    unlinked.nlink !== 0n ||
    unlinked.size !== executable.identity.size ||
    mode(unlinked) !== PRIVATE_EXECUTABLE_SNAPSHOT_MODE ||
    executableSha256 !== executable.identity.sha256
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "authenticated executable descriptor changed during exact launch-path unlink",
    );
  }
  executable.launchPath = null;
  executable.identity = executableIdentity(unlinked, executableSha256);
}

async function closeAuthenticatedExecutable(executable: AuthenticatedExecutable): Promise<void> {
  try {
    await releaseAuthenticatedExecutableLaunchPath(executable);
  } finally {
    await executable.handle.close();
  }
}

async function closeAuthenticatedExecutables(
  executables: readonly AuthenticatedExecutable[],
): Promise<void> {
  let firstFailure: unknown;
  for (const executable of executables) {
    try {
      await closeAuthenticatedExecutable(executable);
    } catch (error) {
      firstFailure ??= error;
    }
  }
  if (firstFailure !== undefined) {
    throw normalizeError(
      firstFailure,
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "authenticated executable cleanup failed with a non-Error reason",
    );
  }
}

async function releaseAuthenticatedExecutableLaunchPaths(
  executables: readonly AuthenticatedExecutable[],
): Promise<void> {
  let firstFailure: unknown;
  for (const executable of executables) {
    try {
      await releaseAuthenticatedExecutableLaunchPath(executable);
    } catch (error) {
      firstFailure ??= error;
    }
  }
  if (firstFailure !== undefined) {
    throw normalizeError(
      firstFailure,
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "authenticated launch-path cleanup failed with a non-Error reason",
    );
  }
}

function inheritedExecutableSpawnPath(): string {
  if (process.platform === "linux") return `/proc/self/fd/${INHERITED_EXECUTABLE_FD}`;
  fail(
    "AEN_INHERITED_SUPERVISOR_SPAWN_FAILED",
    "the current platform has no supported inherited executable-descriptor path",
  );
}

function inheritedExecutableReadPath(): string {
  if (process.platform === "darwin") return `/dev/fd/${INHERITED_EXECUTABLE_FD}`;
  return inheritedExecutableSpawnPath();
}

function writeDigestFrame(hash: Hash, value: Uint8Array | string): void {
  const body = typeof value === "string" ? Buffer.from(value, "utf8") : Buffer.from(value);
  const length = Buffer.alloc(8);
  length.writeBigUInt64BE(BigInt(body.byteLength));
  hash.update(length);
  hash.update(body);
}

function executableProbeIdentitySha256(
  receipt: z.infer<typeof executableProbeReceiptSchema>,
): string {
  const hash = createHash("sha256");
  writeDigestFrame(hash, EXECUTABLE_PROBE_IDENTITY_DOMAIN);
  const uint32 = Buffer.alloc(4);
  for (const value of [receipt.pid, receipt.parentPid, receipt.effectiveUid, receipt.realUid]) {
    uint32.writeUInt32BE(value);
    writeDigestFrame(hash, uint32);
  }
  const started = Buffer.alloc(8);
  started.writeBigUInt64BE(BigInt(receipt.startedUnixMicroseconds));
  writeDigestFrame(hash, started);
  for (const value of [
    receipt.executableDevice,
    receipt.executableInode,
    String(receipt.executableUid),
    String(receipt.executableMode),
    String(receipt.executableLinkCount),
    String(receipt.executableBytes),
    receipt.executableMtimeNs,
    receipt.executableCtimeNs,
    receipt.executableSha256,
    receipt.activationAuthority,
    receipt.executableAuthority,
  ]) {
    writeDigestFrame(hash, value);
  }
  return hash.digest("hex");
}

function executableProbeRequestBytes(
  childPid: number,
  executable: AuthenticatedExecutable,
): Buffer {
  const identity = executable.identity;
  const effectiveUid = typeof process.geteuid === "function" ? process.geteuid() : -1;
  const realUid = typeof process.getuid === "function" ? process.getuid() : -1;
  if (
    executable.launchPath === null ||
    identity.nlink !== 1n ||
    effectiveUid < 0 ||
    realUid < 0 ||
    effectiveUid !== realUid ||
    identity.uid !== BigInt(effectiveUid) ||
    modeFromIdentity(identity) !== PRIVATE_EXECUTABLE_SNAPSHOT_MODE
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "Darwin executable probe request lacks one retained owner-only launch vnode",
    );
  }
  const request = Buffer.from(
    `${JSON.stringify({
      schemaVersion: EXECUTABLE_PROBE_REQUEST_SCHEMA,
      pid: childPid,
      expectedParentPid: process.pid,
      expectedEffectiveUid: effectiveUid,
      expectedRealUid: realUid,
      expectedExecutableDevice: identity.dev.toString(10),
      expectedExecutableInode: identity.ino.toString(10),
      expectedExecutableUid: effectiveUid,
      expectedExecutableMode: PRIVATE_EXECUTABLE_SNAPSHOT_MODE,
      expectedExecutableLinkCount: 1,
      expectedExecutableBytes: Number(identity.size),
      expectedExecutableMtimeNs: identity.mtimeNs.toString(10),
      expectedExecutableCtimeNs: identity.ctimeNs.toString(10),
      expectedExecutableSha256: identity.sha256,
    })}\n`,
    "utf8",
  );
  if (request.byteLength > MAX_PROCESS_PROBE_BYTES) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "Darwin executable probe request exceeds its fixed bound",
    );
  }
  return request;
}

function modeFromIdentity(identity: AuthenticatedExecutableIdentity): number {
  return Number(identity.mode & 0o777n);
}

function classifiedProcessProbeFailure(stderr: Buffer): string {
  const body = stderr.toString("utf8");
  const known = new Set([
    "AEN_D1A_PROCESS_PROBE_PROCESS_NOT_FOUND\n",
    "AEN_D1A_PROCESS_PROBE_PROCESS_IDENTITY_MISMATCH\n",
    "AEN_D1A_PROCESS_PROBE_EXECUTABLE_MISMATCH\n",
    "AEN_D1A_PROCESS_PROBE_IDENTITY_INVALID\n",
    "AEN_D1A_PROCESS_PROBE_FAILED\n",
    "AEN_D1A_PROCESS_PROBE_REQUEST_INVALID\n",
    "AEN_D1A_PROCESS_PROBE_ARGUMENTS_FORBIDDEN\n",
    "AEN_D1A_PROCESS_PROBE_RECEIPT_FAILED\n",
  ]);
  return known.has(body) ? body.trim() : "UNRECOGNIZED_REDACTED";
}

async function collectExactProcessProbeReceipt(
  child: ChildProcess,
  request: Buffer,
  timeoutMs: number,
): Promise<Buffer> {
  if (child.stdin === null || child.stdout === null || child.stderr === null) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "trusted process probe did not expose its exact bounded stdio contract",
    );
  }
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let overflow = false;
  let streamError: unknown;
  child.stdin.once("error", (error) => {
    streamError ??= error;
  });
  child.stdout.once("error", (error) => {
    streamError ??= error;
  });
  child.stderr.once("error", (error) => {
    streamError ??= error;
  });
  child.stdout.on("data", (chunk: Buffer) => {
    stdoutBytes += chunk.byteLength;
    if (stdoutBytes > MAX_PROCESS_PROBE_BYTES) {
      overflow = true;
      child.kill("SIGKILL");
    } else {
      stdout.push(chunk);
    }
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderrBytes += chunk.byteLength;
    if (stderrBytes > MAX_PROCESS_PROBE_BYTES) {
      overflow = true;
      child.kill("SIGKILL");
    } else {
      stderr.push(chunk);
    }
  });
  const closed = childExitPromise(child);
  child.stdin.end(request);
  let observed = await Promise.race([
    closed.then((value) => ({ kind: "CLOSED" as const, value })),
    delay(timeoutMs).then(() => ({ kind: "TIMEOUT" as const })),
  ]);
  if (observed.kind === "TIMEOUT") {
    child.kill("SIGKILL");
    observed = await Promise.race([
      closed.then((value) => ({ kind: "CLOSED" as const, value })),
      delay(timeoutMs).then(() => ({ kind: "TIMEOUT" as const })),
    ]);
  }
  if (observed.kind === "TIMEOUT") {
    fail(
      "AEN_INHERITED_SUPERVISOR_CHILD_EXITED",
      "BLOCKED_CRITICAL_RETAINED_CHILD: trusted process-probe child death remains unproved after bounded SIGKILL wait",
    );
  }
  const stderrBody = Buffer.concat(stderr);
  const stdoutBody = Buffer.concat(stdout);
  if (
    overflow ||
    streamError !== undefined ||
    observed.value.spawnError !== undefined ||
    observed.value.code !== 0 ||
    observed.value.signal !== null ||
    stderrBody.byteLength !== 0 ||
    stdoutBody.byteLength < 2 ||
    stdoutBody.byteLength > MAX_PROCESS_PROBE_BYTES ||
    stdoutBody[stdoutBody.byteLength - 1] !== 0x0a ||
    stdoutBody.subarray(0, -1).includes(0x0a)
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "trusted process probe failed its bounded exit and one-receipt contract " +
        `(exit=${String(observed.value.code)}, signal=${String(observed.value.signal)}, ` +
        `stdoutBytes=${String(stdoutBody.byteLength)}, stderrBytes=${String(stderrBody.byteLength)}, ` +
        `helperStatus=${classifiedProcessProbeFailure(stderrBody)})`,
    );
  }
  return stdoutBody.subarray(0, -1);
}

/** @internal Exercises only the bounded helper transport in hostile tests. */
export async function runProcessProbeTransportForTestOnly(input: {
  readonly command: string;
  readonly arguments: readonly string[];
  readonly request: Uint8Array;
  readonly timeoutMs: number;
  readonly onChildSpawned?: (pid: number) => void;
}): Promise<Buffer> {
  if (
    !path.isAbsolute(input.command) ||
    input.timeoutMs < 10 ||
    input.timeoutMs > 5_000 ||
    input.request.byteLength === 0 ||
    input.request.byteLength > MAX_PROCESS_PROBE_BYTES
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_INPUT_INVALID",
      "test-only process-probe transport input is outside its fixed bounds",
    );
  }
  const helper = spawn(input.command, [...input.arguments], {
    cwd: "/",
    detached: false,
    env: {},
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const spawned = childSpawned(helper);
  const collected = collectExactProcessProbeReceipt(
    helper,
    Buffer.from(input.request),
    input.timeoutMs,
  );
  try {
    await spawned;
  } catch {
    return collected;
  }
  if (helper.pid !== undefined) input.onChildSpawned?.(helper.pid);
  return collected;
}

/** @internal Runs a harmless native target through the exact Darwin probe composition. */
export async function exerciseDarwinProcessProbeCompositionForTestOnly(input: {
  readonly targetExecutablePath: string;
  readonly targetArguments: readonly string[];
  readonly processProbeExecutablePath: string;
  readonly snapshotRoot: string;
  readonly timeoutMs: number;
  readonly onChildSpawned?: (pid: number) => void;
}): Promise<
  Readonly<{
    canonicalReceipt: string;
    receiptSha256: string;
    processIdentitySha256: string;
    childPidEvidenceOnly: number;
  }>
> {
  if (process.platform !== "darwin" || input.timeoutMs < 10 || input.timeoutMs > 5_000) {
    fail(
      "AEN_INHERITED_SUPERVISOR_INPUT_INVALID",
      "test-only Darwin process-probe composition is unavailable or outside fixed bounds",
    );
  }
  const executable = await openAuthenticatedExecutable(
    input.targetExecutablePath,
    input.snapshotRoot,
  );
  let processProbe: AuthenticatedExecutable | undefined;
  let child: ChildProcess | undefined;
  let exit: Promise<ChildExit> | undefined;
  try {
    processProbe = await openAuthenticatedExecutable(
      input.processProbeExecutablePath,
      input.snapshotRoot,
    );
    if (executable.launchPath === null) {
      fail(
        "AEN_INHERITED_SUPERVISOR_SPAWN_FAILED",
        "test-only Darwin executable launch path was released before spawn",
      );
    }
    child = spawn(executable.launchPath, [...input.targetArguments], {
      cwd: "/",
      detached: false,
      env: {},
      stdio: ["ignore", "ignore", "ignore"],
      windowsHide: true,
    });
    exit = childExitPromise(child);
    try {
      await childSpawned(child);
    } catch (error) {
      const emptyGate = new Socket();
      const emptyLifetime = new Socket();
      await terminateExactChild(
        child,
        emptyGate,
        emptyLifetime,
        exit,
        input.timeoutMs,
        (target, signal) => target.kill(signal),
      );
      fail(
        "AEN_INHERITED_SUPERVISOR_SPAWN_FAILED",
        "test-only native target failed to spawn and reached exact close",
        error,
      );
    }
    const childPid = assertSpawnedChildAwaitingAuthority(child, "test-only Darwin probe");
    input.onChildSpawned?.(childPid);
    const first = await attestDarwinSpawnedExecutable(
      processProbe,
      executable,
      child,
      "PRE_NONCE",
      input.timeoutMs,
    );
    const second = await attestDarwinSpawnedExecutable(
      processProbe,
      executable,
      child,
      "POST_NONCE",
      input.timeoutMs,
    );
    if (
      first.canonicalReceipt !== second.canonicalReceipt ||
      first.receiptSha256 !== second.receiptSha256 ||
      first.processIdentitySha256 !== second.processIdentitySha256
    ) {
      fail(
        "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
        "test-only native target changed across exact Darwin process proofs",
      );
    }
    await releaseAuthenticatedExecutableLaunchPaths([executable, processProbe]);
    return Object.freeze({ ...first, childPidEvidenceOnly: childPid });
  } finally {
    try {
      if (child !== undefined && exit !== undefined) {
        await terminateExactChild(
          child,
          new Socket(),
          new Socket(),
          exit,
          input.timeoutMs,
          (target, signal) => target.kill(signal),
        );
      }
    } finally {
      await closeAuthenticatedExecutables([
        executable,
        ...(processProbe === undefined ? [] : [processProbe]),
      ]);
    }
  }
}

async function collectDarwinExecutableProbeOnce(
  processProbe: AuthenticatedExecutable,
  request: Buffer,
  timeoutMs: number,
): Promise<Buffer> {
  await assertAuthenticatedExecutableStable(processProbe);
  const probePath = processProbe.launchPath;
  if (probePath === null) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "trusted Darwin process-probe launch path was released too early",
    );
  }
  // No await, callback, PATH lookup, or caller-visible seam occurs between the
  // final helper descriptor/path verification above and this exact spawn.
  const probeChild = spawn(probePath, [], {
    cwd: "/",
    detached: false,
    env: {},
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  // Both listeners must be installed synchronously. A small trusted helper can
  // write and exit before a later post-`spawn` listener would observe `close`.
  const spawned = childSpawned(probeChild);
  const collected = collectExactProcessProbeReceipt(probeChild, request, timeoutMs);
  try {
    await spawned;
  } catch (error) {
    await collected.catch(() => undefined);
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "trusted Darwin process probe did not spawn",
      error,
    );
  }
  return collected;
}

async function attestDarwinSpawnedExecutable(
  processProbe: AuthenticatedExecutable,
  executable: AuthenticatedExecutable,
  child: ChildProcess,
  phase: "PRE_NONCE" | "POST_NONCE",
  timeoutMs: number,
): Promise<SpawnedExecutableAttestation> {
  if (process.platform !== "darwin" || child.pid === undefined) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      `Darwin ${phase} executable attestation requires one spawned child PID`,
    );
  }
  await assertAuthenticatedExecutableStable(executable);
  const request = executableProbeRequestBytes(child.pid, executable);
  const deadline = Date.now() + timeoutMs;
  let body: Buffer | undefined;
  for (let attempt = 1; attempt <= MAX_PROCESS_PROBE_VISIBILITY_ATTEMPTS; attempt += 1) {
    assertSpawnedChildAwaitingAuthority(child, `${phase} Darwin kernel visibility attempt`);
    const remaining = deadline - Date.now();
    if (remaining < 10) break;
    try {
      body = await collectDarwinExecutableProbeOnce(processProbe, request, remaining);
      break;
    } catch (error) {
      const transientNotFound =
        error instanceof InheritedSupervisorError &&
        error.code === "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID" &&
        error.message.includes("helperStatus=AEN_D1A_PROCESS_PROBE_PROCESS_NOT_FOUND");
      if (
        !transientNotFound ||
        attempt === MAX_PROCESS_PROBE_VISIBILITY_ATTEMPTS ||
        child.exitCode !== null ||
        child.signalCode !== null ||
        Date.now() + 10 >= deadline
      ) {
        if (
          error instanceof InheritedSupervisorError &&
          error.code === "AEN_INHERITED_SUPERVISOR_CHILD_EXITED"
        ) {
          throw error;
        }
        fail(
          "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
          `trusted Darwin ${phase} process probe failed its exact bounded kernel inspection`,
          error,
        );
      }
      await delay(10);
    }
  }
  if (body === undefined) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      `trusted Darwin ${phase} process probe exhausted its bounded visibility window`,
    );
  }
  let parsedJson: unknown;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(body);
    assertNoDuplicateJsonKeys(text);
    parsedJson = JSON.parse(text);
  } catch (error) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      `trusted ${phase} process-probe receipt is not exact JSON`,
      error,
    );
  }
  const parsed = executableProbeReceiptSchema.safeParse(parsedJson);
  if (!parsed.success) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      `trusted ${phase} process-probe receipt violates its closed schema`,
      parsed.error,
    );
  }
  const receipt = parsed.data;
  const expected = executable.identity;
  const canonicalReceipt = JSON.stringify({
    schemaVersion: receipt.schemaVersion,
    kind: receipt.kind,
    pid: receipt.pid,
    parentPid: receipt.parentPid,
    effectiveUid: receipt.effectiveUid,
    realUid: receipt.realUid,
    startedUnixSeconds: receipt.startedUnixSeconds,
    startedUnixMicroseconds: receipt.startedUnixMicroseconds,
    executableDevice: receipt.executableDevice,
    executableInode: receipt.executableInode,
    executableUid: receipt.executableUid,
    executableMode: receipt.executableMode,
    executableLinkCount: receipt.executableLinkCount,
    executableBytes: receipt.executableBytes,
    executableMtimeNs: receipt.executableMtimeNs,
    executableCtimeNs: receipt.executableCtimeNs,
    executableSha256: receipt.executableSha256,
    identitySha256: receipt.identitySha256,
    activationAuthority: receipt.activationAuthority,
    executableAuthority: receipt.executableAuthority,
  });
  if (
    text !== canonicalReceipt ||
    receipt.pid !== child.pid ||
    receipt.parentPid !== process.pid ||
    receipt.effectiveUid !== process.geteuid?.() ||
    receipt.realUid !== process.getuid?.() ||
    receipt.effectiveUid !== Number(expected.uid) ||
    receipt.executableDevice !== expected.dev.toString(10) ||
    receipt.executableInode !== expected.ino.toString(10) ||
    receipt.executableUid !== Number(expected.uid) ||
    receipt.executableMode !== modeFromIdentity(expected) ||
    receipt.executableLinkCount !== Number(expected.nlink) ||
    receipt.executableBytes !== Number(expected.size) ||
    receipt.executableMtimeNs !== expected.mtimeNs.toString(10) ||
    receipt.executableCtimeNs !== expected.ctimeNs.toString(10) ||
    receipt.executableSha256 !== expected.sha256 ||
    receipt.identitySha256 !== executableProbeIdentitySha256(receipt)
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      `spawned Darwin child is not the exact retained executable vnode and bytes at ${phase}`,
    );
  }
  return Object.freeze({
    canonicalReceipt,
    receiptSha256: sha256(body),
    processIdentitySha256: receipt.identitySha256,
    process: Object.freeze({
      pid: receipt.pid,
      parentPid: receipt.parentPid,
      effectiveUid: receipt.effectiveUid,
      realUid: receipt.realUid,
      startedUnixSeconds: receipt.startedUnixSeconds,
      startedUnixMicroseconds: receipt.startedUnixMicroseconds,
    }),
  });
}

async function assertA2EvidenceRootBinding(
  materialization: A2PrelaunchPointOfUseMaterialization,
  policy: RuntimeRootPolicy,
): Promise<void> {
  let session: SecureRootSession | undefined;
  try {
    session = await openSecureRootSession(policy);
    await assertSecureRootSessionStable(session);
    const observedBindingSha256 = createHash("sha256")
      .update("AGNG_AEN_A2_EVIDENCE_ROOT_BINDING_V1\0", "utf8")
      .update(
        JSON.stringify({
          dev: session.rootIdentity.dev.toString(),
          ino: session.rootIdentity.ino.toString(),
          mode: session.rootIdentity.mode,
          resolvedPath: session.resolvedPath,
          uid: session.rootIdentity.uid.toString(),
        }),
        "utf8",
      )
      .digest("hex");
    if (observedBindingSha256 !== materialization.evidenceRootBindingSha256) {
      fail(
        "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
        "production executable root differs from the open A2 materialization root",
      );
    }
    await assertSecureRootSessionStable(session);
  } catch (error) {
    if (error instanceof InheritedSupervisorError) throw error;
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "production executable root cannot be rebound at point of use",
      error,
    );
  } finally {
    await session?.handle.close();
  }
}

function onceServerListening(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      server.off("listening", onListening);
      server.off("error", onError);
    };
    const onListening = () => {
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    server.once("listening", onListening);
    server.once("error", onError);
  });
}

function onceSocketConnected(socket: Socket): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      socket.off("connect", onConnect);
      socket.off("error", onError);
    };
    const onConnect = () => {
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    socket.once("connect", onConnect);
    socket.once("error", onError);
  });
}

async function withTransportDeadline<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<T>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("private AF_UNIX transport deadline expired")),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function readExactSocketBytes(socket: Socket, exactBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let body = Buffer.alloc(0);
    const cleanup = () => {
      socket.off("data", onData);
      socket.off("end", onEnd);
      socket.off("close", onEnd);
      socket.off("error", onError);
      socket.pause();
    };
    const onData = (chunk: Buffer) => {
      body = Buffer.concat([body, chunk]);
      if (body.byteLength > exactBytes) {
        cleanup();
        reject(new Error("AF_UNIX pair authentication exceeded its fixed bound"));
      } else if (body.byteLength === exactBytes) {
        cleanup();
        resolve(body);
      }
    };
    const onEnd = () => {
      cleanup();
      reject(new Error("AF_UNIX pair ended during authentication"));
    };
    const onError = () => {
      cleanup();
      reject(new Error("AF_UNIX pair failed during authentication"));
    };
    socket.on("data", onData);
    socket.once("end", onEnd);
    socket.once("close", onEnd);
    socket.once("error", onError);
    socket.resume();
  });
}

function writeSocketBytes(socket: Socket, body: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.write(body, (error) => {
      if (error === null || error === undefined) resolve();
      else reject(error);
    });
  });
}

async function authenticateSocketPair(
  child: Socket,
  supervisor: Socket,
  timeoutMs: number,
): Promise<void> {
  const childChallenge = randomBytes(32);
  const supervisorChallenge = randomBytes(32);
  const receivedBySupervisor = readExactSocketBytes(supervisor, childChallenge.byteLength);
  await withTransportDeadline(writeSocketBytes(child, childChallenge), timeoutMs);
  if (!(await withTransportDeadline(receivedBySupervisor, timeoutMs)).equals(childChallenge)) {
    throw new Error("AF_UNIX child endpoint is not paired with the accepted supervisor endpoint");
  }
  const receivedByChild = readExactSocketBytes(child, supervisorChallenge.byteLength);
  await withTransportDeadline(writeSocketBytes(supervisor, supervisorChallenge), timeoutMs);
  if (!(await withTransportDeadline(receivedByChild, timeoutMs)).equals(supervisorChallenge)) {
    throw new Error("AF_UNIX supervisor endpoint is not paired with the child endpoint");
  }
  if (child.readableLength !== 0 || supervisor.readableLength !== 0) {
    throw new Error("AF_UNIX pair contains unauthenticated buffered bytes");
  }
}

function ownedUnixSocketPathIdentity(stats: BigIntStats): OwnedUnixSocketPathIdentity {
  return { dev: stats.dev, ino: stats.ino, uid: stats.uid };
}

function isExactOwnedUnixSocketPath(
  stats: BigIntStats,
  expected: OwnedUnixSocketPathIdentity,
): boolean {
  return (
    stats.isSocket() &&
    stats.dev === expected.dev &&
    stats.ino === expected.ino &&
    stats.uid === expected.uid
  );
}

async function unlinkExactOwnedUnixSocketPath(
  socketPath: string,
  expected: OwnedUnixSocketPathIdentity,
  strict: boolean,
): Promise<void> {
  let observed: BigIntStats;
  try {
    observed = await lstat(socketPath, { bigint: true });
  } catch (error) {
    if (isErrno(error, "ENOENT")) return;
    if (!strict) return;
    throw error;
  }
  if (!isExactOwnedUnixSocketPath(observed, expected)) {
    if (strict) {
      fail(
        "AEN_INHERITED_SUPERVISOR_TRANSPORT_INVALID",
        "AF_UNIX listener pathname no longer identifies the socket created by this invocation",
      );
    }
    return;
  }
  try {
    await unlink(socketPath);
  } catch (error) {
    if (!isErrno(error, "ENOENT") && strict) throw error;
  }
  if (strict) {
    await lstat(socketPath).then(
      () =>
        fail(
          "AEN_INHERITED_SUPERVISOR_TRANSPORT_INVALID",
          "AF_UNIX listener pathname was replaced during exact cleanup",
        ),
      (error: unknown) => {
        if (!isErrno(error, "ENOENT")) throw error;
      },
    );
  }
}

async function createPrivateUnixSocketPair(
  socketRoot: string,
  name: "gate" | "lifetime" | "stopped-evidence",
  timeoutMs: number,
): Promise<SupervisorSocketPair> {
  const nonce = randomBytes(12).toString("base64url");
  const prefix = name === "gate" ? "g" : name === "lifetime" ? "l" : "e";
  const socketPath = path.join(socketRoot, `${prefix}-${nonce}.sock`);
  if (Buffer.byteLength(socketPath, "utf8") > UNIX_SOCKET_PATH_MAX_BYTES) {
    fail(
      "AEN_INHERITED_SUPERVISOR_TRANSPORT_INVALID",
      "private AF_UNIX listener path exceeds the portable Darwin bound",
    );
  }
  // FD6 uses the same authenticated local-stream construction but requires
  // an ordered half-close: the exact child ends its evidence write side,
  // waits for the supervisor ACK on the retained read side, and only then may
  // exit. Keep every pair half-open so EOF never implicitly closes the reply
  // direction.
  const server = createServer({ pauseOnConnect: true, allowHalfOpen: true });
  server.maxConnections = 1;
  let supervisor: Socket | undefined;
  let acceptedResolve: (socket: Socket) => void = () => undefined;
  const accepted = new Promise<Socket>((resolve) => {
    acceptedResolve = resolve;
  });
  server.once("connection", (socket) => {
    supervisor = socket;
    acceptedResolve(socket);
  });
  let child: Socket | undefined;
  let listenerIdentity: OwnedUnixSocketPathIdentity | undefined;
  try {
    server.listen(socketPath);
    await withTransportDeadline(onceServerListening(server), timeoutMs);
    const createdStats = await lstat(socketPath, { bigint: true });
    const uid = typeof process.getuid === "function" ? process.getuid() : -1;
    if (!createdStats.isSocket() || createdStats.uid !== BigInt(uid)) {
      fail(
        "AEN_INHERITED_SUPERVISOR_TRANSPORT_INVALID",
        "AF_UNIX listener was not created as one exact owner socket",
      );
    }
    listenerIdentity = ownedUnixSocketPathIdentity(createdStats);
    await chmod(socketPath, PRIVATE_SOCKET_MODE);
    const listenerStats = await lstat(socketPath, { bigint: true });
    if (
      !isExactOwnedUnixSocketPath(listenerStats, listenerIdentity) ||
      mode(listenerStats) !== PRIVATE_SOCKET_MODE
    ) {
      fail(
        "AEN_INHERITED_SUPERVISOR_TRANSPORT_INVALID",
        "AF_UNIX listener is not an exact owner-only socket",
      );
    }
    child = createConnection({ path: socketPath, allowHalfOpen: true });
    await withTransportDeadline(onceSocketConnected(child), timeoutMs);
    supervisor = await withTransportDeadline(accepted, timeoutMs);
    await authenticateSocketPair(child, supervisor, timeoutMs);
    // Stop accepting before the pathname is removed. Do not await the close
    // callback: Node intentionally withholds it until this retained connected
    // supervisor endpoint itself closes.
    server.close();
    await unlinkExactOwnedUnixSocketPath(socketPath, listenerIdentity, true);
    return { child, supervisor };
  } catch (error) {
    child?.destroy();
    supervisor?.destroy();
    if (server.listening) {
      server.close();
    }
    if (listenerIdentity !== undefined) {
      await unlinkExactOwnedUnixSocketPath(socketPath, listenerIdentity, false).catch(
        () => undefined,
      );
    }
    if (error instanceof InheritedSupervisorError) throw error;
    fail(
      "AEN_INHERITED_SUPERVISOR_TRANSPORT_INVALID",
      "private AF_UNIX socket pair creation failed",
      error,
    );
  }
}

function assertNoDuplicateJsonKeys(text: string): void {
  let cursor = 0;
  let values = 0;
  const skipWhitespace = () => {
    while (/\s/u.test(text[cursor] ?? "")) cursor += 1;
  };
  const parseString = (): string => {
    if (text[cursor] !== '"')
      fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "JSON key is invalid");
    const start = cursor;
    cursor += 1;
    for (;;) {
      const character = text[cursor];
      if (character === undefined) {
        fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "JSON string is unterminated");
      }
      if (character === '"') {
        cursor += 1;
        try {
          return JSON.parse(text.slice(start, cursor)) as string;
        } catch (error) {
          fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "JSON string is invalid", error);
        }
      }
      if (character === "\\") {
        cursor += 2;
      } else {
        if (character.charCodeAt(0) < 0x20) {
          fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "JSON string contains control data");
        }
        cursor += 1;
      }
    }
  };
  const parseValue = (depth: number): void => {
    values += 1;
    if (depth > MAX_JSON_DEPTH || values > MAX_JSON_VALUES) {
      fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "JSON frame exceeds structural bounds");
    }
    skipWhitespace();
    if (text[cursor] === "{") return parseObject(depth + 1);
    if (text[cursor] === "[") return parseArray(depth + 1);
    if (text[cursor] === '"') {
      parseString();
      return;
    }
    for (const literal of ["true", "false", "null"]) {
      if (text.startsWith(literal, cursor)) {
        cursor += literal.length;
        return;
      }
    }
    const number = text.slice(cursor).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u)?.[0];
    if (number === undefined) {
      fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "JSON value is invalid");
    }
    cursor += number.length;
  };
  const parseArray = (depth: number): void => {
    cursor += 1;
    skipWhitespace();
    if (text[cursor] === "]") {
      cursor += 1;
      return;
    }
    for (;;) {
      parseValue(depth);
      skipWhitespace();
      if (text[cursor] === "]") {
        cursor += 1;
        return;
      }
      if (text[cursor] !== ",") {
        fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "JSON array is invalid");
      }
      cursor += 1;
      skipWhitespace();
    }
  };
  const parseObject = (depth: number): void => {
    cursor += 1;
    skipWhitespace();
    if (text[cursor] === "}") {
      cursor += 1;
      return;
    }
    const keys = new Set<string>();
    for (;;) {
      const key = parseString();
      if (keys.has(key)) {
        fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "JSON frame contains a duplicate key");
      }
      keys.add(key);
      skipWhitespace();
      if (text[cursor] !== ":") {
        fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "JSON object is invalid");
      }
      cursor += 1;
      parseValue(depth);
      skipWhitespace();
      if (text[cursor] === "}") {
        cursor += 1;
        return;
      }
      if (text[cursor] !== ",") {
        fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "JSON object is invalid");
      }
      cursor += 1;
      skipWhitespace();
    }
  };

  skipWhitespace();
  parseValue(0);
  skipWhitespace();
  if (cursor !== text.length) {
    fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "JSON frame contains trailing data");
  }
}

function parseRequest(frame: Buffer): GateRequest {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(frame);
  } catch (error) {
    fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "gate frame is not valid UTF-8", error);
  }
  assertNoDuplicateJsonKeys(text);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "gate frame is not JSON", error);
  }
  const parsed = requestSchema.safeParse(value);
  if (!parsed.success) {
    fail(
      "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
      "gate request does not satisfy its exact schema",
      parsed.error,
    );
  }
  return parsed.data;
}

function canonicalStoppedEvidenceBytes(value: StoppedEvidenceMessage): Buffer {
  return Buffer.from(
    JSON.stringify({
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
    }),
    "utf8",
  );
}

function stoppedEvidenceAckBytes(canonicalMessageSha256: string): Buffer {
  return Buffer.from(
    JSON.stringify({
      schemaVersion: STOPPED_EVIDENCE_ACK_SCHEMA,
      kind: STOPPED_EVIDENCE_ACK_KIND,
      status: STOPPED_EVIDENCE_ACK_STATUS,
      canonicalMessageSha256,
      activationAuthority: "NONE",
    }),
    "utf8",
  );
}

function parseAndBindStoppedEvidence(
  collected: CollectedStoppedEvidence,
  expected: Readonly<{
    processPid: number;
    processIdentitySha256: string;
    activationNonceSha256: string;
    capsuleSha256: string;
    runtimeInstanceId: string;
    chainId: string;
    genesisSha256: string;
    genesisAppHashSha256: string;
    consensusPublicKeyFingerprintSha256: string;
  }>,
): InheritedSupervisorClosedReceipt["stoppedCheckpoint"] {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(collected.body);
  } catch (error) {
    fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "stopped evidence is not valid UTF-8", error);
  }
  assertNoDuplicateJsonKeys(text);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "stopped evidence is not JSON", error);
  }
  const parsed = stoppedEvidenceSchema.safeParse(value);
  if (!parsed.success) {
    fail(
      "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
      "stopped evidence does not satisfy its exact schema",
      parsed.error,
    );
  }
  const canonical = canonicalStoppedEvidenceBytes(parsed.data);
  if (!canonical.equals(collected.body)) {
    fail(
      "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
      "stopped evidence is not the exact canonical message encoding",
    );
  }
  if (
    parsed.data.processPid !== expected.processPid ||
    parsed.data.processIdentitySha256 !== expected.processIdentitySha256 ||
    parsed.data.activationNonceSha256 !== expected.activationNonceSha256 ||
    parsed.data.capsuleSha256 !== expected.capsuleSha256 ||
    parsed.data.runtimeInstanceId !== expected.runtimeInstanceId ||
    parsed.data.chainId !== expected.chainId ||
    parsed.data.genesisSha256 !== expected.genesisSha256 ||
    parsed.data.genesisAppHashSha256 !== expected.genesisAppHashSha256 ||
    parsed.data.consensusPublicKeyFingerprintSha256 !== expected.consensusPublicKeyFingerprintSha256
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
      "stopped evidence is replayed, stale, or bound to another exact child/runtime/chain",
    );
  }
  return Object.freeze({
    ...parsed.data,
    checkpoint: Object.freeze({ ...parsed.data.checkpoint }),
    signingHrs: Object.freeze({ ...parsed.data.signingHrs }),
    canonicalMessageSha256: sha256(collected.body),
    canonicalMessageBytes: collected.body.byteLength,
    observedAfterStopRequest: collected.observedAfterStopRequest,
    observedBeforeChildClose: collected.observedBeforeChildClose,
  });
}

class BoundedLineReader {
  #buffer = Buffer.alloc(0);
  #closedError: Error | undefined;
  readonly #lines: Buffer[] = [];
  readonly #waiters: Array<{ resolve: (line: Buffer) => void; reject: (error: Error) => void }> =
    [];

  constructor(socket: Socket) {
    socket.on("data", (chunk: Buffer) => this.#onData(chunk));
    socket.once("end", () => this.#close(new Error("gate channel ended")));
    socket.once("close", () => this.#close(new Error("gate channel closed")));
    socket.once("error", () => this.#close(new Error("gate channel failed")));
    socket.resume();
  }

  async read(timeoutMs: number, signal?: AbortSignal): Promise<Buffer> {
    if (this.#lines.length > 0) return this.#lines.shift()!;
    if (this.#closedError !== undefined) throw this.#closedError;
    return new Promise<Buffer>((resolve, reject) => {
      let settled = false;
      const waiter = {
        resolve: (line: Buffer) => settle(() => resolve(line)),
        reject: (error: Error) => settle(() => reject(error)),
      };
      const timer = setTimeout(() => {
        waiter.reject(
          new InheritedSupervisorError(
            "AEN_INHERITED_SUPERVISOR_PROTOCOL_TIMEOUT",
            "gate protocol deadline expired",
          ),
        );
      }, timeoutMs);
      const onAbort = () => waiter.reject(new Error("signer authority was revoked"));
      const settle = (complete: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        const index = this.#waiters.indexOf(waiter);
        if (index >= 0) this.#waiters.splice(index, 1);
        complete();
      };
      this.#waiters.push(waiter);
      if (signal?.aborted === true) {
        onAbort();
      } else {
        signal?.addEventListener("abort", onAbort, { once: true });
      }
    });
  }

  #onData(chunk: Buffer): void {
    if (this.#closedError !== undefined) return;
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    if (this.#buffer.byteLength > MAX_FRAME_BYTES && !this.#buffer.includes(0x0a)) {
      this.#close(new Error("gate frame exceeds the fixed byte limit"));
      return;
    }
    for (;;) {
      const newline = this.#buffer.indexOf(0x0a);
      if (newline < 0) return;
      const length = newline + 1;
      if (length < 2 || length > MAX_FRAME_BYTES) {
        this.#close(new Error("gate frame length is invalid"));
        return;
      }
      const line = Buffer.from(this.#buffer.subarray(0, newline));
      this.#buffer = Buffer.from(this.#buffer.subarray(length));
      const waiter = this.#waiters.shift();
      if (waiter === undefined) {
        if (this.#lines.length >= MAX_QUEUED_FRAMES) {
          this.#close(new Error("gate frame queue exceeds the fixed bound"));
          return;
        }
        this.#lines.push(line);
      } else {
        waiter.resolve(line);
      }
      if (this.#buffer.byteLength > MAX_FRAME_BYTES && !this.#buffer.includes(0x0a)) {
        this.#close(new Error("gate frame exceeds the fixed byte limit"));
        return;
      }
    }
  }

  #close(error: Error): void {
    if (this.#closedError !== undefined) return;
    this.#closedError = error;
    for (const waiter of this.#waiters.splice(0)) waiter.reject(error);
  }
}

async function writeFrame(socket: Socket, body: Uint8Array, timeoutMs: number): Promise<void> {
  if (body.byteLength < 1 || body.byteLength + 1 > MAX_FRAME_BYTES) {
    fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "outbound gate frame length is invalid");
  }
  const frame = Buffer.concat([Buffer.from(body), Buffer.from("\n", "utf8")]);
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(
      () =>
        settle(() =>
          reject(
            new InheritedSupervisorError(
              "AEN_INHERITED_SUPERVISOR_PROTOCOL_TIMEOUT",
              "gate write deadline expired",
            ),
          ),
        ),
      timeoutMs,
    );
    const settle = (complete: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      complete();
    };
    socket.write(frame, (error) => {
      if (error === null || error === undefined) settle(resolve);
      else settle(() => reject(error));
    });
  });
}

async function sendStoppedEvidenceAck(
  socket: Socket,
  canonicalMessageSha256: string,
  timeoutMs: number,
): Promise<void> {
  const body = stoppedEvidenceAckBytes(canonicalMessageSha256);
  if (body.byteLength < 1 || body.byteLength + 1 > MAX_FRAME_BYTES) {
    fail("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", "stopped evidence ACK is oversized");
  }
  const frame = Buffer.concat([body, Buffer.from("\n", "utf8")]);
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const settle = (complete: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.off("error", failed);
      complete();
    };
    const failed = (error: Error) => settle(() => reject(error));
    const timer = setTimeout(
      () =>
        settle(() =>
          reject(
            new InheritedSupervisorError(
              "AEN_INHERITED_SUPERVISOR_PROTOCOL_TIMEOUT",
              "stopped evidence ACK write deadline expired",
            ),
          ),
        ),
      timeoutMs,
    );
    socket.once("error", failed);
    // This is the supervisor's sole FD6 write. `end` transmits the exact
    // hash-bound frame and half-closes only its write direction; the exact
    // attested aend source cannot exit before it has read this frame and EOF.
    socket.end(frame, () => settle(resolve));
  });
}

function responseBytes(
  status: "GRANTED" | "COMPLETED" | "STOPPING",
  sequence: number,
  capsuleSha256: string,
): Buffer {
  return Buffer.from(
    JSON.stringify({
      schemaVersion: 2,
      kind: RESPONSE_KIND,
      status,
      sequence,
      capsuleSha256,
    }),
    "utf8",
  );
}

function capsuleBytes(
  activation: ConsumedActivationClaimHandle,
  signerLease: SignerLeaseHandle,
  binding: Readonly<InheritedSupervisorRuntimeBinding>,
  processPid: number,
  processIdentitySha256: string,
): Buffer {
  const lease = signerLease.lease;
  const bytes = Buffer.from(
    JSON.stringify({
      schemaVersion: CAPSULE_SCHEMA,
      kind: CAPSULE_KIND,
      runtimeRoot: binding.runtimeRoot,
      runtimeInstanceId: lease.runtimeInstanceId,
      registryId: lease.registryId,
      leaseId: lease.leaseId,
      chainId: lease.chainId,
      genesisSha256: lease.genesisSha256,
      genesisAppHashSha256: binding.genesisAppHashSha256,
      candidateIdentitySha256: activation.policy.candidateIdentitySha256,
      sourceCommit: activation.policy.sourceCommit,
      sourceTree: activation.policy.sourceTree,
      binarySha256: activation.policy.binarySha256,
      nodeKeySha256: binding.nodeKeySha256,
      validatorKeySha256: binding.validatorKeySha256,
      signingStateSha256: binding.signingStateSha256,
      consensusPublicKeyFingerprintSha256: lease.fingerprint,
      processPid,
      processIdentitySha256,
      nonce: activation.nonceSha256,
      activationAuthority: CAPSULE_AUTHORITY,
    }),
    "utf8",
  );
  if (bytes.byteLength + 1 > MAX_FRAME_BYTES) {
    fail("AEN_INHERITED_SUPERVISOR_INPUT_INVALID", "activation capsule exceeds its fixed bound");
  }
  return bytes;
}

function childExitPromise(child: ChildProcess, deathState?: ChildDeathState): Promise<ChildExit> {
  return new Promise((resolve) => {
    let spawnError: unknown;
    child.once("error", (error) => {
      spawnError ??= error;
    });
    child.once("exit", () => {
      if (deathState !== undefined) deathState.observed = true;
    });
    // `close` follows both successful process exit and spawn failure, and also
    // proves that every stdio handle has closed. Never reject away from this
    // reap boundary merely because the child emitted `error` first.
    child.once("close", (code, signal) => {
      resolve({ code, signal, ...(spawnError === undefined ? {} : { spawnError }) });
    });
  });
}

function childSpawned(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
}

function assertSpawnedChildAwaitingAuthority(child: ChildProcess, phase: string): number {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
    fail(
      "AEN_INHERITED_SUPERVISOR_CHILD_EXITED",
      `spawned child did not remain alive at the ${phase} authority boundary`,
    );
  }
  return child.pid;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function awaitProtocolClosure<T>(protocol: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new InheritedSupervisorError(
            "AEN_INHERITED_SUPERVISOR_AUTHORITY_FAILED",
            "gate protocol did not release in-flight signer authority after channel closure",
          ),
        ),
      timeoutMs,
    );
    void protocol.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(
          normalizeError(
            error,
            "AEN_INHERITED_SUPERVISOR_AUTHORITY_FAILED",
            "gate protocol rejected with a non-Error reason",
          ),
        );
      },
    );
  });
}

async function terminateExactChild(
  child: ChildProcess,
  gate: Socket,
  lifetime: Socket,
  exit: Promise<ChildExit>,
  timeoutMs: number,
  signalChild: SupervisorDependencies["signalChild"],
): Promise<ChildTerminationObservation> {
  lifetime.destroy();
  gate.destroy();
  let sigtermIssued = false;
  let sigkillIssued = false;
  const observed = (childExit: ChildExit): ChildTerminationObservation =>
    Object.freeze({
      exit: childExit,
      sigtermIssued,
      sigkillIssued,
    });
  const wait = async (milliseconds: number): Promise<ChildExit | undefined> =>
    Promise.race([exit.then((value) => value), delay(milliseconds).then(() => undefined)]);
  // FD4 closure is the authenticated graceful-stop request. Give the node the
  // full reviewed shutdown window for Comet/DB flushing before escalation.
  const initial = await wait(timeoutMs);
  if (initial !== undefined) return observed(initial);
  if (child.exitCode === null && child.signalCode === null) {
    sigtermIssued = signalChild(child, "SIGTERM");
  }
  const graceful = await wait(timeoutMs);
  if (graceful !== undefined) return observed(graceful);
  if (child.exitCode === null && child.signalCode === null) {
    sigkillIssued = signalChild(child, "SIGKILL");
  }
  const forced = await wait(timeoutMs);
  if (forced === undefined) {
    fail(
      "AEN_INHERITED_SUPERVISOR_CHILD_EXITED",
      "BLOCKED_CRITICAL_RETAINED_CHILD: exact spawned child death remains unproved after inherited authority closed and bounded SIGTERM/SIGKILL waits",
    );
  }
  return observed(forced);
}

function assertCleanRequestedStopTermination(
  observation: ChildTerminationObservation,
): asserts observation is CleanChildTerminationObservation {
  if (
    observation.exit.code !== 0 ||
    observation.exit.signal !== null ||
    observation.exit.spawnError !== undefined ||
    observation.sigtermIssued ||
    observation.sigkillIssued
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_CHILD_EXITED",
      "requested stop did not produce an exact unsignaled child exit code 0 without supervisor SIGTERM/SIGKILL",
    );
  }
}

function lifetimeLoss(socket: Socket): Promise<never> {
  return new Promise((_, reject) => {
    const failLost = () =>
      reject(
        new InheritedSupervisorError(
          "AEN_INHERITED_SUPERVISOR_LIFETIME_LOST",
          "child endpoint closed the inherited FD4 lifetime channel",
        ),
      );
    socket.once("end", failLost);
    socket.once("close", failLost);
    socket.once("error", failLost);
    socket.resume();
  });
}

function collectStoppedEvidence(
  socket: Socket,
  stopState: StopRequestState,
  childDeathState: ChildDeathState,
): Promise<CollectedStoppedEvidence> {
  return new Promise((resolve, reject) => {
    let body = Buffer.alloc(0);
    let settled = false;
    let orderlyEndObserved = false;
    const settle = (complete: () => void) => {
      if (settled) return;
      settled = true;
      complete();
    };
    const rejectProtocol = (detail: string, cause?: unknown) =>
      settle(() =>
        reject(
          new InheritedSupervisorError("AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID", detail, cause),
        ),
      );
    socket.on("data", (chunk: Buffer) => {
      if (settled) return;
      if (!stopState.requested) {
        rejectProtocol("stopped evidence arrived before the authenticated FD4 stop request");
        return;
      }
      if (childDeathState.observed) {
        rejectProtocol("stopped evidence arrived after exact child close was observed");
        return;
      }
      if (body.byteLength + chunk.byteLength > MAX_STOPPED_EVIDENCE_BYTES) {
        rejectProtocol("stopped evidence exceeds its fixed byte bound");
        return;
      }
      body = Buffer.concat([body, chunk]);
    });
    socket.once("end", () => {
      if (settled) return;
      orderlyEndObserved = true;
      if (!stopState.requested) {
        rejectProtocol("stopped evidence channel ended before the authenticated FD4 stop request");
        return;
      }
      if (childDeathState.observed) {
        rejectProtocol("stopped evidence completed after exact child close was observed");
        return;
      }
      if (
        body.byteLength < 2 ||
        body.byteLength > MAX_STOPPED_EVIDENCE_BYTES ||
        body[body.byteLength - 1] !== 0x0a ||
        body.subarray(0, -1).includes(0x0a)
      ) {
        rejectProtocol(
          "stopped evidence must be exactly one bounded nonempty newline-terminated message",
        );
        return;
      }
      const canonicalBody = Buffer.from(body.subarray(0, -1));
      settle(() =>
        resolve(
          Object.freeze({
            body: canonicalBody,
            observedAfterStopRequest: true,
            observedBeforeChildClose: true,
          }),
        ),
      );
    });
    socket.once("close", () => {
      if (!settled && !orderlyEndObserved) {
        rejectProtocol("stopped evidence channel closed without an orderly one-message EOF");
      }
    });
    socket.once("error", (error) => {
      rejectProtocol("stopped evidence channel failed", error);
    });
    socket.resume();
  });
}

function createStopRequestState(): StopRequestState {
  let resolveRequested: () => void = () => undefined;
  const requestedSignal = new Promise<void>((resolve) => {
    resolveRequested = () => resolve();
  });
  const state: StopRequestState = {
    requested: false,
    phase: "IDLE",
    activeSequence: null,
    requestedSignal,
    request: () => {
      if (state.requested) return;
      state.requested = true;
      resolveRequested();
    },
  };
  return state;
}

function requestedStop(
  signal: AbortSignal,
  child: ChildProcess,
  lifetime: Socket,
  stopState: StopRequestState,
): Promise<
  | Readonly<{ kind: "ABORTED"; stopRequestedBeforeExitObservation: true }>
  | Readonly<{ kind: "STOP_REJECTED_CHILD_EXITED" }>
> {
  return new Promise((resolve) => {
    const linearize = () => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve(Object.freeze({ kind: "STOP_REJECTED_CHILD_EXITED" }));
        return;
      }
      // FD4 EOF is the sole ordered graceful-stop event. The phase oracle in
      // runProtocol either returns typed STOPPING for one BEGIN that has not
      // been granted, or drains exactly one already-started grant through its
      // matching END/COMPLETED. No subsequent BEGIN can receive GRANTED.
      stopState.request();
      lifetime.destroy();
      resolve(Object.freeze({ kind: "ABORTED", stopRequestedBeforeExitObservation: true }));
    };
    if (signal.aborted) {
      linearize();
      return;
    }
    signal.addEventListener("abort", linearize, { once: true });
  });
}

function assertBegin(request: GateRequest, expectedSequence: number, capsuleSha256: string): void {
  if (
    request.phase !== "BEGIN" ||
    request.operationState !== "PENDING" ||
    request.sequence !== expectedSequence ||
    request.capsuleSha256 !== capsuleSha256
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
      "BEGIN request is malformed, replayed, out of order, or bound to another capsule",
    );
  }
}

function assertEnd(request: GateRequest, sequence: number, capsuleSha256: string): void {
  if (
    request.phase !== "END" ||
    (request.operationState !== "SUCCEEDED" && request.operationState !== "FAILED") ||
    request.sequence !== sequence ||
    request.capsuleSha256 !== capsuleSha256
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
      "END request is malformed, replayed, out of order, or bound to another capsule",
    );
  }
}

async function runProtocol(
  gate: Socket,
  reader: BoundedLineReader,
  capsule: Buffer,
  capsuleSha256: string,
  input:
    | ResolvedSuperviseInheritedD1ANodeInput
    | ResolvedSuperviseInheritedD1AFixtureForTestOnlyInput,
  consumedActivation: ConsumedActivationClaimHandle,
  dependencies: SupervisorDependencies,
  count: { completed: number },
  stopState: StopRequestState,
  markAuthenticatedRuntimeReady: () => void,
): Promise<StopDrainedSettlement> {
  const drained = (): StopDrainedSettlement => {
    if (!stopState.requested || stopState.phase !== "IDLE" || stopState.activeSequence !== null) {
      fail(
        "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
        "signing gate claimed STOP_DRAINED with an unsettled sequence",
      );
    }
    gate.end();
    return Object.freeze({ kind: "STOP_DRAINED", phase: "IDLE", activeSequence: null });
  };
  const stopBeforeGrant = async (sequence: number): Promise<StopDrainedSettlement> => {
    if (
      !stopState.requested ||
      stopState.phase !== "BEGIN_UNGRANTED" ||
      stopState.activeSequence !== sequence
    ) {
      fail(
        "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
        "STOPPING is not bound to one exact ungranted BEGIN",
      );
    }
    await writeFrame(
      gate,
      responseBytes("STOPPING", sequence, capsuleSha256),
      dependencies.protocolTimeoutMs,
    );
    dependencies.onProtocolEvent?.("STOPPING_SENT");
    stopState.phase = "IDLE";
    stopState.activeSequence = null;
    return drained();
  };

  await writeFrame(gate, capsule, dependencies.protocolTimeoutMs);
  dependencies.onProtocolEvent?.("CAPSULE_SENT");
  for (;;) {
    const next = await Promise.race([
      reader
        .read(dependencies.protocolTimeoutMs)
        .then((frame) => ({ kind: "BEGIN" as const, frame })),
      stopState.requestedSignal.then(() => ({ kind: "STOP" as const })),
    ]);
    if (next.kind === "STOP") return drained();
    const begin = parseRequest(next.frame);
    assertBegin(begin, count.completed + 1, capsuleSha256);
    if (stopState.phase !== "IDLE" || stopState.activeSequence !== null) {
      fail(
        "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
        "BEGIN arrived while another signing sequence remained active",
      );
    }
    stopState.phase = "BEGIN_UNGRANTED";
    stopState.activeSequence = begin.sequence;
    dependencies.onProtocolEvent?.("BEGIN_RECEIVED");
    if (count.completed === 0) {
      // The first authenticated BEGIN proves that the exact native child has
      // completed loader/runtime initialization and parsed the bound capsule.
      // Retire both owner-only launch paths before any signer authority or
      // GRANTED response can exist; substitution still fails closed here.
      await dependencies.releaseExecutableLaunchPath();
      markAuthenticatedRuntimeReady();
    }
    if (stopState.requested) return stopBeforeGrant(begin.sequence);
    await verifyExactConsumedActivation(consumedActivation, dependencies.verifyConsumedActivation);
    let stoppedBeforeGrant = false;
    try {
      await dependencies.holdSignerAuthority(input.signerLease, async (authoritySignal) => {
        if (authoritySignal.aborted) {
          fail(
            "AEN_INHERITED_SUPERVISOR_AUTHORITY_FAILED",
            "signer authority was revoked before GRANTED",
          );
        }
        if (stopState.requested) {
          await stopBeforeGrant(begin.sequence);
          stoppedBeforeGrant = true;
          return;
        }
        stopState.phase = "GRANT_IN_FLIGHT";
        await writeFrame(
          gate,
          responseBytes("GRANTED", begin.sequence, capsuleSha256),
          dependencies.protocolTimeoutMs,
        );
        stopState.phase = "GRANTED";
        dependencies.onProtocolEvent?.("GRANTED_SENT");
        const end = parseRequest(
          await reader.read(dependencies.protocolTimeoutMs, authoritySignal),
        );
        assertEnd(end, begin.sequence, capsuleSha256);
        stopState.phase = "END_RECEIVED";
        dependencies.onProtocolEvent?.("END_RECEIVED");
        if (authoritySignal.aborted) {
          fail(
            "AEN_INHERITED_SUPERVISOR_AUTHORITY_FAILED",
            "signer authority was revoked before COMPLETED",
          );
        }
        stopState.phase = "COMPLETION_IN_FLIGHT";
        await writeFrame(
          gate,
          responseBytes("COMPLETED", begin.sequence, capsuleSha256),
          dependencies.protocolTimeoutMs,
        );
        dependencies.onProtocolEvent?.("COMPLETED_SENT");
        count.completed += 1;
        stopState.phase = "IDLE";
        stopState.activeSequence = null;
      });
    } catch (error) {
      if (error instanceof InheritedSupervisorError) throw error;
      fail(
        "AEN_INHERITED_SUPERVISOR_AUTHORITY_FAILED",
        "signer authority failed during an inherited protocol operation",
        error,
      );
    }
    if (stoppedBeforeGrant) return drained();
    if (stopState.requested) return drained();
  }
}

async function runSupervisor(
  input:
    | ResolvedSuperviseInheritedD1ANodeInput
    | ResolvedSuperviseInheritedD1AFixtureForTestOnlyInput,
  dependencies: SupervisorDependencies,
): Promise<InheritedSupervisorCompletedRun> {
  requireAbortSignal(input.signal);
  if (input.signal.aborted) {
    fail("AEN_INHERITED_SUPERVISOR_INPUT_INVALID", "stop signal is already aborted");
  }
  const activation = parsePreparedActivationHandle(input.activation);
  const binding = parseRuntimeBinding(input.runtimeBinding);
  assertCrossDomainBindings(activation, input.signerLease, binding);
  await Promise.all([
    assertPrivateDirectory(input.socketRoot),
    dependencies.assertExecutableStable(),
    assertDurablePreparedActivation(activation, dependencies.inspectPreparedActivation),
    dependencies.assertSignerLeaseHeld(input.signerLease),
  ]);

  let gatePair: SupervisorSocketPair | undefined;
  let lifetimePair: SupervisorSocketPair | undefined;
  let evidencePair: SupervisorSocketPair | undefined;
  let child: ChildProcess | undefined;
  let exit: Promise<ChildExit> | undefined;
  const childDeathState: ChildDeathState = { observed: false };
  const stopState = createStopRequestState();
  let termination: Promise<ChildTerminationObservation> | undefined;
  const terminateSpawnedChild = (): Promise<ChildTerminationObservation> => {
    if (
      child === undefined ||
      gatePair === undefined ||
      lifetimePair === undefined ||
      exit === undefined
    ) {
      fail(
        "AEN_INHERITED_SUPERVISOR_CHILD_EXITED",
        "BLOCKED_CRITICAL_RETAINED_CHILD: exact spawned child exists without complete termination handles",
      );
    }
    termination ??= terminateExactChild(
      child,
      gatePair.supervisor,
      lifetimePair.supervisor,
      exit,
      dependencies.terminationTimeoutMs,
      dependencies.signalChild,
    );
    return termination;
  };
  try {
    gatePair = await createPrivateUnixSocketPair(
      input.socketRoot,
      "gate",
      dependencies.protocolTimeoutMs,
    );
    lifetimePair = await createPrivateUnixSocketPair(
      input.socketRoot,
      "lifetime",
      dependencies.protocolTimeoutMs,
    );
    evidencePair = await createPrivateUnixSocketPair(
      input.socketRoot,
      "stopped-evidence",
      dependencies.protocolTimeoutMs,
    );
    await Promise.all([
      dependencies.assertExecutableStable(),
      assertDurablePreparedActivation(activation, dependencies.inspectPreparedActivation),
      dependencies.assertSignerLeaseHeld(input.signerLease),
    ]);
    if (input.signal.aborted) {
      fail(
        "AEN_INHERITED_SUPERVISOR_INPUT_INVALID",
        "stop linearized before activation nonce consumption",
      );
    }
    // Close the source and prepared-claim state one final time before exposing
    // the private snapshot pathname to the kernel. No nonce, capsule, or signer
    // callback authority exists yet.
    await dependencies.assertExecutableStable();
    await assertDurablePreparedActivation(activation, dependencies.inspectPreparedActivation);
    await dependencies.assertSignerLeaseHeld(input.signerLease);
    if (input.signal.aborted) {
      fail(
        "AEN_INHERITED_SUPERVISOR_INPUT_INVALID",
        "stop linearized during the final point-of-use closure",
      );
    }
    await dependencies.beforeInheritedExecutableSpawn?.(dependencies.executable.launchPath);
    child = dependencies.spawnChild(gatePair.child, lifetimePair.child, evidencePair.child);
    exit = childExitPromise(child, childDeathState);
    void exit.catch(() => undefined);
    const stoppedEvidence = collectStoppedEvidence(
      evidencePair.supervisor,
      stopState,
      childDeathState,
    );
    void stoppedEvidence.catch(() => undefined);
    const spawned = childSpawned(child);
    // child_process has duplicated the exact connected endpoints into FD3,
    // FD4, and duplex FD6. Darwin intentionally has no FD5 executable handoff;
    // Linux and the portable fixture use FD5 only through explicit spawn
    // adapters. The attested aend source never delegates FD6: it writes one
    // canonical STOPPED frame, half-closes, and waits for the hash-bound ACK.
    gatePair.child.destroy();
    lifetimePair.child.destroy();
    evidencePair.child.destroy();
    try {
      await spawned;
    } catch (error) {
      await terminateSpawnedChild();
      fail(
        "AEN_INHERITED_SUPERVISOR_SPAWN_FAILED",
        "fixed child executable did not spawn and reached its exact close boundary",
        error,
      );
    }
    if (child.pid === undefined) {
      fail("AEN_INHERITED_SUPERVISOR_SPAWN_FAILED", "spawned child has no process identifier");
    }
    dependencies.onChildSpawned?.(child.pid);

    // Darwin cannot execute Mach-O through /dev/fd. The first kernel receipt
    // therefore proves that the just-spawned PID is the exact retained vnode
    // and bytes before the durable nonce is consumed.
    const firstAttestation = await dependencies.attestSpawnedExecutable(child, "PRE_NONCE");
    assertSpawnedChildAwaitingAuthority(child, "pre-nonce executable-attestation");
    if (input.signal.aborted) {
      fail(
        "AEN_INHERITED_SUPERVISOR_INPUT_INVALID",
        "stop linearized after executable attestation and before nonce consumption",
      );
    }
    await assertDurablePreparedActivation(activation, dependencies.inspectPreparedActivation);
    await dependencies.assertSignerLeaseHeld(input.signerLease);

    let consumedActivation: ConsumedActivationClaimHandle;
    try {
      consumedActivation = parseConsumedActivationHandle(
        await dependencies.consumeActivation(activation),
      );
      assertConsumedDerivedFromPrepared(activation, consumedActivation);
      await verifyExactConsumedActivation(
        consumedActivation,
        dependencies.verifyConsumedActivation,
      );
    } catch (error) {
      if (error instanceof InheritedSupervisorError) throw error;
      fail(
        "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
        "activation nonce consumption or point-of-use closure failed",
        error,
      );
    }
    if (input.signal.aborted) {
      fail(
        "AEN_INHERITED_SUPERVISOR_INPUT_INVALID",
        "stop linearized after nonce consumption and before final process proof",
      );
    }
    await dependencies.assertSignerLeaseHeld(input.signerLease);
    const secondAttestation = await dependencies.attestSpawnedExecutable(child, "POST_NONCE");
    if (
      secondAttestation.canonicalReceipt !== firstAttestation.canonicalReceipt ||
      secondAttestation.receiptSha256 !== firstAttestation.receiptSha256 ||
      secondAttestation.processIdentitySha256 !== firstAttestation.processIdentitySha256
    ) {
      fail(
        "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
        "spawned executable identity changed across the nonce-consumption boundary",
      );
    }
    assertSpawnedChildAwaitingAuthority(child, "post-nonce executable-attestation");
    await verifyExactConsumedActivation(consumedActivation, dependencies.verifyConsumedActivation);
    await dependencies.assertSignerLeaseHeld(input.signerLease);
    assertSpawnedChildAwaitingAuthority(child, "final consumed-claim and signer closure");

    let markAuthenticatedRuntimeReady = (): void => undefined;
    let authenticatedRuntimeReady = false;
    const authenticatedRuntimeReadySignal = new Promise<void>((resolve) => {
      markAuthenticatedRuntimeReady = () => {
        if (authenticatedRuntimeReady) return;
        authenticatedRuntimeReady = true;
        resolve();
      };
    });
    const liveObservation =
      dependencies.observeAuthenticatedLiveSession === undefined
        ? undefined
        : (() => {
            if (dependencies.runtimeAuditBinding === undefined) {
              fail(
                "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
                "fixed live observer is missing its authenticated runtime binding",
              );
            }
            const liveSession = mintAuthenticatedD1ALiveSession({
              runtimeBinding: dependencies.runtimeAuditBinding,
              attestation: firstAttestation,
            });
            return authenticatedRuntimeReadySignal
              .then(() => dependencies.observeAuthenticatedLiveSession!(liveSession))
              .then(
                (value) => ({ kind: "OBSERVED" as const, value }),
                (error: unknown) => ({ kind: "FAILED" as const, error }),
              );
          })();

    // The exact process identity has survived both nonce gates. The first
    // bound BEGIN will now prove native runtime readiness and retire both
    // launch paths before any GRANTED signer authority can exist.
    const capsule = capsuleBytes(
      consumedActivation,
      input.signerLease,
      binding,
      child.pid,
      firstAttestation.processIdentitySha256,
    );
    const capsuleSha256 = sha256(capsule);

    const reader = new BoundedLineReader(gatePair.supervisor);
    const count = { completed: 0 };
    const rawProtocol = runProtocol(
      gatePair.supervisor,
      reader,
      capsule,
      capsuleSha256,
      input,
      consumedActivation,
      dependencies,
      count,
      stopState,
      markAuthenticatedRuntimeReady,
    );
    void rawProtocol.catch(() => undefined);
    const protocol = rawProtocol.then(
      (value) => ({ kind: "PROTOCOL_ENDED" as const, value }),
      (error: unknown) => ({ kind: "FAILED" as const, error }),
    );
    const outcome = await Promise.race([
      protocol,
      exit.then((observed) => ({ kind: "CHILD_EXITED" as const, observed })),
      lifetimeLoss(lifetimePair.supervisor).catch((error: unknown) => ({
        kind: "FAILED" as const,
        error,
      })),
      stoppedEvidence.then(
        () => ({ kind: "STOPPED_EVIDENCE_BEFORE_STOP" as const }),
        (error: unknown) => ({ kind: "FAILED" as const, error }),
      ),
      requestedStop(input.signal, child, lifetimePair.supervisor, stopState),
    ]);
    const stopRequestedBeforeExitObservation =
      outcome.kind === "ABORTED" || (outcome.kind === "PROTOCOL_ENDED" && stopState.requested);
    if (!stopRequestedBeforeExitObservation) {
      await terminateSpawnedChild();
      await awaitProtocolClosure(protocol, dependencies.terminationTimeoutMs);
      if (outcome.kind === "FAILED") {
        if (outcome.error instanceof InheritedSupervisorError) throw outcome.error;
        fail(
          "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
          "inherited protocol channel failed closed",
          outcome.error,
        );
      }
      fail(
        "AEN_INHERITED_SUPERVISOR_CHILD_EXITED",
        "child exited before the supervisor requested shutdown",
      );
    }
    const evidenceOutcome = await Promise.race([
      stoppedEvidence.then(
        (value) => ({ kind: "STOPPED_EVIDENCE" as const, value }),
        (error: unknown) => ({ kind: "FAILED" as const, error }),
      ),
      exit.then((observed) => ({ kind: "CHILD_EXITED" as const, observed })),
      delay(dependencies.terminationTimeoutMs).then(() => ({ kind: "TIMEOUT" as const })),
    ]);
    if (evidenceOutcome.kind !== "STOPPED_EVIDENCE") {
      await terminateSpawnedChild();
      await awaitProtocolClosure(protocol, dependencies.terminationTimeoutMs);
      if (evidenceOutcome.kind === "FAILED") {
        if (evidenceOutcome.error instanceof InheritedSupervisorError) {
          throw evidenceOutcome.error;
        }
        fail(
          "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
          "stopped evidence protocol failed closed",
          evidenceOutcome.error,
        );
      }
      fail(
        "AEN_INHERITED_SUPERVISOR_CHILD_EXITED",
        evidenceOutcome.kind === "CHILD_EXITED"
          ? "exact child exited before one authenticated STOPPED checkpoint was observed"
          : "exact child emitted no authenticated STOPPED checkpoint within the bounded shutdown window",
      );
    }
    const stoppedCheckpoint = parseAndBindStoppedEvidence(evidenceOutcome.value, {
      processPid: child.pid,
      processIdentitySha256: firstAttestation.processIdentitySha256,
      activationNonceSha256: consumedActivation.nonceSha256,
      capsuleSha256,
      runtimeInstanceId: input.signerLease.lease.runtimeInstanceId,
      chainId: input.signerLease.lease.chainId,
      genesisSha256: input.signerLease.lease.genesisSha256,
      genesisAppHashSha256: binding.genesisAppHashSha256,
      consensusPublicKeyFingerprintSha256: input.signerLease.lease.fingerprint,
    });
    if (childDeathState.observed) {
      await terminateSpawnedChild();
      await awaitProtocolClosure(protocol, dependencies.terminationTimeoutMs);
      fail(
        "AEN_INHERITED_SUPERVISOR_CHILD_EXITED",
        "exact child exited before its STOPPED evidence was accepted for ACK",
      );
    }
    await sendStoppedEvidenceAck(
      evidencePair.supervisor,
      stoppedCheckpoint.canonicalMessageSha256,
      dependencies.protocolTimeoutMs,
    );
    const signingGateStop = await awaitProtocolClosure(
      rawProtocol,
      dependencies.terminationTimeoutMs,
    );
    const terminationObservation = await terminateSpawnedChild();
    assertCleanRequestedStopTermination(terminationObservation);
    let fixedLiveObservation: D1AFixedLiveObservation | undefined;
    if (liveObservation !== undefined) {
      if (!authenticatedRuntimeReady) {
        fail(
          "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
          "fixed live observation never reached authenticated runtime readiness",
        );
      }
      const observed = await liveObservation;
      if (observed.kind === "FAILED") {
        fail(
          "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
          "fixed live observation failed before the authenticated child closed",
          observed.error,
        );
      }
      fixedLiveObservation = observed.value;
    }
    const receipt: InheritedSupervisorClosedReceipt = Object.freeze({
      schemaVersion: 2,
      kind: "agng.aen.d1a.inherited-supervisor-closed-receipt.v2",
      status: "CLOSED_PRIVATE_FD_SESSION_AFTER_REQUESTED_STOP_NONAUTHORIZING",
      capsuleSha256,
      activationNonceSha256: consumedActivation.nonceSha256,
      completedSigningOperations: count.completed,
      childPidEvidenceOnly: child.pid,
      termination: "EXACT_CHILD_HANDLE_TERMINATED",
      childExit: Object.freeze({
        closeEventObserved: true,
        stopRequestedBeforeExitObservation: true,
        code: terminationObservation.exit.code,
        signal: terminationObservation.exit.signal,
        spawnErrorObserved: false,
        sigtermIssued: terminationObservation.sigtermIssued,
        sigkillIssued: terminationObservation.sigkillIssued,
      }),
      processIdentityAuthority:
        "EXACT_DARWIN_PROCESS_EXECUTABLE_AT_PRE_AND_POST_NONCE_GATES_NONAUTHORIZING",
      processExecutableReceiptSha256: firstAttestation.receiptSha256,
      processIdentitySha256: firstAttestation.processIdentitySha256,
      stoppedCheckpoint,
      signingGateStop,
      activationAuthority: "NONE",
    });
    return Object.freeze({
      consumedActivation,
      receipt,
      ...(fixedLiveObservation === undefined ? {} : { liveObservation: fixedLiveObservation }),
      activationAuthority: "NONE",
    });
  } finally {
    gatePair?.child.destroy();
    gatePair?.supervisor.destroy();
    lifetimePair?.child.destroy();
    lifetimePair?.supervisor.destroy();
    evidencePair?.child.destroy();
    evidencePair?.supervisor.destroy();
    if (
      child !== undefined &&
      child.pid !== undefined &&
      child.exitCode === null &&
      child.signalCode === null
    ) {
      await terminateSpawnedChild();
    }
  }
}

async function resolveProductionRuntimeBinding(
  activation: PreparedActivationClaimHandle,
): Promise<InheritedSupervisorRuntimeBinding> {
  const policy: RuntimeRootPolicy = {
    runtimeRoot: activation.policy.nodeRuntimeRoot,
    repositoryRoot: activation.policy.repositoryRoot,
    synchronizedRoots: [...activation.policy.synchronizedRoots],
    ...(activation.policy.expectedUid === undefined
      ? {}
      : { expectedUid: activation.policy.expectedUid }),
  };
  let genesis: Buffer;
  let nodeKey: Buffer;
  let validatorKey: Buffer;
  let signingState: Buffer;
  try {
    [genesis, nodeKey, validatorKey, signingState] = await Promise.all([
      readSensitiveFile(policy, "config/genesis.json", { maxBytes: 1024 * 1024 }),
      readSensitiveFile(policy, "config/node_key.json", { maxBytes: 16 * 1024 }),
      readSensitiveFile(policy, "config/priv_validator_key.json", { maxBytes: 16 * 1024 }),
      readSensitiveFile(policy, "data/priv_validator_state.json", { maxBytes: 16 * 1024 }),
    ]);
  } catch (error) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "fixed private runtime files cannot be bound at point of use",
      error,
    );
  }
  if (sha256(genesis) !== activation.policy.genesisSha256) {
    fail(
      "AEN_INHERITED_SUPERVISOR_ACTIVATION_INVALID",
      "fixed runtime genesis differs from the activation claim",
    );
  }
  return Object.freeze({
    runtimeRoot: activation.policy.nodeRuntimeRoot,
    genesisAppHashSha256: genesisAppHashSha256(genesis),
    nodeKeySha256: sha256(nodeKey),
    validatorKeySha256: sha256(validatorKey),
    signingStateSha256: sha256(signingState),
  });
}

interface ProductionExecutableReference {
  readonly path: string;
  readonly identity: A2MaterializedFileIdentity;
}

interface ProductionExecutableReferences {
  readonly node: ProductionExecutableReference;
  readonly processProbe: ProductionExecutableReference;
}

function productionExecutables(
  materialization: A2PrelaunchPointOfUseMaterialization,
  evidenceRootPolicy: RuntimeRootPolicy,
): ProductionExecutableReferences {
  try {
    assertAuthenticA2PrelaunchPointOfUseMaterialization(materialization);
  } catch (error) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "A2 materialization was not issued by the production point-of-use verifier",
      error,
    );
  }
  if (
    materialization.kind !== "agng.aen.a2.point-of-use-materialization.v1" ||
    materialization.status !== "EXACT_PRELAUNCH_BYTES_SEMANTICALLY_VERIFIED_NONAUTHORIZING" ||
    materialization.activationAuthority !== "NONE" ||
    materialization.runtimeAuthority !== "NONE" ||
    materialization.executable !== false ||
    materialization.candidate.operatorBoundary.inheritedProtocol !==
      "FD3_FD4_FD6_CAPSULE_GATE_LIFETIME_AND_STOPPED_ACK_V2" ||
    materialization.candidate.operatorBoundary.pathOrArgumentActivationAuthority !== false
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "A2 materialization is not the exact nonauthorizing inherited-protocol candidate",
    );
  }
  const root = normalizeAbsolutePath(evidenceRootPolicy.runtimeRoot, "A2 evidence root");
  const binaryPath = materialization.candidate.node.binaryPath;
  const processProbePath = path.posix.join(path.posix.dirname(binaryPath), "aen-process-probe");
  const identity = materialization.files.find((entry) => entry.path === binaryPath);
  const processProbeIdentity = materialization.files.find(
    (entry) => entry.path === processProbePath,
  );
  if (
    identity === undefined ||
    identity.bytes !== materialization.candidate.node.binaryBytes ||
    identity.sha256 !== materialization.candidate.node.binarySha256 ||
    identity.mode !== PRIVATE_EXECUTABLE_MODE ||
    identity.type !== "REGULAR_FILE" ||
    identity.hardLinkCount !== 1
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "A2 node executable identity is not closed over the materialized bytes",
    );
  }
  if (
    processProbeIdentity === undefined ||
    processProbeIdentity.bytes <= 0 ||
    processProbeIdentity.mode !== PRIVATE_EXECUTABLE_MODE ||
    processProbeIdentity.type !== "REGULAR_FILE" ||
    processProbeIdentity.hardLinkCount !== 1
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "A2 process-probe executable identity is not closed over the materialized bytes",
    );
  }
  const executable = path.resolve(root, binaryPath);
  const processProbe = path.resolve(root, processProbePath);
  if (
    path.relative(root, executable).startsWith("..") ||
    path.relative(root, processProbe).startsWith("..")
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "A2 node or process-probe executable resolves outside its evidence root",
    );
  }
  return Object.freeze({
    node: Object.freeze({ path: executable, identity }),
    processProbe: Object.freeze({ path: processProbe, identity: processProbeIdentity }),
  });
}

function assertMaterializationActivationBinding(
  materialization: A2PrelaunchPointOfUseMaterialization,
  activation: PreparedActivationClaimHandle,
): void {
  if (
    activation.policy.candidateIdentitySha256 !== materialization.candidateIdentitySha256 ||
    activation.policy.sourceCommit !== materialization.candidate.releaseIdentity.sourceCommit ||
    activation.policy.sourceTree !== materialization.candidate.releaseIdentity.sourceTree ||
    activation.policy.binarySha256 !== materialization.candidate.node.binarySha256 ||
    activation.policy.chainId !== materialization.candidate.genesis.cosmosChainId ||
    activation.policy.genesisSha256 !== materialization.candidate.genesis.resolvedInstance.sha256
  ) {
    fail(
      "AEN_INHERITED_SUPERVISOR_A2_BINDING_INVALID",
      "activation lifecycle is not bound to the exact materialized candidate, source, binary, chain, and resolved genesis",
    );
  }
}

/** @internal Pure hostile-test assertion; intentionally absent from package-root exports. */
export function assertMaterializationActivationBindingForTestOnly(
  materialization: A2PrelaunchPointOfUseMaterialization,
  activation: PreparedActivationClaimHandle,
): void {
  assertMaterializationActivationBinding(materialization, activation);
}

/** @internal Pure hostile-test assertion; intentionally absent from package-root exports. */
export function assertProvisionReceiptBindingsForTestOnly(
  provisionReceiptBytes: unknown,
  materialization: A2PrelaunchPointOfUseMaterialization,
  activation: PreparedActivationClaimHandle,
  signerLease: SignerLeaseHandle,
): void {
  const receipt = parseProvisionReceiptBytes(provisionReceiptBytes);
  assertProvisionReceiptBindings(receipt, materialization, activation, signerLease);
}

async function superviseResolvedInheritedD1ANode(
  input: Omit<SuperviseInheritedD1ANodeInput, "provisionReceiptBytes">,
  executableReferences: ProductionExecutableReferences,
  fixedObservation?: Readonly<{
    receipt: ProvisionReceiptV2;
    listenerProbe: DarwinListenerProbeSession;
    requestStop: () => void;
  }>,
): Promise<InheritedSupervisorCompletedRun> {
  if (process.platform !== "darwin") {
    fail(
      "AEN_INHERITED_SUPERVISOR_SPAWN_FAILED",
      "the authenticated D1A production supervisor currently requires the reviewed Darwin process probe",
    );
  }
  const executable = await openAuthenticatedExecutable(
    executableReferences.node.path,
    input.socketRoot,
    executableReferences.node.identity,
  );
  let processProbe: AuthenticatedExecutable | undefined;
  try {
    processProbe = await openAuthenticatedExecutable(
      executableReferences.processProbe.path,
      input.socketRoot,
      executableReferences.processProbe.identity,
    );
    const runtimeBinding = await resolveProductionRuntimeBinding(input.activation);
    const runtimeAuditBinding =
      fixedObservation === undefined
        ? undefined
        : fixedRuntimeAuditBinding(input.materialization, fixedObservation.receipt, runtimeBinding);
    return await runSupervisor(
      { ...input, runtimeBinding },
      {
        executable,
        ...(runtimeAuditBinding === undefined ? {} : { runtimeAuditBinding }),
        protocolTimeoutMs: PRODUCTION_PROTOCOL_TIMEOUT_MS,
        terminationTimeoutMs: PRODUCTION_TERMINATION_TIMEOUT_MS,
        assertExecutableStable: async () => {
          await assertAuthenticA2PrelaunchPointOfUseMaterializationStable(input.materialization);
          await assertA2EvidenceRootBinding(input.materialization, input.evidenceRootPolicy);
          await Promise.all([
            assertPrivateExecutable(executableReferences.node.path),
            assertPrivateExecutable(executableReferences.processProbe.path),
            assertAuthenticatedExecutableStable(executable),
            assertAuthenticatedExecutableStable(processProbe!),
          ]);
        },
        spawnChild: (gate, lifetime, stoppedEvidence) => {
          if (executable.launchPath === null) {
            fail(
              "AEN_INHERITED_SUPERVISOR_SPAWN_FAILED",
              "Darwin node launch path was released before spawn",
            );
          }
          return spawn(executable.launchPath, [], {
            cwd: "/",
            detached: false,
            env: {},
            stdio: ["ignore", "ignore", "ignore", gate, lifetime, "ignore", stoppedEvidence],
            windowsHide: true,
          });
        },
        attestSpawnedExecutable: async (child, phase) =>
          attestDarwinSpawnedExecutable(
            processProbe!,
            executable,
            child,
            phase,
            PRODUCTION_PROTOCOL_TIMEOUT_MS,
          ),
        releaseExecutableLaunchPath: async () =>
          releaseAuthenticatedExecutableLaunchPaths([executable, processProbe!]),
        inspectPreparedActivation: async (handle) => inspectActivationJournal(handle.policy),
        assertSignerLeaseHeld: inspectSignerLeaseHeld,
        consumeActivation: consumeActivationNonce,
        verifyConsumedActivation: verifyConsumedActivationNonceAtPointOfUse,
        holdSignerAuthority: withSignerAuthority,
        ...(fixedObservation === undefined
          ? {}
          : {
              observeAuthenticatedLiveSession: (session: AuthenticatedD1ALiveSession) =>
                collectFixedLiveObservation(session, fixedObservation.listenerProbe).finally(
                  fixedObservation.requestStop,
                ),
            }),
        signalChild: (child, signal) => child.kill(signal),
      },
    );
  } finally {
    await closeAuthenticatedExecutables([
      executable,
      ...(processProbe === undefined ? [] : [processProbe]),
    ]);
  }
}

function beginSuperviseInheritedD1ANode(
  input: SuperviseInheritedD1ANodeInput,
  collectFixedObservation = false,
): Promise<InheritedSupervisorCompletedRun> {
  // All receipt parsing and cross-domain comparison remains synchronous and
  // precedes the first await, private-runtime read, or nonce-consumption path.
  // The detached asynchronous input deliberately excludes caller-owned bytes.
  const receipt = parseProvisionReceiptBytes(input.provisionReceiptBytes);
  const executableReferences = productionExecutables(
    input.materialization,
    input.evidenceRootPolicy,
  );
  assertMaterializationActivationBinding(input.materialization, input.activation);
  const activation = parsePreparedActivationHandle(input.activation);
  assertProvisionReceiptBindings(receipt, input.materialization, activation, input.signerLease);
  const controllerStop = collectFixedObservation ? new AbortController() : undefined;
  const stopSignal = controllerStop?.signal ?? input.signal;
  const forwardCallerStop = (): void => controllerStop?.abort();
  if (controllerStop !== undefined) {
    if (input.signal.aborted) controllerStop.abort();
    else input.signal.addEventListener("abort", forwardCallerStop, { once: true });
  }
  const detachedInput = {
    materialization: input.materialization,
    evidenceRootPolicy: input.evidenceRootPolicy,
    activation,
    signerLease: input.signerLease,
    socketRoot: input.socketRoot,
    signal: stopSignal,
  } satisfies Omit<SuperviseInheritedD1ANodeInput, "provisionReceiptBytes">;
  const releaseInFlight = acquireInFlightPreparedActivationHandle(activation);
  const run = async (): Promise<InheritedSupervisorCompletedRun> => {
    if (controllerStop === undefined) {
      return superviseResolvedInheritedD1ANode(detachedInput, executableReferences);
    }
    let listenerProbe: DarwinListenerProbeSession | undefined;
    try {
      listenerProbe = await prepareDarwinListenerProbeSession({
        materialization: input.materialization,
        snapshotRootPolicy: {
          runtimeRoot: input.socketRoot,
          repositoryRoot: input.evidenceRootPolicy.repositoryRoot,
          synchronizedRoots: [...input.evidenceRootPolicy.synchronizedRoots],
          ...(input.evidenceRootPolicy.expectedUid === undefined
            ? {}
            : { expectedUid: input.evidenceRootPolicy.expectedUid }),
        },
      });
      return await superviseResolvedInheritedD1ANode(detachedInput, executableReferences, {
        receipt,
        listenerProbe,
        requestStop: () => controllerStop.abort(),
      });
    } finally {
      await listenerProbe?.close();
    }
  };
  return run().finally(() => {
    input.signal.removeEventListener("abort", forwardCallerStop);
    releaseInFlight();
  });
}

export function superviseInheritedD1ANode(
  input: SuperviseInheritedD1ANodeInput,
): Promise<InheritedSupervisorCompletedRun> {
  try {
    return beginSuperviseInheritedD1ANode(input);
  } catch (error) {
    return Promise.reject(
      normalizeError(
        error,
        "AEN_INHERITED_SUPERVISOR_INPUT_INVALID",
        "supervisor preflight rejected with a non-Error reason",
      ),
    );
  }
}

/**
 * Fixed controller-only production composition. It exposes no observer,
 * transport, URL, process, or shutdown hook to callers; successful evidence
 * collection itself aborts the controller-owned signal and closes FD4.
 */
export function superviseInheritedD1ANodeWithFixedLiveObservation(
  input: SuperviseInheritedD1ANodeInput,
): Promise<InheritedSupervisorObservedRun> {
  try {
    return beginSuperviseInheritedD1ANode(input, true).then((run) => {
      if (!("liveObservation" in run)) {
        fail(
          "AEN_INHERITED_SUPERVISOR_PROTOCOL_INVALID",
          "fixed controller composition closed without live evidence",
        );
      }
      return run as InheritedSupervisorObservedRun;
    });
  } catch (error) {
    return Promise.reject(
      normalizeError(
        error,
        "AEN_INHERITED_SUPERVISOR_INPUT_INVALID",
        "fixed-observation supervisor preflight rejected with a non-Error reason",
      ),
    );
  }
}

async function superviseResolvedInheritedD1AFixtureForTestOnly(
  input: ResolvedSuperviseInheritedD1AFixtureForTestOnlyInput,
  testDependencies: InheritedSupervisorTestDependencies,
  protocolTimeoutMs: number,
  terminationTimeoutMs: number,
  directNativeExecutable: boolean,
): Promise<InheritedSupervisorCompletedRun> {
  const executable = await openAuthenticatedExecutable(
    input.fixtureExecutablePath,
    input.socketRoot,
  );
  try {
    const inheritedPath = inheritedExecutableReadPath();
    const fixtureLoader = directNativeExecutable
      ? null
      : `import { readFile } from "node:fs/promises";` +
        `const source = await readFile(${JSON.stringify(inheritedPath)});` +
        `await import("data:text/javascript;base64," + source.toString("base64"));`;
    return await runSupervisor(input, {
      executable,
      protocolTimeoutMs,
      terminationTimeoutMs,
      assertExecutableStable: async () => {
        await assertPrivateExecutable(input.fixtureExecutablePath);
        await assertAuthenticatedExecutableStable(executable);
      },
      spawnChild: (gate, lifetime, stoppedEvidence) => {
        const launchPath = directNativeExecutable
          ? (executable.launchPath ?? inheritedExecutableSpawnPath())
          : process.execPath;
        const launchArguments = directNativeExecutable
          ? []
          : ["--input-type=module", "--eval", fixtureLoader!];
        return spawn(launchPath, launchArguments, {
          cwd: "/",
          detached: false,
          env: {},
          stdio: [
            "ignore",
            "ignore",
            "ignore",
            gate,
            lifetime,
            directNativeExecutable && process.platform === "darwin"
              ? "ignore"
              : executable.handle.fd,
            stoppedEvidence,
          ],
          windowsHide: true,
        });
      },
      attestSpawnedExecutable: async (child, phase) => {
        if (child.pid === undefined) {
          fail(
            "AEN_INHERITED_SUPERVISOR_CHILD_EXITED",
            "test child has no process identifier at its executable-attestation boundary",
          );
        }
        const testIdentityVariation =
          (await testDependencies.attestSpawnedExecutableForTestOnly?.(child.pid, phase)) ??
          "stable";
        await assertAuthenticatedExecutableStable(executable);
        const canonicalReceipt = JSON.stringify({
          kind: "agng.aen.d1a.test-only-executable-attestation.v1",
          pid: child.pid,
          dev: executable.identity.dev.toString(10),
          ino: executable.identity.ino.toString(10),
          sha256: executable.identity.sha256,
          testIdentityVariation,
        });
        return Object.freeze({
          canonicalReceipt,
          receiptSha256: sha256(canonicalReceipt),
          processIdentitySha256: sha256(`test-only-process-identity\u0000${canonicalReceipt}`),
        });
      },
      releaseExecutableLaunchPath: async () => releaseAuthenticatedExecutableLaunchPath(executable),
      inspectPreparedActivation: testDependencies.inspectPreparedActivation,
      assertSignerLeaseHeld: testDependencies.assertSignerLeaseHeld,
      consumeActivation: testDependencies.consumeActivation,
      verifyConsumedActivation: testDependencies.verifyConsumedActivation,
      holdSignerAuthority: testDependencies.holdSignerAuthority,
      signalChild: (child, signal) => {
        if (testDependencies.signalChildForTestOnly === undefined) return child.kill(signal);
        if (child.pid === undefined) {
          fail(
            "AEN_INHERITED_SUPERVISOR_CHILD_EXITED",
            "test child has no process identifier at the termination boundary",
          );
        }
        return testDependencies.signalChildForTestOnly(child.pid, signal);
      },
      ...(testDependencies.beforeInheritedExecutableSpawn === undefined
        ? {}
        : { beforeInheritedExecutableSpawn: testDependencies.beforeInheritedExecutableSpawn }),
      ...(testDependencies.onProtocolEvent === undefined
        ? {}
        : { onProtocolEvent: testDependencies.onProtocolEvent }),
      ...(testDependencies.onChildSpawned === undefined
        ? {}
        : { onChildSpawned: testDependencies.onChildSpawned }),
    });
  } finally {
    await closeAuthenticatedExecutable(executable);
  }
}

/** @internal Runs only a private owner-only fixture executable in portable tests. */
function beginSuperviseInheritedD1AFixtureForTestOnly(
  input: SuperviseInheritedD1AFixtureForTestOnlyInput,
  testDependencies: InheritedSupervisorTestDependencies,
  directNativeExecutable = false,
): Promise<InheritedSupervisorCompletedRun> {
  const receipt = parseProvisionReceiptBytes(input.provisionReceiptBytes);
  const activation = parsePreparedActivationHandle(input.activation);
  assertProvisionReceiptActivationSignerBindings(receipt, activation, input.signerLease);
  const protocolTimeoutMs = testDependencies.protocolTimeoutMs ?? 500;
  const terminationTimeoutMs = testDependencies.terminationTimeoutMs ?? 500;
  if (
    protocolTimeoutMs < 10 ||
    protocolTimeoutMs > PRODUCTION_PROTOCOL_TIMEOUT_MS ||
    terminationTimeoutMs < 10 ||
    terminationTimeoutMs > PRODUCTION_TERMINATION_TIMEOUT_MS
  ) {
    fail("AEN_INHERITED_SUPERVISOR_INPUT_INVALID", "test timeouts exceed their fixed bounds");
  }
  const executablePath = normalizeAbsolutePath(input.fixtureExecutablePath, "fixture executable");
  const detachedInput = {
    fixtureExecutablePath: executablePath,
    activation,
    signerLease: input.signerLease,
    runtimeBinding: input.runtimeBinding,
    socketRoot: input.socketRoot,
    signal: input.signal,
  } satisfies ResolvedSuperviseInheritedD1AFixtureForTestOnlyInput;
  const releaseInFlight = acquireInFlightPreparedActivationHandle(activation);
  return superviseResolvedInheritedD1AFixtureForTestOnly(
    detachedInput,
    testDependencies,
    protocolTimeoutMs,
    terminationTimeoutMs,
    directNativeExecutable,
  ).finally(releaseInFlight);
}

/** @internal Retains Promise-rejection semantics while its preflight remains synchronous. */
export function superviseInheritedD1AFixtureForTestOnly(
  input: SuperviseInheritedD1AFixtureForTestOnlyInput,
  testDependencies: InheritedSupervisorTestDependencies,
): Promise<InheritedSupervisorCompletedRun> {
  try {
    return beginSuperviseInheritedD1AFixtureForTestOnly(input, testDependencies);
  } catch (error) {
    return Promise.reject(
      normalizeError(
        error,
        "AEN_INHERITED_SUPERVISOR_INPUT_INVALID",
        "fixture supervisor preflight rejected with a non-Error reason",
      ),
    );
  }
}

/** @internal Exercises one already-compiled owner-only native child through FD3/FD4/FD6. */
export function superviseInheritedD1ANativeFixtureForTestOnly(
  input: SuperviseInheritedD1AFixtureForTestOnlyInput,
  testDependencies: InheritedSupervisorTestDependencies,
): Promise<InheritedSupervisorCompletedRun> {
  try {
    return beginSuperviseInheritedD1AFixtureForTestOnly(input, testDependencies, true);
  } catch (error) {
    return Promise.reject(
      normalizeError(
        error,
        "AEN_INHERITED_SUPERVISOR_INPUT_INVALID",
        "native fixture supervisor preflight rejected with a non-Error reason",
      ),
    );
  }
}

/** @internal Derives the exact point-of-use binding for a private provisioned test runtime. */
export async function resolveInheritedRuntimeBindingForTestOnly(
  activation: PreparedActivationClaimHandle,
): Promise<InheritedSupervisorRuntimeBinding> {
  return resolveProductionRuntimeBinding(parsePreparedActivationHandle(activation));
}

export const INHERITED_SUPERVISOR_NONCLAIM =
  "The Darwin inherited supervisor proves the spawned executable vnode, bytes, parent, UIDs, and " +
  "microsecond process identity at exact pre-nonce and post-nonce gates, sends the FD3 capsule while " +
  "both private launch paths remain, and uses the first authenticated BEGIN as proof of capsule parse " +
  "and runtime readiness. It then removes both exact paths before signer authority or GRANTED, and " +
  "continuously holds an existing signer-lease callback across each GRANTED/END/COMPLETED exchange. " +
  "Its receipt is not a LIVE claim, activation authority, continuous post-gate process identity, " +
  "listener inventory, same-UID adversary exclusion, or D1A audit closure; those require the remaining " +
  "runtime and post-run verifiers.";
