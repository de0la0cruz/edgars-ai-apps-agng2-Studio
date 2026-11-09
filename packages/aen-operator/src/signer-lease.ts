import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, randomUUID, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { assertOperator, failOperator, parseOperatorSchema } from "./errors.js";
import {
  assertSecureDirectory,
  assertSecureRuntimeRoot,
  ensureSecureSubdirectory,
  normalizeRuntimeRootPolicy,
  openSecureRootSession,
  pathExistsWithinRoot,
  pathsOverlap,
  readSensitiveFile,
  readSensitiveJson,
  unlinkSensitiveFileExact,
  writeAtomicSensitiveFileExact,
  writeExclusiveSensitiveFile,
} from "./filesystem.js";
import {
  ConsensusPublicKeyFingerprintSchema,
  ActiveSignerRecoveryClaimSchema,
  ActiveSignerRecoveryMaintenanceSchema,
  CompletedSignerRecoveryMaintenanceSchema,
  IdentifierSchema,
  OperatorActivationIdentifierSchema,
  Sha256HexSchema,
  SignerJournalEntrySchema,
  SignerJournalTailSchema,
  SignerLeaseSchema,
  SignerPositiveFenceArtifactSchema,
  SignerPositiveFencePayloadSchema,
  SignerProcessIdentitySchema,
  SignerRecoveryClaimSchema,
  SignerRecoveryMaintenanceReceiptSetSchema,
  SignerRecoveryMaintenanceSchema,
  SignerRegistryIdentitySchema,
  SignerRegistryPolicySchema,
  SignerTransitionRecordSchema,
  type ActiveSignerRecoveryClaim,
  type ActiveSignerRecoveryMaintenance,
  type CompletedSignerRecoveryMaintenance,
  type ConsensusPublicKeyFingerprint,
  type RuntimeRootPolicy,
  type SignerJournalAction,
  type SignerJournalEntry,
  type SignerJournalTail,
  type SignerLease,
  type SignerPositiveFenceArtifact,
  type SignerPositiveFencePayload,
  type SignerProcessIdentity,
  type SignerRecoveryClaim,
  type SignerRecoveryMaintenance,
  type SignerRecoveryMaintenanceReceiptSet,
  type SignerRegistryIdentity,
  type SignerRegistryPolicy,
  type SignerTransitionPhase,
  type SignerTransitionRecord,
} from "./schemas.js";

const REGISTRY_DIRECTORIES = [
  "leases",
  "journals",
  "journal-tails",
  "transitions",
  "transition-phases",
  "archive",
  "archive/leases",
  "fences",
  "consumed-fences",
  "recovery-claims",
  "recovery-maintenance",
] as const;
const MAX_CONTROL_BYTES = 64 * 1024;
const MAX_JOURNAL_BYTES = 8 * 1024 * 1024;
const CONSENSUS_KEY_FINGERPRINT_DOMAIN = "agng/aen/d1a/consensus-public-key-fingerprint/v1";
const CONSENSUS_ALGORITHM = "cometbft/ed25519";
const RECOVERY_MAINTENANCE_RECORD_DOMAIN = "AGNG_AEN_SIGNER_RECOVERY_MAINTENANCE_RECORD_V1\0";

function productionMachineIdentityDigest(): string {
  let rawIdentity: string;
  if (process.platform === "darwin") {
    const output = execFileSync("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], {
      encoding: "utf8",
      env: {
        HOME: "/nonexistent",
        LANG: "C",
        LC_ALL: "C",
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const match = /^\s*"IOPlatformUUID"\s*=\s*"([A-F0-9-]{36})"\s*$/mu.exec(output);
    assertOperator(
      match !== null,
      "AEN_SIGNER_HOST_IDENTITY_UNAVAILABLE",
      "the macOS hardware identity is unavailable",
    );
    rawIdentity = match[1]!;
  } else if (process.platform === "linux") {
    rawIdentity = readFileSync("/etc/machine-id", "utf8").trim();
    assertOperator(
      /^[a-f0-9]{32}$/u.test(rawIdentity),
      "AEN_SIGNER_HOST_IDENTITY_UNAVAILABLE",
      "the Linux machine identity is unavailable",
    );
  } else {
    failOperator(
      "AEN_SIGNER_HOST_IDENTITY_UNAVAILABLE",
      "the current platform has no supported machine-identity source",
    );
  }
  return createHash("sha256")
    .update("agng/aen/operator-host/v1\0", "utf8")
    .update(process.platform, "utf8")
    .update("\0", "utf8")
    .update(rawIdentity, "utf8")
    .digest("hex");
}

const PRODUCTION_HOST_ID = `host-${productionMachineIdentityDigest()}`;

function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (isErrno(error, "ESRCH")) {
      return false;
    }
    if (isErrno(error, "EPERM")) {
      return true;
    }
    throw error;
  }
}

function processStartDigest(pid: number, rawStartIdentity: string): string {
  return `process-${createHash("sha256")
    .update("agng/aen/operator-process-start/v1\0", "utf8")
    .update(process.platform, "utf8")
    .update("\0", "utf8")
    .update(String(pid), "utf8")
    .update("\0", "utf8")
    .update(rawStartIdentity, "utf8")
    .digest("hex")}`;
}

function linuxProcessStartIdentity(pid: number): string | undefined {
  let stat: string;
  try {
    stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  } catch (error) {
    if (isErrno(error, "ENOENT") || isErrno(error, "ESRCH")) {
      return undefined;
    }
    failOperator(
      "AEN_SIGNER_PROCESS_IDENTITY_UNAVAILABLE",
      `the Linux process-start identity for pid ${pid} is unavailable`,
      error,
    );
  }
  const closeParen = stat.lastIndexOf(")");
  const parsedPid = Number.parseInt(stat.slice(0, stat.indexOf(" ")), 10);
  const fieldsFromState =
    closeParen >= 0
      ? stat
          .slice(closeParen + 1)
          .trim()
          .split(/\s+/u)
      : [];
  const startTicks = fieldsFromState[19];
  assertOperator(
    parsedPid === pid && closeParen > 0 && startTicks !== undefined && /^\d+$/u.test(startTicks),
    "AEN_SIGNER_PROCESS_IDENTITY_UNAVAILABLE",
    `the Linux process-start identity for pid ${pid} is malformed`,
  );
  let bootId: string;
  try {
    bootId = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  } catch (error) {
    failOperator(
      "AEN_SIGNER_PROCESS_IDENTITY_UNAVAILABLE",
      "the Linux boot identity is unavailable",
      error,
    );
  }
  assertOperator(
    /^[a-f0-9]{8}-[a-f0-9-]{27}$/u.test(bootId),
    "AEN_SIGNER_PROCESS_IDENTITY_UNAVAILABLE",
    "the Linux boot identity is malformed",
  );
  return processStartDigest(pid, `${bootId}\0${startTicks}`);
}

function darwinProcessStartIdentity(pid: number): string | undefined {
  if (!processExists(pid)) {
    return undefined;
  }
  let processStart: string;
  try {
    processStart = execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      env: {
        HOME: "/nonexistent",
        LANG: "C",
        LC_ALL: "C",
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        TZ: "UTC0",
      },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 5_000,
    }).trim();
  } catch (error) {
    if (!processExists(pid)) {
      return undefined;
    }
    failOperator(
      "AEN_SIGNER_PROCESS_IDENTITY_UNAVAILABLE",
      `the macOS process-start identity for pid ${pid} is unavailable`,
      error,
    );
  }
  assertOperator(
    processStart.length > 0,
    "AEN_SIGNER_PROCESS_IDENTITY_UNAVAILABLE",
    `the macOS process-start identity for pid ${pid} is empty`,
  );
  return processStartDigest(pid, processStart);
}

function productionProcessStartIdentity(pid: number): string | undefined {
  assertOperator(
    Number.isSafeInteger(pid) && pid > 0,
    "AEN_SIGNER_PROCESS_IDENTITY_UNAVAILABLE",
    "process identity requires a positive integer pid",
  );
  if (process.platform === "linux") {
    return linuxProcessStartIdentity(pid);
  }
  if (process.platform === "darwin") {
    return darwinProcessStartIdentity(pid);
  }
  failOperator(
    "AEN_SIGNER_PROCESS_IDENTITY_UNAVAILABLE",
    "the current platform has no supported process-start identity source",
  );
}

export const SIGNER_REGISTRY_FD_SUPERVISOR_REQUIRED =
  "This TypeScript registry does not itself bridge authority into the Go node's existing inherited " +
  "FD3/FD4/FD6 v2 signing and stopped-evidence protocol. cmd/aend must remain blocked until a " +
  "compatible supervisor holds registry authority for each signing callback, drives all three " +
  "channels, acknowledges exact stopped evidence, and closes authority on supervisor loss.";

export const STALE_RECOVERY_CLAIM_MANUAL_RECOVERY_REQUIRED =
  "A durable ACTIVE recovery claim is never replaced automatically. If its exact owner dies, " +
  "the authority root must remain offline and non-signing while an operator reconciles the " +
  "transition and claim; pathname unlink-and-recreate is not a kernel-exclusive ownership transfer.";

export interface SignerLeaseHandle {
  readonly registryPolicy: Readonly<SignerRegistryPolicy>;
  readonly lease: SignerLease;
}

export interface AcquireSignerLeaseInput {
  readonly registryPolicy: SignerRegistryPolicy;
  readonly fingerprint: ConsensusPublicKeyFingerprint;
  readonly owner: SignerProcessIdentity;
}

export interface ReleaseSignerLeaseInput {
  readonly handle: SignerLeaseHandle;
}

export interface TakeoverSignerLeaseInput {
  readonly registryPolicy: SignerRegistryPolicy;
  readonly fingerprint: ConsensusPublicKeyFingerprint;
  readonly expectedLeaseId: string;
  readonly expectedOperationId: string;
  readonly expectedSuccessorLeaseId: string;
  readonly replacementOwner: SignerProcessIdentity;
  readonly reason: string;
  readonly positiveFence: {
    readonly relativePath: string;
    readonly expectedArtifactSha256: string;
    readonly authorityPublicKeyPem: string;
  };
}

export interface RecoverTransitionInput {
  readonly registryPolicy: SignerRegistryPolicy;
  readonly fingerprint: ConsensusPublicKeyFingerprint;
  readonly expectedOperationId: string;
  readonly recoveringOwner: SignerProcessIdentity;
  readonly reason: string;
}

export interface EnterSignerRecoveryMaintenanceInput {
  readonly handle: SignerLeaseHandle;
  readonly maintenanceId: string;
  readonly operationId: string;
  readonly cleanStopReceiptSha256: string;
  readonly controllerCompletionReceiptSha256: string;
}

export interface CompleteSignerRecoveryMaintenanceInput {
  readonly registryPolicy: SignerRegistryPolicy;
  readonly fingerprint: ConsensusPublicKeyFingerprint;
  readonly maintenanceId: string;
  readonly operationId: string;
  readonly completionOperationId: string;
  readonly owner: SignerProcessIdentity;
  readonly cleanStopReceiptSha256: string;
  readonly controllerCompletionReceiptSha256: string;
  readonly expectedEnterJournalSequence: number;
  readonly expectedActiveRecordSha256: string;
  readonly receipts: SignerRecoveryMaintenanceReceiptSet;
}

export type SignerCrashCheckpoint =
  | "AFTER_INTENT"
  | "AFTER_FENCE_COPY"
  | "AFTER_FENCE_SOURCE_REMOVAL"
  | "AFTER_FENCE_PHASE"
  | "AFTER_LEASE_ARCHIVE_COPY"
  | "AFTER_LEASE_SOURCE_REMOVAL"
  | "AFTER_SUCCESSOR_CREATE"
  | "AFTER_AUTHORITY_PHASE"
  | "AFTER_JOURNAL_BYTES"
  | "AFTER_JOURNAL_TAIL"
  | "AFTER_JOURNAL_PHASE"
  | "AFTER_MAINTENANCE_FENCE_CREATE"
  | "AFTER_MAINTENANCE_COMPLETION_REPLACE"
  | "AFTER_TRANSITION_COMPLETION";

/** @internal Imported only by signer-lease-test-seam.ts. */
export interface SignerTrustedDependencies {
  readonly now: () => Date;
  readonly processIsAlive: (identity: SignerProcessIdentity) => boolean | Promise<boolean>;
  readonly currentProcessIdentity: () => SignerProcessIdentity;
  readonly checkpoint: (checkpoint: SignerCrashCheckpoint) => void | Promise<void>;
}

interface PreparedRegistry {
  readonly policy: Readonly<SignerRegistryPolicy>;
  readonly authorityPolicy: Readonly<RuntimeRootPolicy>;
  readonly registry: SignerRegistryIdentity;
}

interface LocalAuthorityGate {
  state: "ACTIVE" | "REVOKING" | "REVOKED";
  inFlight: number;
  readonly abortController: AbortController;
  readonly done: Promise<void>;
  resolveDone(): void;
  drainWaiters: Array<() => void>;
}

interface JournalRead {
  readonly entries: readonly SignerJournalEntry[];
  readonly bytes: Buffer;
  readonly tail: SignerJournalTail | undefined;
  readonly tailState: "EXACT" | "LAGGING_ONE" | "ABSENT";
  readonly derivedActiveLeaseId: string | null;
  readonly derivedActiveMaintenanceId: string | null;
}

const localAuthorityGates = new WeakMap<SignerLeaseHandle, LocalAuthorityGate>();
const localHandlesByLeaseId = new Map<string, WeakRef<SignerLeaseHandle>>();

const productionDependencies: SignerTrustedDependencies = Object.freeze({
  now: () => new Date(),
  processIsAlive: (identity: SignerProcessIdentity) => defaultProcessProbe(identity),
  currentProcessIdentity: () => {
    const processStartId = productionProcessStartIdentity(process.pid);
    assertOperator(
      processStartId !== undefined,
      "AEN_SIGNER_PROCESS_IDENTITY_UNAVAILABLE",
      "the current process-start identity is unavailable",
    );
    return SignerProcessIdentitySchema.parse({
      hostId: PRODUCTION_HOST_ID,
      pid: process.pid,
      processStartId,
    });
  },
  checkpoint: () => undefined,
});

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

function sha256(content: Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

function jsonBytes(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value)}\n`, "utf8");
}

function timestamp(now: Date): string {
  assertOperator(
    Number.isFinite(now.getTime()),
    "AEN_OPERATOR_SCHEMA_INVALID",
    "timestamp must be a valid date",
  );
  return now.toISOString();
}

function journalOrderedTimestamp(candidate: Date | string, journal: JournalRead): string {
  const candidateTimestamp = typeof candidate === "string" ? candidate : timestamp(candidate);
  const priorTimestamp = journal.entries.at(-1)?.occurredAt;
  if (priorTimestamp !== undefined && Date.parse(candidateTimestamp) < Date.parse(priorTimestamp)) {
    return priorTimestamp;
  }
  return candidateTimestamp;
}

function sameProcess(left: SignerProcessIdentity, right: SignerProcessIdentity): boolean {
  return (
    left.hostId === right.hostId &&
    left.pid === right.pid &&
    left.processStartId === right.processStartId
  );
}

function assertCurrentProcessOwner(
  owner: SignerProcessIdentity,
  dependencies: SignerTrustedDependencies,
): void {
  const observed = dependencies.currentProcessIdentity();
  assertOperator(
    sameProcess(owner, observed),
    "AEN_SIGNER_LEASE_IDENTITY_MISMATCH",
    "signer authority may be acquired only for the exact current process identity",
  );
}

function normalizeSignerRegistryPolicy(
  input: SignerRegistryPolicy,
): Readonly<SignerRegistryPolicy> {
  const parsed = parseOperatorSchema(
    SignerRegistryPolicySchema,
    input,
    "signer-registry policy does not satisfy its strict schema",
  );
  assertOperator(
    path.isAbsolute(parsed.authorityRoot),
    "AEN_RUNTIME_ROOT_NOT_ABSOLUTE",
    "signer authority root must be absolute",
  );
  assertOperator(
    !pathsOverlap(parsed.runtimeRoot, parsed.authorityRoot),
    "AEN_SIGNER_AUTHORITY_ROOT_OVERLAP",
    "signer authority root must be disjoint from node runtime state so state backups cannot clone authority",
  );
  const synchronizedRoots = [...parsed.synchronizedRoots];
  Object.freeze(synchronizedRoots);
  return Object.freeze({
    ...parsed,
    synchronizedRoots,
  });
}

function runtimePolicy(policy: Readonly<SignerRegistryPolicy>): Readonly<RuntimeRootPolicy> {
  return normalizeRuntimeRootPolicy({
    runtimeRoot: policy.runtimeRoot,
    repositoryRoot: policy.repositoryRoot,
    synchronizedRoots: [...policy.synchronizedRoots],
    ...(policy.expectedUid === undefined ? {} : { expectedUid: policy.expectedUid }),
  });
}

function authorityPolicy(policy: Readonly<SignerRegistryPolicy>): Readonly<RuntimeRootPolicy> {
  return normalizeRuntimeRootPolicy({
    runtimeRoot: policy.authorityRoot,
    repositoryRoot: policy.repositoryRoot,
    synchronizedRoots: [...policy.synchronizedRoots, policy.runtimeRoot],
    ...(policy.expectedUid === undefined ? {} : { expectedUid: policy.expectedUid }),
  });
}

function authorityBinding(registry: SignerRegistryIdentity) {
  return {
    registryId: registry.registryId,
    runtimeInstanceId: registry.runtimeInstanceId,
    chainId: registry.chainId,
    genesisSha256: registry.genesisSha256,
  } as const;
}

function assertRegistryBinding(
  registry: SignerRegistryIdentity,
  policy: Readonly<SignerRegistryPolicy>,
  observedAuthorityRootBinding: string,
): void {
  assertOperator(
    registry.runtimeInstanceId === policy.runtimeInstanceId &&
      registry.chainId === policy.chainId &&
      registry.genesisSha256 === policy.genesisSha256 &&
      registry.fencingAuthorityPublicKeySha256 === policy.fencingAuthorityPublicKeySha256,
    "AEN_SIGNER_FENCING_AUTHORITY_MISMATCH",
    "signer registry does not match the exact runtime, chain, genesis, and fencing policy",
  );
  assertOperator(
    registry.minimumSignerStaleMs === policy.minimumSignerStaleMs,
    "AEN_SIGNER_POLICY_MISMATCH",
    "signer staleness policy differs from the value pinned when the registry was created",
  );
  assertOperator(
    registry.authorityRootBindingSha256 === observedAuthorityRootBinding,
    "AEN_SIGNER_AUTHORITY_ROOT_BINDING_MISMATCH",
    "signer registry was moved or cloned to a different authority-root identity",
  );
}

function leaseRelative(fingerprint: ConsensusPublicKeyFingerprint): string {
  return path.join("leases", `${fingerprint}.json`);
}

function journalRelative(fingerprint: ConsensusPublicKeyFingerprint): string {
  return path.join("journals", `${fingerprint}.jsonl`);
}

function journalTailRelative(fingerprint: ConsensusPublicKeyFingerprint): string {
  return path.join("journal-tails", `${fingerprint}.json`);
}

function transitionRelative(fingerprint: ConsensusPublicKeyFingerprint): string {
  return path.join("transitions", `${fingerprint}.active.json`);
}

function recoveryClaimRelative(
  fingerprint: ConsensusPublicKeyFingerprint,
  operationId: string,
): string {
  return path.join("recovery-claims", fingerprint, `${operationId}.json`);
}

function recoveryMaintenanceRelative(fingerprint: ConsensusPublicKeyFingerprint): string {
  return path.join("recovery-maintenance", `${fingerprint}.json`);
}

function transitionPhaseRelative(record: SignerTransitionRecord): string {
  const ordinal = transitionPhaseOrder(record.operation).indexOf(record.phase);
  return path.join(
    "transition-phases",
    record.fingerprint,
    record.operationId,
    `${String(ordinal).padStart(2, "0")}-${record.phase}.json`,
  );
}

function consumedFenceRelative(
  fingerprint: ConsensusPublicKeyFingerprint,
  operationId: string,
): string {
  return path.join("consumed-fences", fingerprint, `${operationId}.json`);
}

function archivedLeaseRelative(
  lease: SignerLease,
  disposition: "released" | "stale" | "recovery-maintenance",
): string {
  return path.join("archive", "leases", lease.fingerprint, `${lease.leaseId}.${disposition}.json`);
}

function transitionPhaseOrder(
  operation: SignerTransitionRecord["operation"],
): readonly SignerTransitionPhase[] {
  return operation === "TAKEOVER"
    ? ["INTENT_RECORDED", "FENCE_CONSUMED", "AUTHORITY_CHANGED", "JOURNAL_COMMITTED"]
    : ["INTENT_RECORDED", "AUTHORITY_CHANGED", "JOURNAL_COMMITTED"];
}

function assertTransitionAuthorityShape(record: SignerTransitionRecord): void {
  const priorMaintenance = record.priorMaintenance;
  const successorMaintenance = record.successorMaintenance;
  if (record.operation === "MAINTENANCE_ENTER") {
    assertOperator(
      record.priorLease !== null &&
        record.successorLease === null &&
        record.fence === null &&
        priorMaintenance !== undefined &&
        (priorMaintenance === null || priorMaintenance.status === "COMPLETED") &&
        successorMaintenance !== undefined &&
        successorMaintenance !== null &&
        successorMaintenance.status === "ACTIVE",
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "maintenance-entry transition has an invalid lease or maintenance shape",
    );
    return;
  }
  if (record.operation === "MAINTENANCE_COMPLETE") {
    assertOperator(
      record.priorLease === null &&
        record.successorLease === null &&
        record.fence === null &&
        priorMaintenance !== undefined &&
        priorMaintenance !== null &&
        priorMaintenance.status === "ACTIVE" &&
        successorMaintenance !== undefined &&
        successorMaintenance !== null &&
        successorMaintenance.status === "COMPLETED",
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "maintenance-completion transition has an invalid lease or maintenance shape",
    );
    return;
  }
  assertOperator(
    priorMaintenance === undefined && successorMaintenance === undefined,
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    `${record.operation} transition must not carry recovery-maintenance state`,
  );
}

function transitionPayload(record: Omit<SignerTransitionRecord, "recordSha256">) {
  return {
    version: record.version,
    registryId: record.registryId,
    runtimeInstanceId: record.runtimeInstanceId,
    chainId: record.chainId,
    genesisSha256: record.genesisSha256,
    operationId: record.operationId,
    fingerprint: record.fingerprint,
    operation: record.operation,
    phase: record.phase,
    owner: record.owner,
    priorLease: record.priorLease,
    successorLease: record.successorLease,
    fence: record.fence,
    ...(record.priorMaintenance === undefined ? {} : { priorMaintenance: record.priorMaintenance }),
    ...(record.successorMaintenance === undefined
      ? {}
      : { successorMaintenance: record.successorMaintenance }),
    reason: record.reason,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function transitionDigest(record: Omit<SignerTransitionRecord, "recordSha256">): string {
  return sha256(Buffer.from(JSON.stringify(transitionPayload(record)), "utf8"));
}

function makeTransitionRecord(
  input: Omit<SignerTransitionRecord, "recordSha256">,
): SignerTransitionRecord {
  return SignerTransitionRecordSchema.parse({
    ...input,
    recordSha256: transitionDigest(input),
  });
}

function assertTransitionDigest(record: SignerTransitionRecord): void {
  assertOperator(
    record.recordSha256 === transitionDigest(record),
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    `transition ${record.operationId} has an invalid record digest`,
  );
}

function recoveryClaimPayload(record: SignerRecoveryClaim) {
  return {
    version: record.version,
    registryId: record.registryId,
    runtimeInstanceId: record.runtimeInstanceId,
    chainId: record.chainId,
    genesisSha256: record.genesisSha256,
    claimId: record.claimId,
    operationId: record.operationId,
    fingerprint: record.fingerprint,
    owner: record.owner,
    reason: record.reason,
    claimedAt: record.claimedAt,
    status: record.status,
    completedAt: record.completedAt,
  };
}

function recoveryClaimDigest(record: SignerRecoveryClaim): string {
  return sha256(Buffer.from(JSON.stringify(recoveryClaimPayload(record)), "utf8"));
}

function makeActiveRecoveryClaim(
  input: Omit<ActiveSignerRecoveryClaim, "recordSha256">,
): ActiveSignerRecoveryClaim {
  const unsigned = ActiveSignerRecoveryClaimSchema.parse({
    ...input,
    recordSha256: "0".repeat(64),
  });
  return ActiveSignerRecoveryClaimSchema.parse({
    ...unsigned,
    recordSha256: recoveryClaimDigest(unsigned),
  });
}

function makeCompletedRecoveryClaim(
  claim: ActiveSignerRecoveryClaim,
  completedAt: string,
): SignerRecoveryClaim {
  const unsigned = SignerRecoveryClaimSchema.parse({
    ...claim,
    status: "COMPLETED",
    completedAt,
    recordSha256: "0".repeat(64),
  });
  return SignerRecoveryClaimSchema.parse({
    ...unsigned,
    recordSha256: recoveryClaimDigest(unsigned),
  });
}

function assertRecoveryClaimDigest(record: SignerRecoveryClaim): void {
  assertOperator(
    record.recordSha256 === recoveryClaimDigest(record),
    "AEN_SIGNER_RECOVERY_CLAIM_INVALID",
    `recovery claim ${record.claimId} has an invalid record digest`,
  );
}

function recoveryMaintenancePayload(record: SignerRecoveryMaintenance) {
  return {
    version: record.version,
    kind: record.kind,
    registryId: record.registryId,
    runtimeInstanceId: record.runtimeInstanceId,
    chainId: record.chainId,
    genesisSha256: record.genesisSha256,
    maintenanceId: record.maintenanceId,
    operationId: record.operationId,
    fingerprint: record.fingerprint,
    priorLeaseId: record.priorLeaseId,
    owner: record.owner,
    cleanStopReceiptSha256: record.cleanStopReceiptSha256,
    controllerCompletionReceiptSha256: record.controllerCompletionReceiptSha256,
    enterJournalSequence: record.enterJournalSequence,
    enterPreviousEntrySha256: record.enterPreviousEntrySha256,
    previousMaintenanceRecordSha256: record.previousMaintenanceRecordSha256,
    authority: record.authority,
    activatedAt: record.activatedAt,
    status: record.status,
    activatedRecordSha256: record.activatedRecordSha256,
    completionOperationId: record.completionOperationId,
    completionJournalSequence: record.completionJournalSequence,
    completionPreviousEntrySha256: record.completionPreviousEntrySha256,
    receipts: record.receipts,
    completedAt: record.completedAt,
  };
}

function recoveryMaintenanceDigest(record: SignerRecoveryMaintenance): string {
  return createHash("sha256")
    .update(RECOVERY_MAINTENANCE_RECORD_DOMAIN, "utf8")
    .update(JSON.stringify(recoveryMaintenancePayload(record)), "utf8")
    .digest("hex");
}

function makeActiveRecoveryMaintenance(
  input: Omit<ActiveSignerRecoveryMaintenance, "recordSha256">,
): ActiveSignerRecoveryMaintenance {
  const unsigned = ActiveSignerRecoveryMaintenanceSchema.parse({
    ...input,
    recordSha256: "0".repeat(64),
  });
  return ActiveSignerRecoveryMaintenanceSchema.parse({
    ...unsigned,
    recordSha256: recoveryMaintenanceDigest(unsigned),
  });
}

function makeCompletedRecoveryMaintenance(input: {
  readonly active: ActiveSignerRecoveryMaintenance;
  readonly completionOperationId: string;
  readonly completionJournalSequence: number;
  readonly completionPreviousEntrySha256: string;
  readonly receipts: SignerRecoveryMaintenanceReceiptSet;
  readonly completedAt: string;
}): CompletedSignerRecoveryMaintenance {
  const unsigned = CompletedSignerRecoveryMaintenanceSchema.parse({
    ...input.active,
    status: "COMPLETED",
    activatedRecordSha256: input.active.recordSha256,
    completionOperationId: input.completionOperationId,
    completionJournalSequence: input.completionJournalSequence,
    completionPreviousEntrySha256: input.completionPreviousEntrySha256,
    receipts: input.receipts,
    completedAt: input.completedAt,
    recordSha256: "0".repeat(64),
  });
  return CompletedSignerRecoveryMaintenanceSchema.parse({
    ...unsigned,
    recordSha256: recoveryMaintenanceDigest(unsigned),
  });
}

function assertRecoveryMaintenanceDigest(record: SignerRecoveryMaintenance): void {
  assertOperator(
    record.recordSha256 === recoveryMaintenanceDigest(record),
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    `recovery maintenance ${record.maintenanceId} has an invalid record digest`,
  );
}

/**
 * @internal Pure boundary for the offline D1A evidence auditor. Durable
 * registry reads remain the responsibility of readSignerRecoveryMaintenance;
 * this helper makes a copied completed record fail closed if its closed shape,
 * self-digest, or four distinct typed receipt identities do not survive the
 * evidence boundary.
 */
export function parseCompletedSignerRecoveryMaintenanceForAudit(
  input: unknown,
): CompletedSignerRecoveryMaintenance | undefined {
  const parsed = CompletedSignerRecoveryMaintenanceSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const receipts = parsed.data.receipts;
  if (
    parsed.data.recordSha256 !== recoveryMaintenanceDigest(parsed.data) ||
    new Set(Object.values(receipts)).size !== 4
  ) {
    return undefined;
  }
  return parsed.data;
}

/** @internal Test-fixture and evidence-writer seam; not an authority grant. */
export function completedSignerRecoveryMaintenanceDigestForAudit(
  input: unknown,
): string | undefined {
  const parsed = CompletedSignerRecoveryMaintenanceSchema.safeParse(input);
  return parsed.success ? recoveryMaintenanceDigest(parsed.data) : undefined;
}

function sameTransitionIntent(
  left: SignerTransitionRecord,
  right: SignerTransitionRecord,
): boolean {
  const normalize = (record: SignerTransitionRecord) => ({
    ...transitionPayload(record),
    phase: undefined,
    updatedAt: undefined,
  });
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
}

function journalPayload(entry: Omit<SignerJournalEntry, "entrySha256">) {
  return {
    version: entry.version,
    registryId: entry.registryId,
    runtimeInstanceId: entry.runtimeInstanceId,
    chainId: entry.chainId,
    genesisSha256: entry.genesisSha256,
    sequence: entry.sequence,
    previousEntrySha256: entry.previousEntrySha256,
    eventId: entry.eventId,
    operationId: entry.operationId,
    fingerprint: entry.fingerprint,
    action: entry.action,
    leaseId: entry.leaseId,
    priorLeaseId: entry.priorLeaseId,
    actor: entry.actor,
    occurredAt: entry.occurredAt,
    reason: entry.reason,
    fenceId: entry.fenceId,
    fenceArtifactSha256: entry.fenceArtifactSha256,
    ...(entry.maintenanceId === undefined ? {} : { maintenanceId: entry.maintenanceId }),
    ...(entry.maintenanceRecordSha256 === undefined
      ? {}
      : { maintenanceRecordSha256: entry.maintenanceRecordSha256 }),
  };
}

function journalDigest(entry: Omit<SignerJournalEntry, "entrySha256">): string {
  return sha256(Buffer.from(JSON.stringify(journalPayload(entry)), "utf8"));
}

function journalTailPayload(tail: Omit<SignerJournalTail, "tailSha256">) {
  return {
    version: tail.version,
    registryId: tail.registryId,
    runtimeInstanceId: tail.runtimeInstanceId,
    chainId: tail.chainId,
    genesisSha256: tail.genesisSha256,
    fingerprint: tail.fingerprint,
    sequence: tail.sequence,
    lastEntrySha256: tail.lastEntrySha256,
    journalByteLength: tail.journalByteLength,
    updatedAt: tail.updatedAt,
  };
}

function journalTailDigest(tail: Omit<SignerJournalTail, "tailSha256">): string {
  return sha256(Buffer.from(JSON.stringify(journalTailPayload(tail)), "utf8"));
}

function makeJournalTail(input: Omit<SignerJournalTail, "tailSha256">): SignerJournalTail {
  return SignerJournalTailSchema.parse({ ...input, tailSha256: journalTailDigest(input) });
}

async function writeExclusiveJson(
  policy: RuntimeRootPolicy,
  relativePath: string,
  value: unknown,
): Promise<void> {
  await writeExclusiveSensitiveFile(policy, relativePath, jsonBytes(value));
}

async function prepareRegistry(policyInput: SignerRegistryPolicy): Promise<PreparedRegistry> {
  const policy = normalizeSignerRegistryPolicy(policyInput);
  await assertSecureRuntimeRoot(runtimePolicy(policy));
  const rootPolicy = authorityPolicy(policy);
  const authoritySession = await openSecureRootSession(rootPolicy);
  const bindingSha256 = authoritySession.bindingSha256;
  await authoritySession.handle.close();
  for (const directory of REGISTRY_DIRECTORIES) {
    await assertSecureDirectory(rootPolicy, directory, {
      ...(policy.expectedUid === undefined ? {} : { expectedUid: policy.expectedUid }),
    });
  }
  const registry = await readSensitiveJson(
    rootPolicy,
    "registry.v2.json",
    SignerRegistryIdentitySchema,
    { maxBytes: MAX_CONTROL_BYTES },
  );
  assertRegistryBinding(registry, policy, bindingSha256);
  return { policy, authorityPolicy: rootPolicy, registry };
}

async function initializeSignerRegistryInternal(
  policyInput: SignerRegistryPolicy,
  dependencies: SignerTrustedDependencies,
): Promise<SignerRegistryIdentity> {
  const policy = normalizeSignerRegistryPolicy(policyInput);
  await assertSecureRuntimeRoot(runtimePolicy(policy));
  const rootPolicy = authorityPolicy(policy);
  const authoritySession = await openSecureRootSession(rootPolicy);
  const authorityRootBindingSha256 = authoritySession.bindingSha256;
  await authoritySession.handle.close();
  for (const directory of REGISTRY_DIRECTORIES) {
    await ensureSecureSubdirectory(rootPolicy, directory, {
      ...(policy.expectedUid === undefined ? {} : { expectedUid: policy.expectedUid }),
    });
  }
  if (!(await pathExistsWithinRoot(rootPolicy, "registry.v2.json"))) {
    try {
      await writeExclusiveJson(rootPolicy, "registry.v2.json", {
        version: 2,
        registryId: randomUUID(),
        runtimeInstanceId: policy.runtimeInstanceId,
        chainId: policy.chainId,
        genesisSha256: policy.genesisSha256,
        authorityRootBindingSha256,
        fencingAuthorityPublicKeySha256: policy.fencingAuthorityPublicKeySha256,
        minimumSignerStaleMs: policy.minimumSignerStaleMs,
        backupDisposition: "SIGNER_AUTHORITY_EXCLUDED_FROM_STATE_BACKUP",
        createdAt: timestamp(dependencies.now()),
      });
    } catch (error) {
      if (!isErrno(error, "EEXIST")) {
        throw error;
      }
    }
  }
  return (await prepareRegistry(policy)).registry;
}

export async function initializeSignerRegistry(
  policy: SignerRegistryPolicy,
): Promise<SignerRegistryIdentity> {
  return initializeSignerRegistryInternal(policy, productionDependencies);
}

export async function readSignerRegistryIdentity(
  policy: SignerRegistryPolicy,
): Promise<SignerRegistryIdentity> {
  return (await prepareRegistry(policy)).registry;
}

export function consensusPublicKeyFingerprint(
  consensusPublicKey: Uint8Array,
): ConsensusPublicKeyFingerprint {
  assertOperator(
    consensusPublicKey.byteLength === 32,
    "AEN_OPERATOR_SCHEMA_INVALID",
    "consensus public key must be a 32-byte Ed25519 key",
  );
  const hash = createHash("sha256");
  for (const field of [
    Buffer.from(CONSENSUS_KEY_FINGERPRINT_DOMAIN, "utf8"),
    Buffer.from(CONSENSUS_ALGORITHM, "utf8"),
    Buffer.from(consensusPublicKey),
  ]) {
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(field.byteLength));
    hash.update(length);
    hash.update(field);
  }
  return parseOperatorSchema(
    ConsensusPublicKeyFingerprintSchema,
    hash.digest("hex"),
    "computed consensus public-key fingerprint is invalid",
  );
}

export function currentProcessIdentity(): SignerProcessIdentity {
  return productionDependencies.currentProcessIdentity();
}

function defaultProcessProbe(identity: SignerProcessIdentity): boolean {
  if (identity.hostId !== PRODUCTION_HOST_ID) {
    return true;
  }
  const observedProcessStartId = productionProcessStartIdentity(identity.pid);
  return observedProcessStartId !== undefined && observedProcessStartId === identity.processStartId;
}

function localHandleKey(lease: SignerLease): string {
  return `${lease.registryId}:${lease.leaseId}`;
}

function deepFreezeSignerLeaseHandle(handle: SignerLeaseHandle): SignerLeaseHandle {
  const registryPolicy = {
    ...handle.registryPolicy,
    synchronizedRoots: [...handle.registryPolicy.synchronizedRoots],
  };
  const lease = {
    ...handle.lease,
    owner: { ...handle.lease.owner },
  };
  Object.freeze(registryPolicy.synchronizedRoots);
  Object.freeze(registryPolicy);
  Object.freeze(lease.owner);
  Object.freeze(lease);
  return Object.freeze({ registryPolicy, lease });
}

function registerLocalAuthority(handle: SignerLeaseHandle): SignerLeaseHandle {
  const key = localHandleKey(handle.lease);
  const existing = localHandlesByLeaseId.get(key)?.deref();
  if (existing !== undefined) {
    assertOperator(
      sameProcess(existing.lease.owner, handle.lease.owner),
      "AEN_SIGNER_LEASE_IDENTITY_MISMATCH",
      "a local signer handle already exists for this lease under another process identity",
    );
    return existing;
  }
  let resolveDone: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });
  const issued = deepFreezeSignerLeaseHandle(handle);
  localAuthorityGates.set(issued, {
    state: "ACTIVE",
    inFlight: 0,
    abortController: new AbortController(),
    done,
    resolveDone,
    drainWaiters: [],
  });
  localHandlesByLeaseId.set(key, new WeakRef(issued));
  return issued;
}

function requireLocalAuthority(handle: SignerLeaseHandle): LocalAuthorityGate {
  const gate = localAuthorityGates.get(handle);
  assertOperator(
    gate !== undefined,
    "AEN_SIGNER_HANDLE_UNREGISTERED",
    "signer authority handle was not created in this process",
  );
  return gate;
}

function requireActiveLocalAuthority(handle: SignerLeaseHandle): LocalAuthorityGate {
  const gate = requireLocalAuthority(handle);
  assertOperator(
    gate.state === "ACTIVE",
    "AEN_SIGNER_AUTHORITY_REVOKED",
    "no signer-authority inspection or signature operation may begin after revocation linearizes",
  );
  return gate;
}

function beginLocalRevocation(handle: SignerLeaseHandle): LocalAuthorityGate {
  const gate = requireLocalAuthority(handle);
  assertOperator(
    gate.state === "ACTIVE",
    "AEN_SIGNER_AUTHORITY_REVOKED",
    "signer authority is already revoking or revoked",
  );
  gate.state = "REVOKING";
  gate.abortController.abort();
  gate.resolveDone();
  return gate;
}

async function awaitAuthorityDrain(gate: LocalAuthorityGate): Promise<void> {
  if (gate.inFlight === 0) {
    return;
  }
  await new Promise<void>((resolve) => {
    gate.drainWaiters.push(resolve);
  });
}

function finishLocalRevocation(handle: SignerLeaseHandle, gate: LocalAuthorityGate): void {
  gate.state = "REVOKED";
  localHandlesByLeaseId.delete(localHandleKey(handle.lease));
}

function assertLeaseBinding(lease: SignerLease, prepared: PreparedRegistry): void {
  assertOperator(
    lease.registryId === prepared.registry.registryId &&
      lease.runtimeInstanceId === prepared.registry.runtimeInstanceId &&
      lease.chainId === prepared.registry.chainId &&
      lease.genesisSha256 === prepared.registry.genesisSha256,
    "AEN_SIGNER_LEASE_IDENTITY_MISMATCH",
    "signer lease is bound to another registry, runtime, chain, or genesis",
  );
}

async function readLeaseMaybe(
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
): Promise<SignerLease | undefined> {
  const relative = leaseRelative(fingerprint);
  if (!(await pathExistsWithinRoot(prepared.authorityPolicy, relative))) {
    return undefined;
  }
  const lease = await readSensitiveJson(prepared.authorityPolicy, relative, SignerLeaseSchema, {
    maxBytes: MAX_CONTROL_BYTES,
  });
  assertLeaseBinding(lease, prepared);
  assertOperator(
    lease.fingerprint === fingerprint,
    "AEN_SIGNER_LEASE_IDENTITY_MISMATCH",
    "signer lease fingerprint does not match its authority path",
  );
  return lease;
}

async function readLease(
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
): Promise<SignerLease> {
  const lease = await readLeaseMaybe(prepared, fingerprint);
  if (lease === undefined) {
    failOperator("AEN_SIGNER_LEASE_NOT_FOUND", `no active signer lease exists for ${fingerprint}`);
  }
  return lease;
}

function assertRecoveryMaintenanceBinding(
  record: SignerRecoveryMaintenance,
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
): void {
  assertRecoveryMaintenanceDigest(record);
  assertOperator(
    record.registryId === prepared.registry.registryId &&
      record.runtimeInstanceId === prepared.registry.runtimeInstanceId &&
      record.chainId === prepared.registry.chainId &&
      record.genesisSha256 === prepared.registry.genesisSha256 &&
      record.fingerprint === fingerprint,
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    "recovery maintenance is bound to another registry, runtime, chain, genesis, or signer",
  );
}

async function readRecoveryMaintenanceMaybe(
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
): Promise<SignerRecoveryMaintenance | undefined> {
  const relative = recoveryMaintenanceRelative(fingerprint);
  if (!(await pathExistsWithinRoot(prepared.authorityPolicy, relative))) {
    return undefined;
  }
  const record = await readSensitiveJson(
    prepared.authorityPolicy,
    relative,
    SignerRecoveryMaintenanceSchema,
    { maxBytes: MAX_CONTROL_BYTES },
  );
  assertRecoveryMaintenanceBinding(record, prepared, fingerprint);
  return record;
}

async function assertNoActiveRecoveryMaintenance(
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
): Promise<SignerRecoveryMaintenance | undefined> {
  const maintenance = await readRecoveryMaintenanceMaybe(prepared, fingerprint);
  assertOperator(
    maintenance?.status !== "ACTIVE",
    "AEN_SIGNER_TRANSITION_BUSY",
    `signer ${fingerprint} is fenced by ACTIVE recovery maintenance`,
  );
  return maintenance;
}

function assertJournalEntryBinding(
  entry: SignerJournalEntry,
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
): void {
  assertOperator(
    entry.registryId === prepared.registry.registryId &&
      entry.runtimeInstanceId === prepared.registry.runtimeInstanceId &&
      entry.chainId === prepared.registry.chainId &&
      entry.genesisSha256 === prepared.registry.genesisSha256 &&
      entry.fingerprint === fingerprint,
    "AEN_SIGNER_JOURNAL_INVALID",
    `journal entry ${entry.eventId} is bound to another authority domain`,
  );
}

function parseJournalEntries(
  content: Buffer,
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
): {
  readonly entries: readonly SignerJournalEntry[];
  readonly derivedActiveLeaseId: string | null;
  readonly derivedActiveMaintenanceId: string | null;
} {
  const text = content.toString("utf8");
  assertOperator(
    text.length > 0 && text.endsWith("\n"),
    "AEN_SIGNER_JOURNAL_INVALID",
    "signer journal must be nonempty and end on a complete record boundary",
  );
  const entries: SignerJournalEntry[] = [];
  const operationIds = new Set<string>();
  const eventIds = new Set<string>();
  let priorDigest: string | null = null;
  let activeLeaseId: string | null = null;
  let activeMaintenanceId: string | null = null;
  let priorTime = -Infinity;
  for (const [index, line] of text.split("\n").filter(Boolean).entries()) {
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch (error) {
      failOperator("AEN_SIGNER_JOURNAL_INVALID", "journal line is not valid JSON", error);
    }
    const parsed = SignerJournalEntrySchema.safeParse(json);
    if (!parsed.success) {
      failOperator(
        "AEN_SIGNER_JOURNAL_INVALID",
        "journal entry does not satisfy its strict schema",
        parsed.error,
      );
    }
    const entry = parsed.data;
    assertJournalEntryBinding(entry, prepared, fingerprint);
    assertOperator(
      entry.entrySha256 === journalDigest({ ...entry, entrySha256: undefined } as never),
      "AEN_SIGNER_JOURNAL_INVALID",
      `journal entry ${entry.eventId} has an invalid digest`,
    );
    assertOperator(
      entry.sequence === index + 1 && entry.previousEntrySha256 === priorDigest,
      "AEN_SIGNER_JOURNAL_INVALID",
      `journal entry ${entry.eventId} breaks sequence or hash-chain order`,
    );
    assertOperator(
      !operationIds.has(entry.operationId) && !eventIds.has(entry.eventId),
      "AEN_SIGNER_JOURNAL_INVALID",
      `journal entry ${entry.eventId} duplicates an operation or event identity`,
    );
    const occurredAt = Date.parse(entry.occurredAt);
    assertOperator(
      occurredAt >= priorTime,
      "AEN_SIGNER_JOURNAL_INVALID",
      `journal entry ${entry.eventId} moves backward in time`,
    );
    const maintenanceAction =
      entry.action === "RECOVERY_MAINTENANCE_ENTERED" ||
      entry.action === "RECOVERY_MAINTENANCE_COMPLETED";
    assertOperator(
      maintenanceAction
        ? entry.maintenanceId !== undefined &&
            entry.maintenanceId !== null &&
            entry.maintenanceRecordSha256 !== undefined &&
            entry.maintenanceRecordSha256 !== null
        : entry.maintenanceId === undefined && entry.maintenanceRecordSha256 === undefined,
      "AEN_SIGNER_JOURNAL_INVALID",
      `journal entry ${entry.eventId} has invalid maintenance bindings`,
    );
    if (entry.action === "ACQUIRED") {
      assertOperator(
        activeLeaseId === null && activeMaintenanceId === null && entry.priorLeaseId === null,
        "AEN_SIGNER_JOURNAL_INVALID",
        "ACQUIRED must follow a no-lease, no-maintenance state",
      );
      activeLeaseId = entry.leaseId;
    } else if (entry.action === "STALE_TAKEOVER") {
      assertOperator(
        activeLeaseId !== null &&
          activeMaintenanceId === null &&
          entry.priorLeaseId === activeLeaseId,
        "AEN_SIGNER_JOURNAL_INVALID",
        "STALE_TAKEOVER must replace the exact currently journaled lease",
      );
      activeLeaseId = entry.leaseId;
    } else if (entry.action === "RELEASED") {
      assertOperator(
        activeLeaseId === entry.leaseId &&
          activeMaintenanceId === null &&
          entry.priorLeaseId === null,
        "AEN_SIGNER_JOURNAL_INVALID",
        "RELEASED must close the exact currently journaled lease",
      );
      activeLeaseId = null;
    } else if (entry.action === "RECOVERY_MAINTENANCE_ENTERED") {
      assertOperator(
        activeLeaseId === entry.leaseId &&
          activeMaintenanceId === null &&
          entry.priorLeaseId === null,
        "AEN_SIGNER_JOURNAL_INVALID",
        "RECOVERY_MAINTENANCE_ENTERED must atomically close the exact active lease",
      );
      activeLeaseId = null;
      activeMaintenanceId = entry.maintenanceId!;
    } else {
      assertOperator(
        activeLeaseId === null &&
          activeMaintenanceId === entry.maintenanceId &&
          entry.priorLeaseId === null,
        "AEN_SIGNER_JOURNAL_INVALID",
        "RECOVERY_MAINTENANCE_COMPLETED must close the exact active maintenance fence",
      );
      activeMaintenanceId = null;
    }
    entries.push(entry);
    operationIds.add(entry.operationId);
    eventIds.add(entry.eventId);
    priorDigest = entry.entrySha256;
    priorTime = occurredAt;
  }
  return {
    entries,
    derivedActiveLeaseId: activeLeaseId,
    derivedActiveMaintenanceId: activeMaintenanceId,
  };
}

async function readJournal(
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
): Promise<JournalRead> {
  const journalPath = journalRelative(fingerprint);
  const tailPath = journalTailRelative(fingerprint);
  const journalExists = await pathExistsWithinRoot(prepared.authorityPolicy, journalPath);
  const tailExists = await pathExistsWithinRoot(prepared.authorityPolicy, tailPath);
  if (!journalExists) {
    assertOperator(
      !tailExists,
      "AEN_SIGNER_JOURNAL_TAIL_INVALID",
      "journal tail exists without a journal",
    );
    return {
      entries: [],
      bytes: Buffer.alloc(0),
      tail: undefined,
      tailState: "ABSENT",
      derivedActiveLeaseId: null,
      derivedActiveMaintenanceId: null,
    };
  }
  const bytes = await readSensitiveFile(prepared.authorityPolicy, journalPath, {
    maxBytes: MAX_JOURNAL_BYTES,
  });
  const parsed = parseJournalEntries(bytes, prepared, fingerprint);
  if (!tailExists) {
    assertOperator(
      parsed.entries.length === 1,
      "AEN_SIGNER_JOURNAL_TAIL_INVALID",
      "journal tail is absent by more than one append",
    );
    return { ...parsed, bytes, tail: undefined, tailState: "LAGGING_ONE" };
  }
  const tail = await readSensitiveJson(
    prepared.authorityPolicy,
    tailPath,
    SignerJournalTailSchema,
    { maxBytes: MAX_CONTROL_BYTES },
  );
  assertOperator(
    tail.tailSha256 === journalTailDigest(tail) &&
      tail.registryId === prepared.registry.registryId &&
      tail.runtimeInstanceId === prepared.registry.runtimeInstanceId &&
      tail.chainId === prepared.registry.chainId &&
      tail.genesisSha256 === prepared.registry.genesisSha256 &&
      tail.fingerprint === fingerprint,
    "AEN_SIGNER_JOURNAL_TAIL_INVALID",
    "journal tail digest or authority binding is invalid",
  );
  const last = parsed.entries.at(-1)!;
  if (
    tail.sequence === parsed.entries.length &&
    tail.lastEntrySha256 === last.entrySha256 &&
    tail.journalByteLength === bytes.byteLength
  ) {
    return { ...parsed, bytes, tail, tailState: "EXACT" };
  }
  const lastLineBytes = jsonBytes(last).byteLength;
  const prior = parsed.entries.at(-2);
  assertOperator(
    tail.sequence === parsed.entries.length - 1 &&
      tail.lastEntrySha256 === (prior?.entrySha256 ?? null) &&
      tail.journalByteLength === bytes.byteLength - lastLineBytes,
    "AEN_SIGNER_JOURNAL_TAIL_INVALID",
    "journal tail does not anchor the exact journal or one recoverable final append",
  );
  return { ...parsed, bytes, tail, tailState: "LAGGING_ONE" };
}

function journalEntryForTransition(
  prepared: PreparedRegistry,
  transition: SignerTransitionRecord,
  journal: JournalRead,
): SignerJournalEntry {
  const successor = transition.successorLease;
  const prior = transition.priorLease;
  let action: SignerJournalAction;
  let leaseId: string;
  let priorLeaseId: string | null;
  let actor: SignerProcessIdentity;
  let occurredAt: string;
  let maintenanceId: string | undefined;
  let maintenanceRecordSha256: string | undefined;
  if (transition.operation === "ACQUIRE") {
    assertOperator(
      successor !== null,
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "acquire lacks successor",
    );
    action = "ACQUIRED";
    leaseId = successor.leaseId;
    priorLeaseId = null;
    actor = successor.owner;
    occurredAt = successor.acquiredAt;
  } else if (transition.operation === "TAKEOVER") {
    assertOperator(
      successor !== null && prior !== null && transition.fence !== null,
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "takeover lacks prior, successor, or fence",
    );
    action = "STALE_TAKEOVER";
    leaseId = successor.leaseId;
    priorLeaseId = prior.leaseId;
    actor = successor.owner;
    occurredAt = successor.acquiredAt;
  } else if (transition.operation === "RELEASE") {
    assertOperator(
      prior !== null,
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "release lacks prior lease",
    );
    action = "RELEASED";
    leaseId = prior.leaseId;
    priorLeaseId = null;
    actor = transition.owner;
    occurredAt = transition.createdAt;
  } else if (transition.operation === "MAINTENANCE_ENTER") {
    const maintenance = transition.successorMaintenance;
    assertOperator(
      prior !== null &&
        successor === null &&
        maintenance !== undefined &&
        maintenance !== null &&
        maintenance.status === "ACTIVE",
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "maintenance entry lacks its prior lease or ACTIVE successor fence",
    );
    assertOperator(
      maintenance.operationId === transition.operationId &&
        maintenance.priorLeaseId === prior.leaseId &&
        sameProcess(maintenance.owner, transition.owner) &&
        maintenance.enterJournalSequence === journal.entries.length + 1 &&
        maintenance.enterPreviousEntrySha256 === (journal.entries.at(-1)?.entrySha256 ?? null) &&
        maintenance.previousMaintenanceRecordSha256 ===
          (transition.priorMaintenance?.recordSha256 ?? null),
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "maintenance entry is not bound to its exact lease, owner, sequence, or prior digest",
    );
    action = "RECOVERY_MAINTENANCE_ENTERED";
    leaseId = prior.leaseId;
    priorLeaseId = null;
    actor = transition.owner;
    occurredAt = maintenance.activatedAt;
    maintenanceId = maintenance.maintenanceId;
    maintenanceRecordSha256 = maintenance.recordSha256;
  } else {
    const priorMaintenance = transition.priorMaintenance;
    const completedMaintenance = transition.successorMaintenance;
    assertOperator(
      prior === null &&
        successor === null &&
        priorMaintenance !== undefined &&
        priorMaintenance !== null &&
        priorMaintenance.status === "ACTIVE" &&
        completedMaintenance !== undefined &&
        completedMaintenance !== null &&
        completedMaintenance.status === "COMPLETED",
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "maintenance completion lacks its ACTIVE prior or COMPLETED successor fence",
    );
    assertOperator(
      completedMaintenance.maintenanceId === priorMaintenance.maintenanceId &&
        completedMaintenance.operationId === priorMaintenance.operationId &&
        completedMaintenance.priorLeaseId === priorMaintenance.priorLeaseId &&
        completedMaintenance.activatedRecordSha256 === priorMaintenance.recordSha256 &&
        completedMaintenance.completionOperationId === transition.operationId &&
        completedMaintenance.completionJournalSequence === journal.entries.length + 1 &&
        completedMaintenance.completionPreviousEntrySha256 ===
          journal.entries.at(-1)?.entrySha256 &&
        sameProcess(completedMaintenance.owner, transition.owner),
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "maintenance completion is not bound to its exact ACTIVE record, owner, sequence, or digest",
    );
    action = "RECOVERY_MAINTENANCE_COMPLETED";
    leaseId = priorMaintenance.priorLeaseId;
    priorLeaseId = null;
    actor = transition.owner;
    occurredAt = completedMaintenance.completedAt;
    maintenanceId = completedMaintenance.maintenanceId;
    maintenanceRecordSha256 = completedMaintenance.recordSha256;
  }
  occurredAt = journalOrderedTimestamp(occurredAt, journal);
  const payload = {
    version: 2 as const,
    ...authorityBinding(prepared.registry),
    sequence: journal.entries.length + 1,
    previousEntrySha256: journal.entries.at(-1)?.entrySha256 ?? null,
    eventId: transition.operationId,
    operationId: transition.operationId,
    fingerprint: transition.fingerprint,
    action,
    leaseId,
    priorLeaseId,
    actor,
    occurredAt,
    reason: transition.reason,
    fenceId: transition.fence?.fenceId ?? null,
    fenceArtifactSha256: transition.fence?.artifactSha256 ?? null,
    ...(maintenanceId === undefined ? {} : { maintenanceId }),
    ...(maintenanceRecordSha256 === undefined ? {} : { maintenanceRecordSha256 }),
  };
  return SignerJournalEntrySchema.parse({ ...payload, entrySha256: journalDigest(payload) });
}

function sameJournalEntry(left: SignerJournalEntry, right: SignerJournalEntry): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function writeJournalTail(
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
  journalBytes: Buffer,
  entry: SignerJournalEntry,
  existingTail: SignerJournalTail | undefined,
  now: Date,
): Promise<void> {
  const tail = makeJournalTail({
    version: 2,
    ...authorityBinding(prepared.registry),
    fingerprint,
    sequence: entry.sequence,
    lastEntrySha256: entry.entrySha256,
    journalByteLength: journalBytes.byteLength,
    updatedAt: timestamp(now),
  });
  const relative = journalTailRelative(fingerprint);
  if (existingTail === undefined) {
    await writeExclusiveJson(prepared.authorityPolicy, relative, tail);
  } else {
    await writeAtomicSensitiveFileExact(
      prepared.authorityPolicy,
      relative,
      jsonBytes(tail),
      sha256(jsonBytes(existingTail)),
    );
  }
}

async function ensureJournalEntry(
  prepared: PreparedRegistry,
  transition: SignerTransitionRecord,
  dependencies: SignerTrustedDependencies,
): Promise<void> {
  let journal = await readJournal(prepared, transition.fingerprint);
  const existing = journal.entries.find((entry) => entry.operationId === transition.operationId);
  if (existing !== undefined) {
    assertOperator(
      existing === journal.entries.at(-1),
      "AEN_SIGNER_JOURNAL_INVALID",
      "a completed transition cannot be followed while its active WAL remains",
    );
    const baseJournal: JournalRead = {
      ...journal,
      entries: journal.entries.slice(0, -1),
      bytes: journal.bytes.subarray(0, journal.bytes.byteLength - jsonBytes(existing).byteLength),
      derivedActiveLeaseId:
        existing.action === "STALE_TAKEOVER"
          ? existing.priorLeaseId
          : existing.action === "ACQUIRED"
            ? null
            : existing.action === "RELEASED" || existing.action === "RECOVERY_MAINTENANCE_ENTERED"
              ? existing.leaseId
              : null,
      derivedActiveMaintenanceId:
        existing.action === "RECOVERY_MAINTENANCE_ENTERED"
          ? null
          : existing.action === "RECOVERY_MAINTENANCE_COMPLETED"
            ? existing.maintenanceId!
            : journal.derivedActiveMaintenanceId,
    };
    const expected = journalEntryForTransition(prepared, transition, baseJournal);
    assertOperator(
      sameJournalEntry(existing, expected),
      "AEN_SIGNER_JOURNAL_INVALID",
      "existing journal operation does not match the durable transition intent",
    );
    if (journal.tailState === "LAGGING_ONE") {
      await writeJournalTail(
        prepared,
        transition.fingerprint,
        journal.bytes,
        existing,
        journal.tail,
        dependencies.now(),
      );
      await dependencies.checkpoint("AFTER_JOURNAL_TAIL");
    } else {
      assertOperator(
        journal.tailState === "EXACT",
        "AEN_SIGNER_JOURNAL_TAIL_INVALID",
        "completed journal entry has no exact tail anchor",
      );
    }
    return;
  }
  assertOperator(
    journal.tailState === "EXACT" || journal.tailState === "ABSENT",
    "AEN_SIGNER_JOURNAL_TAIL_INVALID",
    "an unrelated unanchored journal append blocks the transition",
  );
  const expected = journalEntryForTransition(prepared, transition, journal);
  const appended = Buffer.concat([journal.bytes, jsonBytes(expected)]);
  assertOperator(
    appended.byteLength <= MAX_JOURNAL_BYTES,
    "AEN_SIGNER_JOURNAL_INVALID",
    "signer journal exceeds its bounded size",
  );
  if (journal.bytes.byteLength === 0) {
    await writeExclusiveSensitiveFile(
      prepared.authorityPolicy,
      journalRelative(transition.fingerprint),
      appended,
    );
  } else {
    await writeAtomicSensitiveFileExact(
      prepared.authorityPolicy,
      journalRelative(transition.fingerprint),
      appended,
      sha256(journal.bytes),
    );
  }
  await dependencies.checkpoint("AFTER_JOURNAL_BYTES");
  await writeJournalTail(
    prepared,
    transition.fingerprint,
    appended,
    expected,
    journal.tail,
    dependencies.now(),
  );
  await dependencies.checkpoint("AFTER_JOURNAL_TAIL");
  journal = await readJournal(prepared, transition.fingerprint);
  assertOperator(
    journal.tailState === "EXACT" && sameJournalEntry(journal.entries.at(-1)!, expected),
    "AEN_SIGNER_JOURNAL_INVALID",
    "journal append did not converge to the exact chained entry and tail",
  );
}

async function assertJournalLeaseConsistency(
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
): Promise<{ readonly journal: JournalRead; readonly lease: SignerLease | undefined }> {
  const journal = await readJournal(prepared, fingerprint);
  assertOperator(
    journal.tailState === "EXACT" || journal.tailState === "ABSENT",
    "AEN_SIGNER_JOURNAL_TAIL_INVALID",
    "new transitions require an exactly anchored journal",
  );
  const lease = await readLeaseMaybe(prepared, fingerprint);
  const maintenance = await readRecoveryMaintenanceMaybe(prepared, fingerprint);
  assertOperator(
    journal.derivedActiveLeaseId === (lease?.leaseId ?? null),
    "AEN_SIGNER_JOURNAL_INVALID",
    "active signer lease does not match the chained journal state",
  );
  assertOperator(
    journal.derivedActiveMaintenanceId ===
      (maintenance?.status === "ACTIVE" ? maintenance.maintenanceId : null),
    "AEN_SIGNER_JOURNAL_INVALID",
    "active recovery maintenance does not match the chained journal state",
  );
  return { journal, lease };
}

function canonicalPositiveFencePayload(
  input: SignerPositiveFencePayload,
): SignerPositiveFencePayload {
  const parsed = parseOperatorSchema(
    SignerPositiveFencePayloadSchema,
    input,
    "positive-fence payload does not satisfy its strict schema",
  );
  return {
    version: parsed.version,
    purpose: parsed.purpose,
    registryId: parsed.registryId,
    runtimeInstanceId: parsed.runtimeInstanceId,
    chainId: parsed.chainId,
    genesisSha256: parsed.genesisSha256,
    fenceId: parsed.fenceId,
    operationId: parsed.operationId,
    fingerprint: parsed.fingerprint,
    priorLeaseId: parsed.priorLeaseId,
    successorLeaseId: parsed.successorLeaseId,
    replacementOwner: parsed.replacementOwner,
    authorityPublicKeySha256: parsed.authorityPublicKeySha256,
    issuedAt: parsed.issuedAt,
    expiresAt: parsed.expiresAt,
    nonce: parsed.nonce,
  };
}

export function positiveFenceSigningBytes(input: SignerPositiveFencePayload): Buffer {
  return Buffer.from(JSON.stringify(canonicalPositiveFencePayload(input)), "utf8");
}

function positiveFencePayloadFromArtifact(
  artifact: SignerPositiveFenceArtifact,
): SignerPositiveFencePayload {
  return canonicalPositiveFencePayload({
    version: artifact.version,
    purpose: artifact.purpose,
    registryId: artifact.registryId,
    runtimeInstanceId: artifact.runtimeInstanceId,
    chainId: artifact.chainId,
    genesisSha256: artifact.genesisSha256,
    fenceId: artifact.fenceId,
    operationId: artifact.operationId,
    fingerprint: artifact.fingerprint,
    priorLeaseId: artifact.priorLeaseId,
    successorLeaseId: artifact.successorLeaseId,
    replacementOwner: artifact.replacementOwner,
    authorityPublicKeySha256: artifact.authorityPublicKeySha256,
    issuedAt: artifact.issuedAt,
    expiresAt: artifact.expiresAt,
    nonce: artifact.nonce,
  });
}

async function validatePositiveFence(
  input: TakeoverSignerLeaseInput,
  prepared: PreparedRegistry,
  stale: SignerLease,
  replacementOwner: SignerProcessIdentity,
  dependencies: SignerTrustedDependencies,
): Promise<{
  readonly artifact: SignerPositiveFenceArtifact;
  readonly raw: Buffer;
  readonly sourceRelativePath: string;
  readonly consumedRelativePath: string;
}> {
  const expectedOperationId = parseOperatorSchema(
    IdentifierSchema,
    input.expectedOperationId,
    "takeover operation id is invalid",
  );
  const expectedSuccessorLeaseId = parseOperatorSchema(
    IdentifierSchema,
    input.expectedSuccessorLeaseId,
    "takeover successor lease id is invalid",
  );
  assertOperator(
    typeof input.positiveFence === "object" && input.positiveFence !== null,
    "AEN_SIGNER_POSITIVE_FENCE_REQUIRED",
    "takeover requires a signed positive-fencing artifact",
  );
  const sourceRelativePath = input.positiveFence.relativePath;
  assertOperator(
    typeof sourceRelativePath === "string" && sourceRelativePath.startsWith(`fences${path.sep}`),
    "AEN_SIGNER_POSITIVE_FENCE_INVALID",
    "positive-fencing artifact must be contained in the separate signer authority root",
  );
  const consumedRelative = consumedFenceRelative(stale.fingerprint, expectedOperationId);
  const sourceExists = await pathExistsWithinRoot(prepared.authorityPolicy, sourceRelativePath);
  const consumedExists = await pathExistsWithinRoot(prepared.authorityPolicy, consumedRelative);
  assertOperator(
    sourceExists || consumedExists,
    "AEN_SIGNER_POSITIVE_FENCE_REQUIRED",
    "positive-fencing artifact is absent from both pending and consumed authority paths",
  );
  const selectedRelative = sourceExists ? sourceRelativePath : consumedRelative;
  const raw = await readSensitiveFile(prepared.authorityPolicy, selectedRelative, {
    maxBytes: MAX_CONTROL_BYTES,
  });
  assertOperator(
    ConsensusPublicKeyFingerprintSchema.safeParse(input.positiveFence.expectedArtifactSha256)
      .success && sha256(raw) === input.positiveFence.expectedArtifactSha256,
    "AEN_SIGNER_POSITIVE_FENCE_INVALID",
    "positive-fencing artifact does not match its explicit digest",
  );
  let json: unknown;
  try {
    json = JSON.parse(raw.toString("utf8"));
  } catch (error) {
    failOperator("AEN_SIGNER_POSITIVE_FENCE_INVALID", "positive fence is not JSON", error);
  }
  const parsed = SignerPositiveFenceArtifactSchema.safeParse(json);
  if (!parsed.success) {
    failOperator(
      "AEN_SIGNER_POSITIVE_FENCE_INVALID",
      "positive fence does not satisfy its strict schema",
      parsed.error,
    );
  }
  const artifact = parsed.data;
  assertOperator(
    artifact.registryId === prepared.registry.registryId &&
      artifact.runtimeInstanceId === prepared.registry.runtimeInstanceId &&
      artifact.chainId === prepared.registry.chainId &&
      artifact.genesisSha256 === prepared.registry.genesisSha256 &&
      artifact.fingerprint === stale.fingerprint &&
      artifact.priorLeaseId === stale.leaseId &&
      artifact.operationId === expectedOperationId &&
      artifact.successorLeaseId === expectedSuccessorLeaseId,
    "AEN_SIGNER_POSITIVE_FENCE_INVALID",
    "positive fence is not bound to the exact authority, chain, prior lease, operation, and successor",
  );
  assertOperator(
    sameProcess(artifact.replacementOwner, replacementOwner),
    "AEN_SIGNER_POSITIVE_FENCE_INVALID",
    "positive fence is not bound to the exact replacement process",
  );
  const now = dependencies.now().getTime();
  const issuedAt = Date.parse(artifact.issuedAt);
  const expiresAt = Date.parse(artifact.expiresAt);
  assertOperator(
    issuedAt <= now && now <= expiresAt && issuedAt < expiresAt,
    "AEN_SIGNER_POSITIVE_FENCE_EXPIRED",
    "positive fence is outside its validity window",
  );
  let authorityPublicKey;
  try {
    authorityPublicKey = createPublicKey(input.positiveFence.authorityPublicKeyPem);
  } catch (error) {
    failOperator(
      "AEN_SIGNER_POSITIVE_FENCE_INVALID",
      "positive-fence public key is invalid",
      error,
    );
  }
  assertOperator(
    authorityPublicKey.asymmetricKeyType === "ed25519",
    "AEN_SIGNER_POSITIVE_FENCE_INVALID",
    "positive-fencing authority key must be Ed25519",
  );
  const authorityFingerprint = sha256(authorityPublicKey.export({ format: "der", type: "spki" }));
  assertOperator(
    authorityFingerprint === artifact.authorityPublicKeySha256 &&
      authorityFingerprint === prepared.registry.fencingAuthorityPublicKeySha256,
    "AEN_SIGNER_FENCING_AUTHORITY_MISMATCH",
    "positive fence does not use the registry-pinned authority key",
  );
  assertOperator(
    verify(
      null,
      positiveFenceSigningBytes(positiveFencePayloadFromArtifact(artifact)),
      authorityPublicKey,
      Buffer.from(artifact.signatureBase64, "base64"),
    ),
    "AEN_SIGNER_POSITIVE_FENCE_INVALID",
    "positive-fencing signature verification failed",
  );
  const expectedSource = path.join("fences", stale.fingerprint, `${artifact.fenceId}.json`);
  assertOperator(
    sourceRelativePath === expectedSource,
    "AEN_SIGNER_POSITIVE_FENCE_INVALID",
    "positive-fencing source path is not bound to its signer and fence identity",
  );
  if (sourceExists && consumedExists) {
    const consumed = await readSensitiveFile(prepared.authorityPolicy, consumedRelative, {
      maxBytes: MAX_CONTROL_BYTES,
    });
    assertOperator(
      consumed.equals(raw),
      "AEN_SIGNER_FENCE_ALREADY_CONSUMED",
      "pending and consumed fence bytes disagree",
    );
  }
  return {
    artifact,
    raw,
    sourceRelativePath,
    consumedRelativePath: consumedRelative,
  };
}

async function readActiveTransition(
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
): Promise<SignerTransitionRecord> {
  const intent = await readSensitiveJson(
    prepared.authorityPolicy,
    transitionRelative(fingerprint),
    SignerTransitionRecordSchema,
    { maxBytes: MAX_CONTROL_BYTES },
  );
  assertTransitionDigest(intent);
  assertTransitionAuthorityShape(intent);
  assertOperator(
    intent.phase === "INTENT_RECORDED" &&
      intent.fingerprint === fingerprint &&
      intent.registryId === prepared.registry.registryId &&
      intent.runtimeInstanceId === prepared.registry.runtimeInstanceId &&
      intent.chainId === prepared.registry.chainId &&
      intent.genesisSha256 === prepared.registry.genesisSha256,
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    "active transition intent has an invalid phase, path, or authority binding",
  );
  let current = intent;
  let gapObserved = false;
  for (const phase of transitionPhaseOrder(intent.operation).slice(1)) {
    const candidate = makeTransitionRecord({
      ...transitionPayload(intent),
      phase,
      updatedAt: intent.updatedAt,
    });
    const relative = transitionPhaseRelative(candidate);
    const exists = await pathExistsWithinRoot(prepared.authorityPolicy, relative);
    if (!exists) {
      gapObserved = true;
      continue;
    }
    assertOperator(
      !gapObserved,
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "transition phase markers contain a gap or out-of-order phase",
    );
    const observed = await readSensitiveJson(
      prepared.authorityPolicy,
      relative,
      SignerTransitionRecordSchema,
      { maxBytes: MAX_CONTROL_BYTES },
    );
    assertTransitionDigest(observed);
    assertOperator(
      observed.phase === phase && sameTransitionIntent(intent, observed),
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "transition phase marker does not match its immutable intent",
    );
    current = observed;
  }
  return current;
}

function assertRecoveryClaimBinding(
  claim: SignerRecoveryClaim,
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
  operationId: string,
): void {
  assertRecoveryClaimDigest(claim);
  assertOperator(
    claim.registryId === prepared.registry.registryId &&
      claim.runtimeInstanceId === prepared.registry.runtimeInstanceId &&
      claim.chainId === prepared.registry.chainId &&
      claim.genesisSha256 === prepared.registry.genesisSha256 &&
      claim.fingerprint === fingerprint &&
      claim.operationId === operationId,
    "AEN_SIGNER_RECOVERY_CLAIM_INVALID",
    "recovery claim is not bound to the exact registry, chain, signer, and operation",
  );
}

async function readRecoveryClaimMaybe(
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
  operationId: string,
): Promise<SignerRecoveryClaim | undefined> {
  const relative = recoveryClaimRelative(fingerprint, operationId);
  if (!(await pathExistsWithinRoot(prepared.authorityPolicy, relative))) {
    return undefined;
  }
  const claim = await readSensitiveJson(
    prepared.authorityPolicy,
    relative,
    SignerRecoveryClaimSchema,
    { maxBytes: MAX_CONTROL_BYTES },
  );
  assertRecoveryClaimBinding(claim, prepared, fingerprint, operationId);
  return claim;
}

interface RecoveryClaimAcquisition {
  readonly claim: SignerRecoveryClaim;
  readonly acquired: boolean;
}

async function acquireRecoveryClaim(
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
  operationId: string,
  owner: SignerProcessIdentity,
  reason: string,
  dependencies: SignerTrustedDependencies,
): Promise<RecoveryClaimAcquisition> {
  const relative = recoveryClaimRelative(fingerprint, operationId);
  await ensureSecureSubdirectory(prepared.authorityPolicy, path.dirname(relative));
  const claimedAt = timestamp(dependencies.now());
  const candidate = makeActiveRecoveryClaim({
    version: 2,
    ...authorityBinding(prepared.registry),
    claimId: randomUUID(),
    operationId,
    fingerprint,
    owner,
    reason,
    claimedAt,
    status: "ACTIVE",
    completedAt: null,
  });
  try {
    await writeExclusiveJson(prepared.authorityPolicy, relative, candidate);
    return { claim: candidate, acquired: true };
  } catch (error) {
    if (!isErrno(error, "EEXIST")) {
      throw error;
    }
  }

  const existing = await readRecoveryClaimMaybe(prepared, fingerprint, operationId);
  assertOperator(
    existing !== undefined,
    "AEN_SIGNER_RECOVERY_CLAIM_BUSY",
    "recovery claim changed while another process was acquiring it",
  );
  if (existing.status === "COMPLETED") {
    return { claim: existing, acquired: false };
  }
  failOperator(
    "AEN_SIGNER_RECOVERY_CLAIM_BUSY",
    "an ACTIVE recovery claim already exists; automatic stale-claim replacement is forbidden " +
      "because unlink-and-recreate cannot transfer ownership exclusively; keep the authority " +
      "offline and non-signing for manual reconciliation",
  );
}

async function abandonRecoveryClaim(
  prepared: PreparedRegistry,
  claim: ActiveSignerRecoveryClaim,
): Promise<void> {
  const relative = recoveryClaimRelative(claim.fingerprint, claim.operationId);
  const observed = await readRecoveryClaimMaybe(prepared, claim.fingerprint, claim.operationId);
  if (observed === undefined || observed.status === "COMPLETED") {
    return;
  }
  assertOperator(
    observed.claimId === claim.claimId,
    "AEN_SIGNER_RECOVERY_CLAIM_INVALID",
    "recovery claim ownership changed before failure cleanup",
  );
  await unlinkSensitiveFileExact(prepared.authorityPolicy, relative, sha256(jsonBytes(observed)));
}

async function completeRecoveryClaim(
  prepared: PreparedRegistry,
  claim: ActiveSignerRecoveryClaim,
  dependencies: SignerTrustedDependencies,
): Promise<void> {
  const relative = recoveryClaimRelative(claim.fingerprint, claim.operationId);
  const observed = await readRecoveryClaimMaybe(prepared, claim.fingerprint, claim.operationId);
  if (observed?.status === "COMPLETED" && observed.claimId === claim.claimId) {
    return;
  }
  assertOperator(
    observed !== undefined && observed.status === "ACTIVE" && observed.claimId === claim.claimId,
    "AEN_SIGNER_RECOVERY_CLAIM_INVALID",
    "recovery claim ownership changed before durable completion",
  );
  const completed = makeCompletedRecoveryClaim(claim, timestamp(dependencies.now()));
  await writeAtomicSensitiveFileExact(
    prepared.authorityPolicy,
    relative,
    jsonBytes(completed),
    sha256(jsonBytes(observed)),
  );
}

async function assertRecoveryOperationDurablyCompleted(
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
  operationId: string,
): Promise<void> {
  const state = await assertJournalLeaseConsistency(prepared, fingerprint);
  assertOperator(
    state.journal.entries.some((entry) => entry.operationId === operationId),
    "AEN_SIGNER_RECOVERY_CLAIM_INVALID",
    "completed recovery claim has no matching durable journal operation",
  );
}

async function writeTransitionPhase(
  prepared: PreparedRegistry,
  current: SignerTransitionRecord,
  nextPhase: SignerTransitionPhase,
  dependencies: SignerTrustedDependencies,
): Promise<SignerTransitionRecord> {
  const order = transitionPhaseOrder(current.operation);
  assertOperator(
    order.indexOf(nextPhase) === order.indexOf(current.phase) + 1,
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    `invalid transition phase advance ${current.phase} -> ${nextPhase}`,
  );
  const next = makeTransitionRecord({
    ...transitionPayload(current),
    phase: nextPhase,
    updatedAt: timestamp(dependencies.now()),
  });
  const directory = path.dirname(transitionPhaseRelative(next));
  await ensureSecureSubdirectory(prepared.authorityPolicy, directory);
  const relative = transitionPhaseRelative(next);
  if (await pathExistsWithinRoot(prepared.authorityPolicy, relative)) {
    const observed = await readSensitiveJson(
      prepared.authorityPolicy,
      relative,
      SignerTransitionRecordSchema,
      { maxBytes: MAX_CONTROL_BYTES },
    );
    assertTransitionDigest(observed);
    assertOperator(
      observed.phase === nextPhase && sameTransitionIntent(current, observed),
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "existing transition phase marker conflicts with the active intent",
    );
    return observed;
  }
  await writeExclusiveJson(prepared.authorityPolicy, relative, next);
  return next;
}

async function createTransitionIntent(
  prepared: PreparedRegistry,
  intent: SignerTransitionRecord,
  dependencies: SignerTrustedDependencies,
): Promise<void> {
  assertTransitionAuthorityShape(intent);
  try {
    await writeExclusiveJson(
      prepared.authorityPolicy,
      transitionRelative(intent.fingerprint),
      intent,
    );
  } catch (error) {
    if (isErrno(error, "EEXIST")) {
      failOperator(
        "AEN_SIGNER_TRANSITION_BUSY",
        `another signer transition is active for ${intent.fingerprint}`,
        error,
      );
    }
    throw error;
  }
  await dependencies.checkpoint("AFTER_INTENT");
}

async function consumeFence(
  prepared: PreparedRegistry,
  transition: SignerTransitionRecord,
  dependencies: SignerTrustedDependencies,
): Promise<void> {
  const fence = transition.fence;
  assertOperator(
    fence !== null,
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    "takeover transition is missing its positive fence",
  );
  await ensureSecureSubdirectory(
    prepared.authorityPolicy,
    path.dirname(fence.consumedRelativePath),
  );
  const sourceExists = await pathExistsWithinRoot(
    prepared.authorityPolicy,
    fence.sourceRelativePath,
  );
  const consumedExists = await pathExistsWithinRoot(
    prepared.authorityPolicy,
    fence.consumedRelativePath,
  );
  let authoritativeBytes: Buffer;
  if (consumedExists) {
    authoritativeBytes = await readSensitiveFile(
      prepared.authorityPolicy,
      fence.consumedRelativePath,
      { maxBytes: MAX_CONTROL_BYTES },
    );
    assertOperator(
      sha256(authoritativeBytes) === fence.artifactSha256,
      "AEN_SIGNER_FENCE_ALREADY_CONSUMED",
      "consumed fence receipt has changed bytes",
    );
  } else {
    assertOperator(
      sourceExists,
      "AEN_SIGNER_POSITIVE_FENCE_REQUIRED",
      "validated fence disappeared before one-time consumption",
    );
    authoritativeBytes = await readSensitiveFile(
      prepared.authorityPolicy,
      fence.sourceRelativePath,
      { maxBytes: MAX_CONTROL_BYTES },
    );
    assertOperator(
      sha256(authoritativeBytes) === fence.artifactSha256,
      "AEN_SIGNER_POSITIVE_FENCE_INVALID",
      "fence changed before one-time consumption",
    );
    await writeExclusiveSensitiveFile(
      prepared.authorityPolicy,
      fence.consumedRelativePath,
      authoritativeBytes,
    );
    await dependencies.checkpoint("AFTER_FENCE_COPY");
  }
  if (sourceExists) {
    await unlinkSensitiveFileExact(
      prepared.authorityPolicy,
      fence.sourceRelativePath,
      fence.artifactSha256,
    );
    await dependencies.checkpoint("AFTER_FENCE_SOURCE_REMOVAL");
  }
}

async function archiveLease(
  prepared: PreparedRegistry,
  lease: SignerLease,
  disposition: "released" | "stale" | "recovery-maintenance",
  dependencies: SignerTrustedDependencies,
  protectedSuccessor?: SignerLease,
): Promise<void> {
  const sourceRelative = leaseRelative(lease.fingerprint);
  const destinationRelative = archivedLeaseRelative(lease, disposition);
  await ensureSecureSubdirectory(prepared.authorityPolicy, path.dirname(destinationRelative));
  const expectedBytes = jsonBytes(lease);
  const expectedSha = sha256(expectedBytes);
  const sourceExists = await pathExistsWithinRoot(prepared.authorityPolicy, sourceRelative);
  const destinationExists = await pathExistsWithinRoot(
    prepared.authorityPolicy,
    destinationRelative,
  );
  if (destinationExists) {
    const archived = await readSensitiveFile(prepared.authorityPolicy, destinationRelative, {
      maxBytes: MAX_CONTROL_BYTES,
    });
    assertOperator(
      archived.equals(expectedBytes),
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "archived lease conflicts with the durable transition intent",
    );
  } else {
    assertOperator(
      sourceExists,
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "neither active nor archived lease exists for the durable transition",
    );
    const active = await readSensitiveFile(prepared.authorityPolicy, sourceRelative, {
      maxBytes: MAX_CONTROL_BYTES,
    });
    assertOperator(
      active.equals(expectedBytes),
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "active lease conflicts with the durable transition intent",
    );
    await writeExclusiveSensitiveFile(prepared.authorityPolicy, destinationRelative, expectedBytes);
    await dependencies.checkpoint("AFTER_LEASE_ARCHIVE_COPY");
  }
  if (sourceExists) {
    const activeBytes = await readSensitiveFile(prepared.authorityPolicy, sourceRelative, {
      maxBytes: MAX_CONTROL_BYTES,
    });
    if (activeBytes.equals(expectedBytes)) {
      await unlinkSensitiveFileExact(prepared.authorityPolicy, sourceRelative, expectedSha);
      await dependencies.checkpoint("AFTER_LEASE_SOURCE_REMOVAL");
    } else {
      assertOperator(
        protectedSuccessor !== undefined && activeBytes.equals(jsonBytes(protectedSuccessor)),
        "AEN_SIGNER_TRANSITION_STATE_INVALID",
        "active lease is neither the intended prior lease nor the already-created successor",
      );
    }
  }
}

async function ensureSuccessorLease(
  prepared: PreparedRegistry,
  lease: SignerLease,
  dependencies: SignerTrustedDependencies,
): Promise<void> {
  const relative = leaseRelative(lease.fingerprint);
  if (await pathExistsWithinRoot(prepared.authorityPolicy, relative)) {
    const observed = await readSensitiveJson(
      prepared.authorityPolicy,
      relative,
      SignerLeaseSchema,
      { maxBytes: MAX_CONTROL_BYTES },
    );
    assertOperator(
      JSON.stringify(observed) === JSON.stringify(lease),
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "active lease conflicts with the intended successor",
    );
    return;
  }
  await writeExclusiveJson(prepared.authorityPolicy, relative, lease);
  await dependencies.checkpoint("AFTER_SUCCESSOR_CREATE");
}

async function ensureRecoveryMaintenanceState(
  prepared: PreparedRegistry,
  prior: SignerRecoveryMaintenance | null,
  successor: SignerRecoveryMaintenance,
  dependencies: SignerTrustedDependencies,
): Promise<void> {
  assertRecoveryMaintenanceBinding(successor, prepared, successor.fingerprint);
  const relative = recoveryMaintenanceRelative(successor.fingerprint);
  const observed = await readRecoveryMaintenanceMaybe(prepared, successor.fingerprint);
  if (observed !== undefined && JSON.stringify(observed) === JSON.stringify(successor)) {
    return;
  }
  if (prior === null) {
    assertOperator(
      observed === undefined,
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "recovery maintenance appeared after an absent-state transition intent",
    );
    await writeExclusiveJson(prepared.authorityPolicy, relative, successor);
  } else {
    assertRecoveryMaintenanceBinding(prior, prepared, successor.fingerprint);
    assertOperator(
      observed !== undefined && JSON.stringify(observed) === JSON.stringify(prior),
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "recovery maintenance no longer matches the transition's exact prior state",
    );
    await writeAtomicSensitiveFileExact(
      prepared.authorityPolicy,
      relative,
      jsonBytes(successor),
      sha256(jsonBytes(prior)),
    );
  }
  await dependencies.checkpoint(
    successor.status === "ACTIVE"
      ? "AFTER_MAINTENANCE_FENCE_CREATE"
      : "AFTER_MAINTENANCE_COMPLETION_REPLACE",
  );
}

async function applyAuthorityChange(
  prepared: PreparedRegistry,
  transition: SignerTransitionRecord,
  dependencies: SignerTrustedDependencies,
): Promise<void> {
  if (transition.operation === "ACQUIRE") {
    assertOperator(
      transition.priorLease === null && transition.successorLease !== null,
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "acquire transition has an invalid authority shape",
    );
    await ensureSuccessorLease(prepared, transition.successorLease, dependencies);
    return;
  }
  if (transition.operation === "MAINTENANCE_COMPLETE") {
    assertOperator(
      transition.priorLease === null &&
        transition.successorLease === null &&
        transition.priorMaintenance !== undefined &&
        transition.priorMaintenance !== null &&
        transition.priorMaintenance.status === "ACTIVE" &&
        transition.successorMaintenance !== undefined &&
        transition.successorMaintenance !== null &&
        transition.successorMaintenance.status === "COMPLETED",
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "maintenance completion transition has an invalid authority shape",
    );
    await ensureRecoveryMaintenanceState(
      prepared,
      transition.priorMaintenance,
      transition.successorMaintenance,
      dependencies,
    );
    return;
  }
  assertOperator(
    transition.priorLease !== null,
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    `${transition.operation} transition lacks its prior lease`,
  );
  if (transition.operation === "MAINTENANCE_ENTER") {
    assertOperator(
      transition.successorLease === null &&
        transition.successorMaintenance !== undefined &&
        transition.successorMaintenance !== null &&
        transition.successorMaintenance.status === "ACTIVE",
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "maintenance entry transition has an invalid authority shape",
    );
    await ensureRecoveryMaintenanceState(
      prepared,
      transition.priorMaintenance ?? null,
      transition.successorMaintenance,
      dependencies,
    );
    await archiveLease(prepared, transition.priorLease, "recovery-maintenance", dependencies);
    return;
  }
  await archiveLease(
    prepared,
    transition.priorLease,
    transition.operation === "RELEASE" ? "released" : "stale",
    dependencies,
    transition.operation === "TAKEOVER" ? (transition.successorLease ?? undefined) : undefined,
  );
  if (transition.operation === "TAKEOVER") {
    assertOperator(
      transition.successorLease !== null,
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "takeover transition lacks its successor lease",
    );
    await ensureSuccessorLease(prepared, transition.successorLease, dependencies);
  }
}

async function completeTransition(
  prepared: PreparedRegistry,
  transition: SignerTransitionRecord,
  dependencies: SignerTrustedDependencies,
): Promise<void> {
  assertOperator(
    transition.phase === "JOURNAL_COMMITTED",
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    "only a journal-committed transition may release the global operation lock",
  );
  const intent = await readSensitiveJson(
    prepared.authorityPolicy,
    transitionRelative(transition.fingerprint),
    SignerTransitionRecordSchema,
    { maxBytes: MAX_CONTROL_BYTES },
  );
  assertTransitionDigest(intent);
  assertOperator(
    sameTransitionIntent(intent, transition),
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    "active transition changed before completion",
  );
  await unlinkSensitiveFileExact(
    prepared.authorityPolicy,
    transitionRelative(transition.fingerprint),
    sha256(jsonBytes(intent)),
  );
  await dependencies.checkpoint("AFTER_TRANSITION_COMPLETION");
}

async function resumeTransition(
  prepared: PreparedRegistry,
  fingerprint: ConsensusPublicKeyFingerprint,
  dependencies: SignerTrustedDependencies,
): Promise<SignerTransitionRecord> {
  let current = await readActiveTransition(prepared, fingerprint);
  if (current.operation === "TAKEOVER" && current.phase === "INTENT_RECORDED") {
    await consumeFence(prepared, current, dependencies);
    current = await writeTransitionPhase(prepared, current, "FENCE_CONSUMED", dependencies);
    await dependencies.checkpoint("AFTER_FENCE_PHASE");
  }
  if (
    current.phase === "INTENT_RECORDED" ||
    (current.operation === "TAKEOVER" && current.phase === "FENCE_CONSUMED")
  ) {
    await applyAuthorityChange(prepared, current, dependencies);
    current = await writeTransitionPhase(prepared, current, "AUTHORITY_CHANGED", dependencies);
    await dependencies.checkpoint("AFTER_AUTHORITY_PHASE");
  }
  if (current.phase === "AUTHORITY_CHANGED") {
    await ensureJournalEntry(prepared, current, dependencies);
    current = await writeTransitionPhase(prepared, current, "JOURNAL_COMMITTED", dependencies);
    await dependencies.checkpoint("AFTER_JOURNAL_PHASE");
  }
  await completeTransition(prepared, current, dependencies);
  return current;
}

function makeLease(input: {
  readonly prepared: PreparedRegistry;
  readonly fingerprint: ConsensusPublicKeyFingerprint;
  readonly leaseId: string;
  readonly operationId: string;
  readonly owner: SignerProcessIdentity;
  readonly acquiredAt: string;
}): SignerLease {
  return SignerLeaseSchema.parse({
    version: 2,
    ...authorityBinding(input.prepared.registry),
    fingerprint: input.fingerprint,
    leaseId: input.leaseId,
    acquisitionOperationId: input.operationId,
    owner: input.owner,
    acquiredAt: input.acquiredAt,
  });
}

/** @internal */
export async function acquireSignerLeaseWithDependencies(
  input: AcquireSignerLeaseInput,
  dependencies: SignerTrustedDependencies,
): Promise<SignerLeaseHandle> {
  const prepared = await prepareRegistry(input.registryPolicy);
  const fingerprint = parseOperatorSchema(
    ConsensusPublicKeyFingerprintSchema,
    input.fingerprint,
    "signer fingerprint is invalid",
  );
  const owner = parseOperatorSchema(
    SignerProcessIdentitySchema,
    input.owner,
    "signer owner identity is invalid",
  );
  assertCurrentProcessOwner(owner, dependencies);
  if (await pathExistsWithinRoot(prepared.authorityPolicy, transitionRelative(fingerprint))) {
    failOperator(
      "AEN_SIGNER_TRANSITION_BUSY",
      `another signer transition is active for ${fingerprint}`,
    );
  }
  await assertNoActiveRecoveryMaintenance(prepared, fingerprint);
  let state: Awaited<ReturnType<typeof assertJournalLeaseConsistency>>;
  try {
    state = await assertJournalLeaseConsistency(prepared, fingerprint);
  } catch (error) {
    if (await pathExistsWithinRoot(prepared.authorityPolicy, transitionRelative(fingerprint))) {
      failOperator(
        "AEN_SIGNER_TRANSITION_BUSY",
        `another signer transition raced with acquisition for ${fingerprint}`,
        error,
      );
    }
    throw error;
  }
  assertOperator(
    state.lease === undefined,
    "AEN_SIGNER_LEASE_ACTIVE",
    `signer ${fingerprint} already has an active lease`,
  );
  const now = dependencies.now();
  const operationAt = journalOrderedTimestamp(now, state.journal);
  const operationId = randomUUID();
  const successor = makeLease({
    prepared,
    fingerprint,
    leaseId: randomUUID(),
    operationId,
    owner,
    acquiredAt: operationAt,
  });
  const intent = makeTransitionRecord({
    version: 2,
    ...authorityBinding(prepared.registry),
    operationId,
    fingerprint,
    operation: "ACQUIRE",
    phase: "INTENT_RECORDED",
    owner,
    priorLease: null,
    successorLease: successor,
    fence: null,
    reason: null,
    createdAt: operationAt,
    updatedAt: operationAt,
  });
  await createTransitionIntent(prepared, intent, dependencies);
  const completed = await resumeTransition(prepared, fingerprint, dependencies);
  assertOperator(
    completed.successorLease !== null,
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    "completed acquisition has no successor lease",
  );
  return registerLocalAuthority({
    registryPolicy: prepared.policy,
    lease: completed.successorLease,
  });
}

export async function acquireSignerLease(
  input: AcquireSignerLeaseInput,
): Promise<SignerLeaseHandle> {
  return acquireSignerLeaseWithDependencies(input, productionDependencies);
}

export async function inspectSignerLeaseHeld(handle: SignerLeaseHandle): Promise<void> {
  requireActiveLocalAuthority(handle);
  const prepared = await prepareRegistry(handle.registryPolicy);
  const observed = await readLease(prepared, handle.lease.fingerprint);
  assertOperator(
    JSON.stringify(observed) === JSON.stringify(handle.lease),
    "AEN_SIGNER_LEASE_IDENTITY_MISMATCH",
    "signing is forbidden because the active lease no longer matches this process handle",
  );
  const transitionActive = await pathExistsWithinRoot(
    prepared.authorityPolicy,
    transitionRelative(handle.lease.fingerprint),
  );
  assertOperator(
    !transitionActive,
    "AEN_SIGNER_TRANSITION_BUSY",
    "signing is forbidden while a signer-authority transition is active",
  );
  requireActiveLocalAuthority(handle);
}

export function signerAuthorityDone(handle: SignerLeaseHandle): Promise<void> {
  return requireLocalAuthority(handle).done;
}

export async function withSignerAuthority<T>(
  handle: SignerLeaseHandle,
  operation: (abortSignal: AbortSignal) => T | Promise<T>,
): Promise<T> {
  const gate = requireActiveLocalAuthority(handle);
  gate.inFlight += 1;
  try {
    await inspectSignerLeaseHeld(handle);
    return await operation(gate.abortController.signal);
  } finally {
    gate.inFlight -= 1;
    if (gate.inFlight === 0) {
      for (const resolve of gate.drainWaiters.splice(0)) {
        resolve();
      }
    }
  }
}

/** @internal */
export async function releaseSignerLeaseWithDependencies(
  input: ReleaseSignerLeaseInput,
  dependencies: SignerTrustedDependencies,
): Promise<void> {
  const gate = beginLocalRevocation(input.handle);
  await awaitAuthorityDrain(gate);
  try {
    const prepared = await prepareRegistry(input.handle.registryPolicy);
    const prior = await readLease(prepared, input.handle.lease.fingerprint);
    assertOperator(
      JSON.stringify(prior) === JSON.stringify(input.handle.lease),
      "AEN_SIGNER_LEASE_IDENTITY_MISMATCH",
      "release handle does not match the active signer lease",
    );
    const state = await assertJournalLeaseConsistency(prepared, prior.fingerprint);
    const now = dependencies.now();
    const operationAt = journalOrderedTimestamp(now, state.journal);
    const intent = makeTransitionRecord({
      version: 2,
      ...authorityBinding(prepared.registry),
      operationId: randomUUID(),
      fingerprint: prior.fingerprint,
      operation: "RELEASE",
      phase: "INTENT_RECORDED",
      owner: prior.owner,
      priorLease: prior,
      successorLease: null,
      fence: null,
      reason: null,
      createdAt: operationAt,
      updatedAt: operationAt,
    });
    await createTransitionIntent(prepared, intent, dependencies);
    await resumeTransition(prepared, prior.fingerprint, dependencies);
  } finally {
    finishLocalRevocation(input.handle, gate);
  }
}

export async function releaseSignerLease(input: ReleaseSignerLeaseInput): Promise<void> {
  return releaseSignerLeaseWithDependencies(input, productionDependencies);
}

function assertRecoveryMaintenanceStartMatches(
  record: SignerRecoveryMaintenance,
  expected: {
    readonly maintenanceId: string;
    readonly operationId: string;
    readonly priorLeaseId: string;
    readonly owner: SignerProcessIdentity;
    readonly cleanStopReceiptSha256: string;
    readonly controllerCompletionReceiptSha256: string;
    readonly enterJournalSequence?: number;
  },
): void {
  assertOperator(
    record.maintenanceId === expected.maintenanceId &&
      record.operationId === expected.operationId &&
      record.priorLeaseId === expected.priorLeaseId &&
      sameProcess(record.owner, expected.owner) &&
      record.cleanStopReceiptSha256 === expected.cleanStopReceiptSha256 &&
      record.controllerCompletionReceiptSha256 === expected.controllerCompletionReceiptSha256 &&
      (expected.enterJournalSequence === undefined ||
        record.enterJournalSequence === expected.enterJournalSequence),
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    "recovery-maintenance retry does not match the exact original binding",
  );
}

async function assertRecoveryMaintenanceJournalCommitted(
  prepared: PreparedRegistry,
  record: SignerRecoveryMaintenance,
): Promise<void> {
  const state = await assertJournalLeaseConsistency(prepared, record.fingerprint);
  const entered = state.journal.entries[record.enterJournalSequence - 1];
  const activatedRecordSha256 =
    record.status === "ACTIVE" ? record.recordSha256 : record.activatedRecordSha256;
  assertOperator(
    entered !== undefined &&
      entered.action === "RECOVERY_MAINTENANCE_ENTERED" &&
      entered.operationId === record.operationId &&
      entered.leaseId === record.priorLeaseId &&
      entered.maintenanceId === record.maintenanceId &&
      entered.maintenanceRecordSha256 === activatedRecordSha256 &&
      entered.previousEntrySha256 === record.enterPreviousEntrySha256,
    "AEN_SIGNER_JOURNAL_INVALID",
    "recovery maintenance has no exact durable entry-journal binding",
  );
  if (record.status === "COMPLETED") {
    const completed = state.journal.entries[record.completionJournalSequence - 1];
    assertOperator(
      completed !== undefined &&
        completed.action === "RECOVERY_MAINTENANCE_COMPLETED" &&
        completed.operationId === record.completionOperationId &&
        completed.leaseId === record.priorLeaseId &&
        completed.maintenanceId === record.maintenanceId &&
        completed.maintenanceRecordSha256 === record.recordSha256 &&
        completed.previousEntrySha256 === record.completionPreviousEntrySha256,
      "AEN_SIGNER_JOURNAL_INVALID",
      "completed recovery maintenance has no exact durable completion-journal binding",
    );
  }
}

function parseMaintenanceStartInput(input: EnterSignerRecoveryMaintenanceInput) {
  return {
    maintenanceId: parseOperatorSchema(
      OperatorActivationIdentifierSchema,
      input.maintenanceId,
      "recovery-maintenance identity is invalid",
    ),
    operationId: parseOperatorSchema(
      IdentifierSchema,
      input.operationId,
      "recovery-maintenance operation identity is invalid",
    ),
    cleanStopReceiptSha256: parseOperatorSchema(
      Sha256HexSchema,
      input.cleanStopReceiptSha256,
      "recovery-maintenance clean-stop receipt digest is invalid",
    ),
    controllerCompletionReceiptSha256: parseOperatorSchema(
      Sha256HexSchema,
      input.controllerCompletionReceiptSha256,
      "recovery-maintenance controller-completion digest is invalid",
    ),
  };
}

/** @internal */
export async function enterSignerRecoveryMaintenanceWithDependencies(
  input: EnterSignerRecoveryMaintenanceInput,
  dependencies: SignerTrustedDependencies,
): Promise<SignerRecoveryMaintenance> {
  const parsed = parseMaintenanceStartInput(input);
  const initialPrepared = await prepareRegistry(input.handle.registryPolicy);
  const fingerprint = input.handle.lease.fingerprint;
  const transitionActive = await pathExistsWithinRoot(
    initialPrepared.authorityPolicy,
    transitionRelative(fingerprint),
  );
  assertOperator(
    !transitionActive,
    "AEN_SIGNER_TRANSITION_BUSY",
    `another signer transition is active for ${fingerprint}`,
  );
  const initialMaintenance = await readRecoveryMaintenanceMaybe(initialPrepared, fingerprint);
  if (
    initialMaintenance !== undefined &&
    (initialMaintenance.maintenanceId === parsed.maintenanceId ||
      initialMaintenance.operationId === parsed.operationId)
  ) {
    assertRecoveryMaintenanceStartMatches(initialMaintenance, {
      ...parsed,
      priorLeaseId: input.handle.lease.leaseId,
      owner: input.handle.lease.owner,
    });
    await assertRecoveryMaintenanceJournalCommitted(initialPrepared, initialMaintenance);
    return initialMaintenance;
  }
  assertOperator(
    initialMaintenance?.status !== "ACTIVE",
    "AEN_SIGNER_TRANSITION_BUSY",
    `signer ${fingerprint} is fenced by ACTIVE recovery maintenance`,
  );

  const gate = beginLocalRevocation(input.handle);
  await awaitAuthorityDrain(gate);
  try {
    assertCurrentProcessOwner(input.handle.lease.owner, dependencies);
    const prepared = await prepareRegistry(input.handle.registryPolicy);
    const prior = await readLease(prepared, fingerprint);
    assertOperator(
      JSON.stringify(prior) === JSON.stringify(input.handle.lease),
      "AEN_SIGNER_LEASE_IDENTITY_MISMATCH",
      "recovery-maintenance handle does not match the active signer lease",
    );
    const state = await assertJournalLeaseConsistency(prepared, fingerprint);
    assertOperator(
      !state.journal.entries.some((entry) => entry.operationId === parsed.operationId),
      "AEN_SIGNER_JOURNAL_INVALID",
      "recovery-maintenance operation identity was already used in the signer journal",
    );
    const priorMaintenance = await assertNoActiveRecoveryMaintenance(prepared, fingerprint);
    const operationAt = journalOrderedTimestamp(dependencies.now(), state.journal);
    const maintenance = makeActiveRecoveryMaintenance({
      version: 1,
      kind: "agng.aen.signer-recovery-maintenance.v1",
      ...authorityBinding(prepared.registry),
      maintenanceId: parsed.maintenanceId,
      operationId: parsed.operationId,
      fingerprint,
      priorLeaseId: prior.leaseId,
      owner: prior.owner,
      cleanStopReceiptSha256: parsed.cleanStopReceiptSha256,
      controllerCompletionReceiptSha256: parsed.controllerCompletionReceiptSha256,
      enterJournalSequence: state.journal.entries.length + 1,
      enterPreviousEntrySha256: state.journal.entries.at(-1)?.entrySha256 ?? null,
      previousMaintenanceRecordSha256: priorMaintenance?.recordSha256 ?? null,
      authority: "NONE",
      activatedAt: operationAt,
      status: "ACTIVE",
      activatedRecordSha256: null,
      completionOperationId: null,
      completionJournalSequence: null,
      completionPreviousEntrySha256: null,
      receipts: null,
      completedAt: null,
    });
    const intent = makeTransitionRecord({
      version: 2,
      ...authorityBinding(prepared.registry),
      operationId: parsed.operationId,
      fingerprint,
      operation: "MAINTENANCE_ENTER",
      phase: "INTENT_RECORDED",
      owner: prior.owner,
      priorLease: prior,
      successorLease: null,
      fence: null,
      priorMaintenance: priorMaintenance ?? null,
      successorMaintenance: maintenance,
      reason: "enter fail-closed signer recovery maintenance",
      createdAt: operationAt,
      updatedAt: operationAt,
    });
    await createTransitionIntent(prepared, intent, dependencies);
    await resumeTransition(prepared, fingerprint, dependencies);
    const observed = await readRecoveryMaintenanceMaybe(prepared, fingerprint);
    assertOperator(
      observed !== undefined && JSON.stringify(observed) === JSON.stringify(maintenance),
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "recovery-maintenance entry did not converge to its exact ACTIVE record",
    );
    await assertRecoveryMaintenanceJournalCommitted(prepared, observed);
    return observed;
  } finally {
    finishLocalRevocation(input.handle, gate);
  }
}

export async function enterSignerRecoveryMaintenance(
  input: EnterSignerRecoveryMaintenanceInput,
): Promise<SignerRecoveryMaintenance> {
  return enterSignerRecoveryMaintenanceWithDependencies(input, productionDependencies);
}

function exactReceiptSet(
  input: SignerRecoveryMaintenanceReceiptSet,
): SignerRecoveryMaintenanceReceiptSet {
  const parsed = parseOperatorSchema(
    SignerRecoveryMaintenanceReceiptSetSchema,
    input,
    "recovery-maintenance receipt set is invalid",
  );
  assertOperator(
    new Set(Object.values(parsed)).size === 4,
    "AEN_OPERATOR_SCHEMA_INVALID",
    "recovery-maintenance requires four distinct typed receipt identities",
  );
  return parsed;
}

function assertCompletedMaintenanceRetry(
  record: CompletedSignerRecoveryMaintenance,
  input: CompleteSignerRecoveryMaintenanceInput,
  parsed: {
    readonly maintenanceId: string;
    readonly operationId: string;
    readonly completionOperationId: string;
    readonly cleanStopReceiptSha256: string;
    readonly controllerCompletionReceiptSha256: string;
    readonly expectedActiveRecordSha256: string;
    readonly receipts: SignerRecoveryMaintenanceReceiptSet;
  },
): void {
  assertRecoveryMaintenanceStartMatches(record, {
    maintenanceId: parsed.maintenanceId,
    operationId: parsed.operationId,
    priorLeaseId: record.priorLeaseId,
    owner: input.owner,
    cleanStopReceiptSha256: parsed.cleanStopReceiptSha256,
    controllerCompletionReceiptSha256: parsed.controllerCompletionReceiptSha256,
    enterJournalSequence: input.expectedEnterJournalSequence,
  });
  assertOperator(
    record.activatedRecordSha256 === parsed.expectedActiveRecordSha256 &&
      record.completionOperationId === parsed.completionOperationId &&
      JSON.stringify(record.receipts) === JSON.stringify(parsed.receipts),
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    "completed recovery-maintenance retry differs from its exact durable completion",
  );
}

/** @internal */
export async function completeSignerRecoveryMaintenanceWithDependencies(
  input: CompleteSignerRecoveryMaintenanceInput,
  dependencies: SignerTrustedDependencies,
): Promise<CompletedSignerRecoveryMaintenance> {
  const fingerprint = parseOperatorSchema(
    ConsensusPublicKeyFingerprintSchema,
    input.fingerprint,
    "recovery-maintenance completion fingerprint is invalid",
  );
  const parsed = {
    maintenanceId: parseOperatorSchema(
      OperatorActivationIdentifierSchema,
      input.maintenanceId,
      "recovery-maintenance identity is invalid",
    ),
    operationId: parseOperatorSchema(
      IdentifierSchema,
      input.operationId,
      "recovery-maintenance operation identity is invalid",
    ),
    completionOperationId: parseOperatorSchema(
      IdentifierSchema,
      input.completionOperationId,
      "recovery-maintenance completion operation identity is invalid",
    ),
    cleanStopReceiptSha256: parseOperatorSchema(
      Sha256HexSchema,
      input.cleanStopReceiptSha256,
      "recovery-maintenance clean-stop receipt digest is invalid",
    ),
    controllerCompletionReceiptSha256: parseOperatorSchema(
      Sha256HexSchema,
      input.controllerCompletionReceiptSha256,
      "recovery-maintenance controller-completion digest is invalid",
    ),
    expectedActiveRecordSha256: parseOperatorSchema(
      Sha256HexSchema,
      input.expectedActiveRecordSha256,
      "recovery-maintenance expected ACTIVE digest is invalid",
    ),
    receipts: exactReceiptSet(input.receipts),
  };
  assertOperator(
    Number.isSafeInteger(input.expectedEnterJournalSequence) &&
      input.expectedEnterJournalSequence > 0,
    "AEN_OPERATOR_SCHEMA_INVALID",
    "recovery-maintenance entry sequence must be a positive safe integer",
  );
  const owner = parseOperatorSchema(
    SignerProcessIdentitySchema,
    input.owner,
    "recovery-maintenance completion owner is invalid",
  );
  const prepared = await prepareRegistry(input.registryPolicy);
  assertOperator(
    !(await pathExistsWithinRoot(prepared.authorityPolicy, transitionRelative(fingerprint))),
    "AEN_SIGNER_TRANSITION_BUSY",
    `another signer transition is active for ${fingerprint}`,
  );
  const current = await readRecoveryMaintenanceMaybe(prepared, fingerprint);
  assertOperator(
    current !== undefined,
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    "no recovery-maintenance record exists for completion",
  );
  if (current.status === "COMPLETED") {
    assertCompletedMaintenanceRetry(current, input, parsed);
    await assertRecoveryMaintenanceJournalCommitted(prepared, current);
    return current;
  }
  assertCurrentProcessOwner(owner, dependencies);
  assertRecoveryMaintenanceStartMatches(current, {
    maintenanceId: parsed.maintenanceId,
    operationId: parsed.operationId,
    priorLeaseId: current.priorLeaseId,
    owner,
    cleanStopReceiptSha256: parsed.cleanStopReceiptSha256,
    controllerCompletionReceiptSha256: parsed.controllerCompletionReceiptSha256,
    enterJournalSequence: input.expectedEnterJournalSequence,
  });
  assertOperator(
    current.recordSha256 === parsed.expectedActiveRecordSha256,
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    "recovery-maintenance ACTIVE digest does not match the completion precondition",
  );
  const state = await assertJournalLeaseConsistency(prepared, fingerprint);
  await assertRecoveryMaintenanceJournalCommitted(prepared, current);
  assertOperator(
    !state.journal.entries.some((entry) => entry.operationId === parsed.completionOperationId),
    "AEN_SIGNER_JOURNAL_INVALID",
    "recovery-maintenance completion identity was already used in the signer journal",
  );
  const previousEntrySha256 = state.journal.entries.at(-1)?.entrySha256;
  assertOperator(
    previousEntrySha256 !== undefined,
    "AEN_SIGNER_JOURNAL_INVALID",
    "recovery-maintenance completion has no prior journal entry",
  );
  const completedAt = journalOrderedTimestamp(dependencies.now(), state.journal);
  const completed = makeCompletedRecoveryMaintenance({
    active: current,
    completionOperationId: parsed.completionOperationId,
    completionJournalSequence: state.journal.entries.length + 1,
    completionPreviousEntrySha256: previousEntrySha256,
    receipts: parsed.receipts,
    completedAt,
  });
  const intent = makeTransitionRecord({
    version: 2,
    ...authorityBinding(prepared.registry),
    operationId: parsed.completionOperationId,
    fingerprint,
    operation: "MAINTENANCE_COMPLETE",
    phase: "INTENT_RECORDED",
    owner,
    priorLease: null,
    successorLease: null,
    fence: null,
    priorMaintenance: current,
    successorMaintenance: completed,
    reason: "complete exact durable signer recovery maintenance",
    createdAt: completedAt,
    updatedAt: completedAt,
  });
  await createTransitionIntent(prepared, intent, dependencies);
  await resumeTransition(prepared, fingerprint, dependencies);
  const observed = await readRecoveryMaintenanceMaybe(prepared, fingerprint);
  assertOperator(
    observed !== undefined &&
      observed.status === "COMPLETED" &&
      JSON.stringify(observed) === JSON.stringify(completed),
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    "recovery-maintenance completion did not converge to its exact durable record",
  );
  await assertRecoveryMaintenanceJournalCommitted(prepared, observed);
  return observed;
}

export async function completeSignerRecoveryMaintenance(
  input: CompleteSignerRecoveryMaintenanceInput,
): Promise<CompletedSignerRecoveryMaintenance> {
  return completeSignerRecoveryMaintenanceWithDependencies(input, productionDependencies);
}

export async function readSignerRecoveryMaintenance(
  policy: SignerRegistryPolicy,
  fingerprintInput: ConsensusPublicKeyFingerprint,
): Promise<SignerRecoveryMaintenance | undefined> {
  const prepared = await prepareRegistry(policy);
  const fingerprint = parseOperatorSchema(
    ConsensusPublicKeyFingerprintSchema,
    fingerprintInput,
    "recovery-maintenance fingerprint is invalid",
  );
  const record = await readRecoveryMaintenanceMaybe(prepared, fingerprint);
  if (record !== undefined) {
    await assertRecoveryMaintenanceJournalCommitted(prepared, record);
  }
  return record;
}

/** @internal */
export async function takeoverStaleSignerLeaseWithDependencies(
  input: TakeoverSignerLeaseInput,
  dependencies: SignerTrustedDependencies,
): Promise<SignerLeaseHandle> {
  assertOperator(
    typeof input.reason === "string" &&
      input.reason.trim().length > 0 &&
      input.reason.trim().length <= 500,
    "AEN_SIGNER_TAKEOVER_NOT_EXPLICIT",
    "stale takeover requires a bounded nonempty reason",
  );
  const prepared = await prepareRegistry(input.registryPolicy);
  const fingerprint = parseOperatorSchema(
    ConsensusPublicKeyFingerprintSchema,
    input.fingerprint,
    "stale-takeover fingerprint is invalid",
  );
  const replacementOwner = parseOperatorSchema(
    SignerProcessIdentitySchema,
    input.replacementOwner,
    "stale-takeover replacement identity is invalid",
  );
  assertCurrentProcessOwner(replacementOwner, dependencies);
  const expectedOperationId = parseOperatorSchema(
    IdentifierSchema,
    input.expectedOperationId,
    "takeover operation id is invalid",
  );
  const expectedSuccessorLeaseId = parseOperatorSchema(
    IdentifierSchema,
    input.expectedSuccessorLeaseId,
    "takeover successor lease id is invalid",
  );
  if (await pathExistsWithinRoot(prepared.authorityPolicy, transitionRelative(fingerprint))) {
    failOperator(
      "AEN_SIGNER_TRANSITION_BUSY",
      `another signer transition is active for ${fingerprint}`,
    );
  }
  await assertNoActiveRecoveryMaintenance(prepared, fingerprint);
  const current = await readLease(prepared, fingerprint);
  if (
    current.leaseId === expectedSuccessorLeaseId &&
    current.acquisitionOperationId === expectedOperationId &&
    sameProcess(current.owner, replacementOwner)
  ) {
    const journal = await readJournal(prepared, fingerprint);
    assertOperator(
      journal.tailState === "EXACT" &&
        journal.entries.at(-1)?.operationId === expectedOperationId &&
        journal.entries.at(-1)?.leaseId === expectedSuccessorLeaseId,
      "AEN_SIGNER_JOURNAL_INVALID",
      "takeover retry cannot reconcile its exact completed operation",
    );
    return registerLocalAuthority({ registryPolicy: prepared.policy, lease: current });
  }
  assertOperator(
    current.leaseId === input.expectedLeaseId,
    "AEN_SIGNER_LEASE_IDENTITY_MISMATCH",
    "active lease does not match the explicitly expected stale identity",
  );
  assertOperator(
    current.owner.hostId === replacementOwner.hostId,
    "AEN_SIGNER_OWNER_HOST_MISMATCH",
    "automatic cross-host signer takeover is forbidden",
  );
  const now = dependencies.now();
  const staleAge = now.getTime() - Date.parse(current.acquiredAt);
  assertOperator(
    staleAge >= prepared.registry.minimumSignerStaleMs,
    "AEN_SIGNER_TAKEOVER_TOO_EARLY",
    `active lease is only ${staleAge}ms old`,
  );
  assertOperator(
    !(await dependencies.processIsAlive(current.owner)),
    "AEN_SIGNER_OWNER_STILL_ALIVE",
    `pid ${current.owner.pid} is still alive; takeover would risk double signing`,
  );
  assertOperator(
    localHandlesByLeaseId.get(localHandleKey(current))?.deref() === undefined,
    "AEN_SIGNER_OWNER_STILL_ALIVE",
    "a local authority handle still exists for the supposedly stale lease",
  );
  const state = await assertJournalLeaseConsistency(prepared, fingerprint);
  const operationAt = journalOrderedTimestamp(now, state.journal);
  const positiveFence = await validatePositiveFence(
    input,
    prepared,
    current,
    replacementOwner,
    dependencies,
  );
  const successor = makeLease({
    prepared,
    fingerprint,
    leaseId: expectedSuccessorLeaseId,
    operationId: expectedOperationId,
    owner: replacementOwner,
    acquiredAt: operationAt,
  });
  const intent = makeTransitionRecord({
    version: 2,
    ...authorityBinding(prepared.registry),
    operationId: expectedOperationId,
    fingerprint,
    operation: "TAKEOVER",
    phase: "INTENT_RECORDED",
    owner: replacementOwner,
    priorLease: current,
    successorLease: successor,
    fence: {
      fenceId: positiveFence.artifact.fenceId,
      artifactSha256: sha256(positiveFence.raw),
      sourceRelativePath: positiveFence.sourceRelativePath,
      consumedRelativePath: positiveFence.consumedRelativePath,
      authorityPublicKeyPem: input.positiveFence.authorityPublicKeyPem,
    },
    reason: input.reason.trim(),
    createdAt: operationAt,
    updatedAt: operationAt,
  });
  await createTransitionIntent(prepared, intent, dependencies);
  const completed = await resumeTransition(prepared, fingerprint, dependencies);
  assertOperator(
    completed.successorLease !== null,
    "AEN_SIGNER_TRANSITION_STATE_INVALID",
    "completed takeover has no successor lease",
  );
  return registerLocalAuthority({
    registryPolicy: prepared.policy,
    lease: completed.successorLease,
  });
}

export async function takeoverStaleSignerLease(
  input: TakeoverSignerLeaseInput,
): Promise<SignerLeaseHandle> {
  return takeoverStaleSignerLeaseWithDependencies(input, productionDependencies);
}

/** @internal */
export async function recoverStaleSignerTransitionWithDependencies(
  input: RecoverTransitionInput,
  dependencies: SignerTrustedDependencies,
): Promise<void> {
  assertOperator(
    typeof input.reason === "string" &&
      input.reason.trim().length > 0 &&
      input.reason.trim().length <= 500,
    "AEN_SIGNER_TAKEOVER_NOT_EXPLICIT",
    "transition recovery requires a bounded nonempty reason",
  );
  const reason = input.reason.trim();
  const prepared = await prepareRegistry(input.registryPolicy);
  const fingerprint = parseOperatorSchema(
    ConsensusPublicKeyFingerprintSchema,
    input.fingerprint,
    "transition-recovery fingerprint is invalid",
  );
  const recoveringOwner = parseOperatorSchema(
    SignerProcessIdentitySchema,
    input.recoveringOwner,
    "transition-recovery process identity is invalid",
  );
  assertCurrentProcessOwner(recoveringOwner, dependencies);
  const expectedOperationId = parseOperatorSchema(
    IdentifierSchema,
    input.expectedOperationId,
    "transition-recovery operation id is invalid",
  );
  const existingClaim = await readRecoveryClaimMaybe(prepared, fingerprint, expectedOperationId);
  if (existingClaim?.status === "COMPLETED") {
    await assertRecoveryOperationDurablyCompleted(prepared, fingerprint, expectedOperationId);
    return;
  }
  const activeTransitionExists = await pathExistsWithinRoot(
    prepared.authorityPolicy,
    transitionRelative(fingerprint),
  );
  if (!activeTransitionExists) {
    assertOperator(
      existingClaim?.status === "ACTIVE",
      "AEN_SIGNER_TRANSITION_STATE_INVALID",
      "no active transition or durable recovery claim matches the requested operation",
    );
    const reconciledClaim = await acquireRecoveryClaim(
      prepared,
      fingerprint,
      expectedOperationId,
      recoveringOwner,
      reason,
      dependencies,
    );
    if (reconciledClaim.claim.status === "COMPLETED") {
      await assertRecoveryOperationDurablyCompleted(prepared, fingerprint, expectedOperationId);
      return;
    }
    try {
      await assertRecoveryOperationDurablyCompleted(prepared, fingerprint, expectedOperationId);
      await completeRecoveryClaim(prepared, reconciledClaim.claim, dependencies);
      return;
    } catch (error) {
      await abandonRecoveryClaim(prepared, reconciledClaim.claim);
      throw error;
    }
  }
  const active = await readActiveTransition(prepared, fingerprint);
  assertOperator(
    active.operationId === expectedOperationId,
    "AEN_SIGNER_LEASE_IDENTITY_MISMATCH",
    "active transition does not match the exact expected operation",
  );
  assertOperator(
    active.owner.hostId === recoveringOwner.hostId,
    "AEN_SIGNER_OWNER_HOST_MISMATCH",
    "automatic cross-host transition recovery is forbidden",
  );
  const staleAge = dependencies.now().getTime() - Date.parse(active.createdAt);
  assertOperator(
    staleAge >= prepared.registry.minimumSignerStaleMs,
    "AEN_SIGNER_TRANSITION_STALE",
    `transition is only ${staleAge}ms old`,
  );
  assertOperator(
    !(await dependencies.processIsAlive(active.owner)),
    "AEN_SIGNER_OWNER_STILL_ALIVE",
    `pid ${active.owner.pid} is still alive; recovery is forbidden`,
  );
  const acquiredClaim = await acquireRecoveryClaim(
    prepared,
    fingerprint,
    expectedOperationId,
    recoveringOwner,
    reason,
    dependencies,
  );
  if (acquiredClaim.claim.status === "COMPLETED") {
    await assertRecoveryOperationDurablyCompleted(prepared, fingerprint, expectedOperationId);
    return;
  }
  try {
    await resumeTransition(prepared, fingerprint, dependencies);
    await completeRecoveryClaim(prepared, acquiredClaim.claim, dependencies);
  } catch (error) {
    const transitionStillActive = await pathExistsWithinRoot(
      prepared.authorityPolicy,
      transitionRelative(fingerprint),
    );
    if (!transitionStillActive) {
      try {
        await assertRecoveryOperationDurablyCompleted(prepared, fingerprint, expectedOperationId);
        await completeRecoveryClaim(prepared, acquiredClaim.claim, dependencies);
        return;
      } catch {
        // The original failure remains authoritative unless durable completion can be proven.
      }
    }
    await abandonRecoveryClaim(prepared, acquiredClaim.claim);
    throw error;
  }
}

export async function recoverStaleSignerTransition(input: RecoverTransitionInput): Promise<void> {
  return recoverStaleSignerTransitionWithDependencies(input, productionDependencies);
}

export async function readSignerJournal(
  policy: SignerRegistryPolicy,
  fingerprintInput: ConsensusPublicKeyFingerprint,
): Promise<readonly SignerJournalEntry[]> {
  const prepared = await prepareRegistry(policy);
  const fingerprint = parseOperatorSchema(
    ConsensusPublicKeyFingerprintSchema,
    fingerprintInput,
    "signer-journal fingerprint is invalid",
  );
  const journal = await readJournal(prepared, fingerprint);
  assertOperator(
    journal.tailState === "EXACT" || journal.tailState === "ABSENT",
    "AEN_SIGNER_JOURNAL_TAIL_INVALID",
    "public journal reads require an exact anchored tail",
  );
  return journal.entries;
}

/** @internal */
export const signerLeaseInternal = Object.freeze({
  acquireSignerLeaseWithDependencies,
  completeSignerRecoveryMaintenanceWithDependencies,
  enterSignerRecoveryMaintenanceWithDependencies,
  initializeSignerRegistryInternal,
  recoverStaleSignerTransitionWithDependencies,
  releaseSignerLeaseWithDependencies,
  takeoverStaleSignerLeaseWithDependencies,
});
