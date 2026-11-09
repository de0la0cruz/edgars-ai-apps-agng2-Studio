import { execFile } from "node:child_process";
import { join } from "node:path";

import { canonicalRecordSha256, sha256Hex } from "./canonical.js";
import {
  completePrivateCoordinator,
  defaultPrivateStateRoot,
  heartbeatPrivateCoordinator,
  inspectPrivateState,
  pausePrivateCoordinator,
  readPrivateCapsule,
  readPrivateCheckpoint,
  readPrivateRecoveryReceipt,
  startPrivateCoordinator,
  writePrivateCapsule,
  writePrivateCheckpoint,
  writePrivateRecoveryReceipt,
  type PrivateStateView,
  type StartedPrivateCoordinator,
} from "./private-state.js";
import { prepareRepositoryBoundExactProcessVerifier } from "./process-verifier.js";
import {
  readPublicCheckpoint,
  readPublicRelocationReceipt,
  resolveRepositorySnapshot,
  type RepositorySnapshot,
} from "./repository.js";
import {
  IdentifierSchema,
  RecoveryCapsuleSchema,
  RecoveryReceiptSchema,
  RunCheckpointSchema,
  Sha256Schema,
  TriggerClassSchema,
  UuidSchema,
  type RecoveryCapsule,
  type RecoveryReceipt,
  type RunCheckpoint,
  type TriggerClass,
} from "./schemas.js";

export const CONTINUITY_OBJECTIVE_IDS = [
  "RECOVERY_STATE_RECONSTRUCTION",
  "RECOVERY_ANTIBODY_MINIMUM",
  "AEN_D1A_CANDIDATE",
  "OWNER_FULL_LIVE_RELEASE",
] as const;
export type ContinuityObjectiveId = (typeof CONTINUITY_OBJECTIVE_IDS)[number];

export const CONTINUITY_RUN_TASK_IDS = [
  "RECOVERY_STATE_RECONSTRUCTION",
  "RECOVERY_ANTIBODY_MINIMUM",
] as const;
export type ContinuityRunTaskId = (typeof CONTINUITY_RUN_TASK_IDS)[number];

export const CONTINUITY_TRIGGER_REASON_MATRIX = Object.freeze({
  UNEXPECTED_INTERRUPTION: Object.freeze([
    "CODEX_SESSION_RESTART",
    "HOST_REBOOT",
    "SERVICE_CRASH",
    "REPOSITORY_RELOCATION",
    "CONTEXT_COMPACTION_RECOVERY",
    "UNKNOWN_UNPLANNED_HALT",
  ]),
  PLANNED_PAUSE_CHECKPOINT: Object.freeze(["OWNER_REQUESTED_HOLD"]),
  PLANNED_PAUSE_RESUME: Object.freeze(["OWNER_RETURNED"]),
  OWNER_PLANNED_ICLOUD_DESKTOP_DECOUPLING: Object.freeze(["OWNER_DECLARED_DECOUPLING_COMPLETE"]),
  RELEASE_INTERRUPTED_RECONCILE: Object.freeze(["RELEASE_PROCESS_INTERRUPTED"]),
  STATUS_ONLY: Object.freeze(["OWNER_STATUS_REQUEST"]),
} satisfies Record<TriggerClass, readonly string[]>);

export type ContinuityOperation = "audit" | "checkpoint" | "resume" | "run";

export interface ContinuityRequest {
  readonly operation: ContinuityOperation;
  readonly triggerClass: TriggerClass;
  readonly triggerReason: string;
  readonly objectiveId: ContinuityObjectiveId | null;
  readonly occurrenceId: string | null;
  readonly acceptedRelocationReceiptSha256: string | null;
  readonly acceptedPublicCheckpointSha256: string | null;
}

const ALLOWED_TRIGGERS_BY_OPERATION = Object.freeze({
  audit: Object.freeze(["UNEXPECTED_INTERRUPTION", "STATUS_ONLY"]),
  checkpoint: Object.freeze(["PLANNED_PAUSE_CHECKPOINT"]),
  resume: Object.freeze(["UNEXPECTED_INTERRUPTION", "PLANNED_PAUSE_RESUME"]),
  run: Object.freeze(["UNEXPECTED_INTERRUPTION", "PLANNED_PAUSE_RESUME"]),
} satisfies Record<ContinuityOperation, readonly TriggerClass[]>);

export type ContinuityLifecycleErrorCode =
  | "INVALID_REQUEST"
  | "HISTORICAL_STORAGE_TRIGGER_REJECTED"
  | "RELEASE_RECOVERY_NOT_IMPLEMENTED"
  | "PRIVATE_STATE_RECONSTRUCTION_REQUIRED"
  | "BOOTSTRAP_TRUST_ANCHOR_MISMATCH"
  | "PRIVATE_STATE_INDETERMINATE"
  | "RECOVERY_EXECUTE_GATES_BLOCKED"
  | "REPOSITORY_CHANGED_DURING_OPERATION"
  | "EVENT_MISMATCH"
  | "PLANNED_CAPSULE_REQUIRED"
  | "OBJECTIVE_REQUIRES_ADDITIONAL_GATES"
  | "COORDINATOR_FINALIZATION_FAILED"
  | "TASK_NOT_ALLOWLISTED"
  | "TASK_EXECUTION_FAILED"
  | "UNSUPPORTED_NODE_RUNTIME";

export class ContinuityLifecycleError extends Error {
  readonly code: ContinuityLifecycleErrorCode;

  constructor(code: ContinuityLifecycleErrorCode, message: string) {
    super(message);
    this.name = "ContinuityLifecycleError";
    this.code = code;
  }
}

function fail(code: ContinuityLifecycleErrorCode, message: string): never {
  throw new ContinuityLifecycleError(code, message);
}

export function assertNode24Runtime(version: string = process.versions.node): void {
  if (!/^24(?:\.|$)/u.test(version)) {
    fail("UNSUPPORTED_NODE_RUNTIME", "Continuity execution requires the pinned Node 24 runtime");
  }
}

export function validateContinuityRequest(input: ContinuityRequest): ContinuityRequest {
  const operation = input.operation;
  if (!(["audit", "checkpoint", "resume", "run"] as const).includes(operation)) {
    return fail("INVALID_REQUEST", "The continuity operation is not allowlisted");
  }
  const triggerClass = TriggerClassSchema.parse(input.triggerClass);
  const triggerReason = IdentifierSchema.parse(input.triggerReason);
  const objectiveId =
    input.objectiveId === null
      ? null
      : (IdentifierSchema.parse(input.objectiveId) as ContinuityObjectiveId);
  const occurrenceId = input.occurrenceId === null ? null : Sha256Schema.parse(input.occurrenceId);
  const acceptedRelocationReceiptSha256 =
    input.acceptedRelocationReceiptSha256 === null
      ? null
      : Sha256Schema.parse(input.acceptedRelocationReceiptSha256);
  const acceptedPublicCheckpointSha256 =
    input.acceptedPublicCheckpointSha256 === null
      ? null
      : Sha256Schema.parse(input.acceptedPublicCheckpointSha256);

  if (triggerClass === "OWNER_PLANNED_ICLOUD_DESKTOP_DECOUPLING") {
    return fail(
      "HISTORICAL_STORAGE_TRIGGER_REJECTED",
      "The completed storage trigger cannot be replayed by permanent continuity commands",
    );
  }
  if (triggerClass === "RELEASE_INTERRUPTED_RECONCILE") {
    return fail(
      "RELEASE_RECOVERY_NOT_IMPLEMENTED",
      "Release recovery requires the durable Owner Full-Live release model",
    );
  }
  if (
    !(ALLOWED_TRIGGERS_BY_OPERATION[operation] as readonly TriggerClass[]).includes(triggerClass)
  ) {
    return fail("INVALID_REQUEST", "The trigger class is not valid for this operation");
  }
  if (!CONTINUITY_TRIGGER_REASON_MATRIX[triggerClass].includes(triggerReason)) {
    return fail("INVALID_REQUEST", "The trigger reason is not valid for this trigger class");
  }
  if (operation === "audit" && objectiveId !== null) {
    return fail("INVALID_REQUEST", "A zero-write audit cannot accept an objective");
  }
  if (operation !== "audit" && objectiveId === null) {
    return fail("INVALID_REQUEST", "Checkpoint and resume require an objective ID");
  }
  if (
    objectiveId !== null &&
    !(CONTINUITY_OBJECTIVE_IDS as readonly string[]).includes(objectiveId)
  ) {
    return fail("INVALID_REQUEST", "The objective ID is not allowlisted");
  }
  if (triggerClass === "UNEXPECTED_INTERRUPTION" && occurrenceId === null) {
    return fail("INVALID_REQUEST", "Unexpected interruption requires an explicit occurrence ID");
  }
  if (triggerClass !== "UNEXPECTED_INTERRUPTION" && occurrenceId !== null) {
    return fail("INVALID_REQUEST", "Occurrence IDs are forbidden for non-interruption triggers");
  }
  const reconstructionBootstrap =
    operation === "checkpoint" && objectiveId === "RECOVERY_STATE_RECONSTRUCTION";
  if ((acceptedRelocationReceiptSha256 === null) !== (acceptedPublicCheckpointSha256 === null)) {
    return fail("INVALID_REQUEST", "Public trust-anchor digests must be supplied as an exact pair");
  }
  if (!reconstructionBootstrap && acceptedRelocationReceiptSha256 !== null) {
    return fail(
      "INVALID_REQUEST",
      "Public trust-anchor digests are accepted only for reconstruction bootstrap",
    );
  }
  return Object.freeze({
    operation,
    triggerClass,
    triggerReason,
    objectiveId,
    occurrenceId,
    acceptedRelocationReceiptSha256,
    acceptedPublicCheckpointSha256,
  });
}

interface PublicRelocationRead {
  readonly receipt: Awaited<ReturnType<typeof readPublicRelocationReceipt>> extends infer Result
    ? Exclude<Result, undefined> extends { receipt: infer Receipt }
      ? Receipt
      : never
    : never;
  readonly sha256: string;
}

interface PublicCheckpointRead {
  readonly checkpoint: Awaited<ReturnType<typeof readPublicCheckpoint>>["checkpoint"];
  readonly sha256: string;
}

export interface ContinuityAuditDependencies {
  readonly resolveRepositorySnapshot: typeof resolveRepositorySnapshot;
  readonly readPublicRelocationReceipt: typeof readPublicRelocationReceipt;
  readonly readPublicCheckpoint: typeof readPublicCheckpoint;
  readonly defaultPrivateStateRoot: typeof defaultPrivateStateRoot;
  readonly inspectPrivateState: typeof inspectPrivateState;
  readonly readPrivateCapsule: typeof readPrivateCapsule;
  readonly readPrivateRecoveryReceipt: typeof readPrivateRecoveryReceipt;
  readonly readPrivateCheckpoint: typeof readPrivateCheckpoint;
}

const DEFAULT_AUDIT_DEPENDENCIES: ContinuityAuditDependencies = Object.freeze({
  resolveRepositorySnapshot,
  readPublicRelocationReceipt,
  readPublicCheckpoint,
  defaultPrivateStateRoot,
  inspectPrivateState,
  readPrivateCapsule,
  readPrivateRecoveryReceipt,
  readPrivateCheckpoint,
});

export interface ContinuityEventIdentity {
  readonly eventId: string;
  readonly runId: string;
}

function uuidV4FromDigest(digest: string): string {
  const characters = digest.slice(0, 32).split("");
  characters[12] = "4";
  const variant = Number.parseInt(characters[16] ?? "0", 16);
  characters[16] = ((variant & 0x3) | 0x8).toString(16);
  const compact = characters.join("");
  return UuidSchema.parse(
    `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}-${compact.slice(16, 20)}-${compact.slice(20, 32)}`,
  );
}

function triggerFamily(triggerClass: TriggerClass): string {
  if (triggerClass === "PLANNED_PAUSE_CHECKPOINT" || triggerClass === "PLANNED_PAUSE_RESUME") {
    return "PLANNED_PAUSE";
  }
  return triggerClass;
}

export function deriveContinuityEventIdentity(input: {
  readonly request: ContinuityRequest;
  readonly projectId: string;
  readonly sourceSnapshotSha256: string;
  readonly publicCheckpointSha256: string;
}): ContinuityEventIdentity {
  const request = validateContinuityRequest(input.request);
  const eventId = canonicalRecordSha256({
    kind: "agng.continuity.event-identity.v1",
    objectiveId:
      triggerFamily(request.triggerClass) === "PLANNED_PAUSE" ? request.objectiveId : null,
    projectId: input.projectId,
    publicCheckpointSha256: input.publicCheckpointSha256,
    sourceSnapshotSha256: input.sourceSnapshotSha256,
    triggerFamily: triggerFamily(request.triggerClass),
    triggerReason:
      request.triggerClass === "UNEXPECTED_INTERRUPTION" ? request.triggerReason : null,
    occurrenceId: request.triggerClass === "UNEXPECTED_INTERRUPTION" ? request.occurrenceId : null,
  });
  const runDigest = canonicalRecordSha256({ eventId, purpose: "RECOVERY_RUN_ID" });
  return Object.freeze({ eventId, runId: uuidV4FromDigest(runDigest) });
}

type AuditClassification =
  | "PLANNED_PAUSE_UNCLEAN_CHECKPOINT"
  | "PRIVATE_STATE_RECONCILIATION_REQUIRED"
  | "BLOCKED_CRITICAL"
  | "RECOVER_READ_ONLY_COMPLETE";

export interface ContinuityAuditReport {
  readonly kind: "agng.continuity.audit-report.v1";
  readonly schemaVersion: 1;
  readonly operation: ContinuityOperation;
  readonly projectId: string;
  readonly triggerClass: TriggerClass;
  readonly triggerReason: string;
  readonly mode: "RECOVER_READ_ONLY";
  readonly repository: {
    readonly head: string;
    readonly tree: string;
    readonly branch: string;
    readonly dirtyStateSha256: string;
    readonly sourceSnapshotSha256: string;
    readonly worktreeCount: number;
    readonly incompleteGitOperations: readonly string[];
    readonly canonicalRootStatus: "UNIQUE_LOCAL_ROOT" | "AMBIGUOUS_ROOT";
  };
  readonly publicState: {
    readonly relocationStatus: string | null;
    readonly relocationReceiptSha256: string | null;
    readonly checkpointSha256: string | null;
    readonly currentSourceMatchesCheckpoint: boolean | null;
    readonly acceptedMilestones: {
      readonly local: string;
      readonly cloud: string;
      readonly blockchain: string;
      readonly integration: string;
    } | null;
    readonly containedAffectedLanes: readonly string[];
    readonly affectedLaneBlockers: readonly string[];
  };
  readonly privateState: {
    readonly exists: boolean;
    readonly recordReadState: PrivateStateView["recordReadState"];
    readonly registryStatus: "ABSENT" | "MATCH" | "MISMATCH" | "INDETERMINATE";
    readonly leaseStatus: "ABSENT" | "RUNNING" | "PLANNED_PAUSE" | "COMPLETE" | "INDETERMINATE";
    readonly runId: string | null;
    readonly eventId: string | null;
    readonly generation: number | null;
    readonly triggerClass: TriggerClass | null;
    readonly mutationClaimStatus: "ABSENT" | "PRESENT" | "INDETERMINATE";
    readonly orphanPublicationCount: number;
    readonly orphanReplacementCount: number;
    readonly capsuleSha256: string | null;
    readonly capsuleGeneration: number | null;
    readonly receiptSha256: string | null;
    readonly receiptGeneration: number | null;
    readonly checkpointSha256: string | null;
    readonly checkpointObjective: string | null;
    readonly checkpointMode: RunCheckpoint["mode"] | null;
  };
  readonly proposedEventIdentity: ContinuityEventIdentity | null;
  readonly classification: AuditClassification;
  readonly continuityBlockers: readonly string[];
  readonly executePreparationRequired: boolean;
  readonly invalidatedEvidenceCount: number;
  readonly nextSafeActionIds: readonly string[];
  readonly externalMutation: false;
}

function uniqueSorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right, "en-US"));
}

function sameRootIdentity(
  left: { readonly physicalIdentitySha256: string; readonly resolvedRootSha256: string },
  right: { readonly physicalIdentitySha256: string; readonly resolvedRootSha256: string },
): boolean {
  return (
    left.physicalIdentitySha256 === right.physicalIdentitySha256 &&
    left.resolvedRootSha256 === right.resolvedRootSha256
  );
}

function repositoryIsUnique(snapshot: RepositorySnapshot): boolean {
  const canonicalWorktrees = snapshot.worktrees.filter((worktree) =>
    sameRootIdentity(worktree.rootIdentity, snapshot.rootIdentity),
  );
  const worktree = canonicalWorktrees[0];
  return (
    canonicalWorktrees.length === 1 &&
    snapshot.incompleteGitOperations.length === 0 &&
    worktree !== undefined &&
    worktree.root === snapshot.root &&
    worktree.head === snapshot.head &&
    !worktree.synchronizedLogicalPath &&
    sameRootIdentity(worktree.rootIdentity, snapshot.rootIdentity)
  );
}

export async function auditContinuity(
  requestInput: ContinuityRequest,
  dependencies: ContinuityAuditDependencies = DEFAULT_AUDIT_DEPENDENCIES,
): Promise<ContinuityAuditReport> {
  const request = validateContinuityRequest(requestInput);
  const snapshot = await dependencies.resolveRepositorySnapshot({
    startDirectory: process.cwd(),
    logicalPwd: process.cwd(),
  });
  const relocation = (await dependencies.readPublicRelocationReceipt(snapshot)) as
    | PublicRelocationRead
    | undefined;
  const publicCheckpoint = relocation
    ? await dependencies.readPublicCheckpoint(snapshot, relocation)
    : undefined;
  const stateRoot = dependencies.defaultPrivateStateRoot(snapshot.project.projectId);
  const privateView = await dependencies.inspectPrivateState(stateRoot);
  const uniqueRepository = repositoryIsUnique(snapshot);
  const blockers: string[] = [];

  if (!uniqueRepository) blockers.push("CANONICAL_REPOSITORY_AMBIGUOUS");
  if (!relocation) blockers.push("PUBLIC_RELOCATION_RECEIPT_MISSING");
  if (!publicCheckpoint) blockers.push("PUBLIC_CHECKPOINT_MISSING");

  let registryStatus: ContinuityAuditReport["privateState"]["registryStatus"] = "ABSENT";
  let leaseStatus: ContinuityAuditReport["privateState"]["leaseStatus"] = "ABSENT";
  let mutationClaimStatus: ContinuityAuditReport["privateState"]["mutationClaimStatus"] = "ABSENT";
  let capsule: Awaited<ReturnType<typeof readPrivateCapsule>>;
  let receipt: Awaited<ReturnType<typeof readPrivateRecoveryReceipt>>;
  let privateCheckpoint: Awaited<ReturnType<typeof readPrivateCheckpoint>> | undefined;

  if (!privateView.exists) {
    blockers.push("PLANNED_PAUSE_UNCLEAN_CHECKPOINT");
  } else if (privateView.recordReadState !== "DETERMINATE") {
    registryStatus = "INDETERMINATE";
    leaseStatus = "INDETERMINATE";
    mutationClaimStatus = "INDETERMINATE";
    blockers.push("PRIVATE_STATE_INDETERMINATE");
  } else {
    if (!privateView.registry) {
      blockers.push("PRIVATE_HOST_REGISTRY_MISSING");
    } else if (
      privateView.registry.value.projectId === snapshot.project.projectId &&
      privateView.registry.value.canonicalRoot === snapshot.root &&
      sameRootIdentity(privateView.registry.value.canonicalRootIdentity, snapshot.rootIdentity) &&
      privateView.registry.value.sourceSnapshotSha256 === snapshot.sourceSnapshotSha256 &&
      privateView.registry.value.dirtyStateSha256 === snapshot.dirtyStateSha256 &&
      privateView.registry.value.localityEvidenceSha256 === snapshot.localityEvidenceSha256 &&
      privateView.registry.value.lockfileSha256 === snapshot.lockfileSha256 &&
      (relocation === undefined ||
        privateView.registry.value.acceptedRelocationReceiptSha256 === relocation.sha256)
    ) {
      registryStatus = "MATCH";
    } else {
      registryStatus = "MISMATCH";
      blockers.push("PRIVATE_HOST_REGISTRY_MISMATCH");
    }

    if (privateView.mutationClaim) {
      mutationClaimStatus = "PRESENT";
      blockers.push("PRIVATE_MUTATION_CLAIM_RECONCILIATION_REQUIRED");
    }

    if (!privateView.lease) {
      blockers.push("PRIVATE_COORDINATOR_LEASE_MISSING");
    } else {
      leaseStatus = privateView.lease.value.status;
      if (
        privateView.lease.value.projectId !== snapshot.project.projectId ||
        privateView.lease.value.repoHeadHash !== snapshot.head ||
        privateView.lease.value.repoTreeHash !== snapshot.tree ||
        privateView.lease.value.branch !== snapshot.branch ||
        privateView.lease.value.dirtyStateSha256 !== snapshot.dirtyStateSha256 ||
        privateView.lease.value.sourceSnapshotSha256 !== snapshot.sourceSnapshotSha256 ||
        privateView.lease.value.localityEvidenceSha256 !== snapshot.localityEvidenceSha256 ||
        privateView.lease.value.lockfileSha256 !== snapshot.lockfileSha256 ||
        privateView.lease.value.buildIdentitySha256 !== snapshot.buildIdentitySha256 ||
        !sameRootIdentity(privateView.lease.value.currentRepoRootIdentity, snapshot.rootIdentity)
      ) {
        blockers.push("PRIVATE_COORDINATOR_LEASE_MISMATCH");
      }
      capsule = await dependencies.readPrivateCapsule(stateRoot, privateView.lease.value.eventId);
      receipt = await dependencies.readPrivateRecoveryReceipt(
        stateRoot,
        privateView.lease.value.eventId,
      );
      if (capsule) {
        if (
          capsule.value.projectId !== snapshot.project.projectId ||
          capsule.value.recoveryRunId !== privateView.lease.value.runId ||
          capsule.value.eventId !== privateView.lease.value.eventId ||
          capsule.value.recoveryGeneration > privateView.lease.value.generation
        ) {
          blockers.push("PRIVATE_CAPSULE_LINEAGE_MISMATCH");
        } else {
          privateCheckpoint = await dependencies.readPrivateCheckpoint(
            stateRoot,
            capsule.value.checkpointSha256,
          );
          if (
            privateCheckpoint.value.projectId !== snapshot.project.projectId ||
            privateCheckpoint.value.recoveryRunId !== privateView.lease.value.runId ||
            privateCheckpoint.value.recoveryGeneration !== capsule.value.recoveryGeneration ||
            privateCheckpoint.value.repository.head !== snapshot.head ||
            privateCheckpoint.value.repository.tree !== snapshot.tree ||
            privateCheckpoint.value.repository.branch !== snapshot.branch ||
            privateCheckpoint.value.repository.dirtyStateSha256 !== snapshot.dirtyStateSha256 ||
            privateCheckpoint.value.repository.lockfileSha256 !== snapshot.lockfileSha256 ||
            privateCheckpoint.value.repository.buildIdentitySha256 !==
              snapshot.buildIdentitySha256 ||
            !sameRootIdentity(
              privateCheckpoint.value.repository.rootIdentity,
              snapshot.rootIdentity,
            )
          ) {
            blockers.push("PRIVATE_CHECKPOINT_LINEAGE_MISMATCH");
          }
        }
      } else if (privateView.lease.value.status !== "RUNNING") {
        blockers.push("PRIVATE_CAPSULE_MISSING");
      }
      if (
        receipt &&
        (receipt.value.projectId !== snapshot.project.projectId ||
          receipt.value.recoveryRunId !== privateView.lease.value.runId ||
          receipt.value.eventId !== privateView.lease.value.eventId ||
          receipt.value.recoveryGeneration > privateView.lease.value.generation)
      ) {
        blockers.push("PRIVATE_RECEIPT_LINEAGE_MISMATCH");
      }
      if (
        privateView.lease.value.status !== "RUNNING" &&
        (capsule?.value.recoveryGeneration !== privateView.lease.value.generation ||
          receipt?.value.recoveryGeneration !== privateView.lease.value.generation)
      ) {
        blockers.push("CLOSED_LEASE_DURABLE_RECORDS_INCOMPLETE");
      }
    }
  }

  const sourceMatchesCheckpoint = publicCheckpoint
    ? publicCheckpoint.checkpoint.repository.head === snapshot.head &&
      publicCheckpoint.checkpoint.repository.tree === snapshot.tree &&
      publicCheckpoint.checkpoint.repository.branch === snapshot.branch &&
      publicCheckpoint.checkpoint.repository.publicSourceStateSha256 ===
        snapshot.publicSourceStateSha256
    : null;
  const classification: AuditClassification = !privateView.exists
    ? "PLANNED_PAUSE_UNCLEAN_CHECKPOINT"
    : privateView.recordReadState !== "DETERMINATE" || privateView.mutationClaim
      ? "PRIVATE_STATE_RECONCILIATION_REQUIRED"
      : blockers.length > 0
        ? "BLOCKED_CRITICAL"
        : "RECOVER_READ_ONLY_COMPLETE";
  const proposedEventIdentity =
    request.triggerClass === "STATUS_ONLY" || !publicCheckpoint
      ? null
      : deriveContinuityEventIdentity({
          request,
          projectId: snapshot.project.projectId,
          sourceSnapshotSha256: snapshot.sourceSnapshotSha256,
          publicCheckpointSha256: publicCheckpoint.sha256,
        });

  const nextSafeActionIds =
    classification === "PLANNED_PAUSE_UNCLEAN_CHECKPOINT"
      ? ["RECONSTRUCT_PRIVATE_CONTINUITY_STATE"]
      : classification === "PRIVATE_STATE_RECONCILIATION_REQUIRED"
        ? ["RECONCILE_PRIVATE_STATE_WITH_EXACT_PROCESS_PROOF"]
        : classification === "BLOCKED_CRITICAL"
          ? ["RESOLVE_CONTINUITY_BLOCKERS"]
          : ["PREPARE_EXACT_PROCESS_VERIFIER", "CHECKPOINT_BEFORE_LOCAL_CONTINUATION"];

  const report: ContinuityAuditReport = {
    kind: "agng.continuity.audit-report.v1",
    schemaVersion: 1,
    operation: request.operation,
    projectId: snapshot.project.projectId,
    triggerClass: request.triggerClass,
    triggerReason: request.triggerReason,
    mode: "RECOVER_READ_ONLY",
    repository: {
      head: snapshot.head,
      tree: snapshot.tree,
      branch: snapshot.branch,
      dirtyStateSha256: snapshot.dirtyStateSha256,
      sourceSnapshotSha256: snapshot.sourceSnapshotSha256,
      worktreeCount: snapshot.worktrees.length,
      incompleteGitOperations: [...snapshot.incompleteGitOperations],
      canonicalRootStatus: uniqueRepository ? "UNIQUE_LOCAL_ROOT" : "AMBIGUOUS_ROOT",
    },
    publicState: {
      relocationStatus: relocation?.receipt.status ?? null,
      relocationReceiptSha256: relocation?.sha256 ?? null,
      checkpointSha256: publicCheckpoint?.sha256 ?? null,
      currentSourceMatchesCheckpoint: sourceMatchesCheckpoint,
      acceptedMilestones: publicCheckpoint
        ? { ...publicCheckpoint.checkpoint.highestAcceptedCheckpoints }
        : null,
      containedAffectedLanes: publicCheckpoint
        ? [...publicCheckpoint.checkpoint.containedAffectedLanes]
        : [],
      affectedLaneBlockers: publicCheckpoint
        ? [...publicCheckpoint.checkpoint.criticalBlockers]
        : [],
    },
    privateState: {
      exists: privateView.exists,
      recordReadState: privateView.recordReadState,
      registryStatus,
      leaseStatus,
      runId: privateView.lease?.value.runId ?? null,
      eventId: privateView.lease?.value.eventId ?? null,
      generation: privateView.lease?.value.generation ?? null,
      triggerClass: privateView.lease?.value.triggerClass ?? null,
      mutationClaimStatus,
      orphanPublicationCount: privateView.orphanPublicationCount,
      orphanReplacementCount: privateView.orphanReplacementCount,
      capsuleSha256: capsule?.sha256 ?? null,
      capsuleGeneration: capsule?.value.recoveryGeneration ?? null,
      receiptSha256: receipt?.sha256 ?? null,
      receiptGeneration: receipt?.value.recoveryGeneration ?? null,
      checkpointSha256: privateCheckpoint?.sha256 ?? null,
      checkpointObjective: privateCheckpoint?.value.objective ?? null,
      checkpointMode: privateCheckpoint?.value.mode ?? null,
    },
    proposedEventIdentity,
    classification,
    continuityBlockers: uniqueSorted(blockers),
    executePreparationRequired:
      classification === "RECOVER_READ_ONLY_COMPLETE" && leaseStatus === "RUNNING",
    invalidatedEvidenceCount: sourceMatchesCheckpoint === false ? 1 : 0,
    nextSafeActionIds,
    externalMutation: false,
  };
  return Object.freeze(report);
}

export interface ContinuityLifecycleDependencies extends ContinuityAuditDependencies {
  readonly prepareVerifier: typeof prepareRepositoryBoundExactProcessVerifier;
  readonly startCoordinator: typeof startPrivateCoordinator;
  readonly heartbeatCoordinator: typeof heartbeatPrivateCoordinator;
  readonly pauseCoordinator: typeof pausePrivateCoordinator;
  readonly completeCoordinator: typeof completePrivateCoordinator;
  readonly writeCheckpoint: typeof writePrivateCheckpoint;
  readonly writeCapsule: typeof writePrivateCapsule;
  readonly writeRecoveryReceipt: typeof writePrivateRecoveryReceipt;
  readonly now: () => string;
  readonly runTask: (input: ContinuityTaskExecutionInput) => Promise<ContinuityTaskExecutionResult>;
  readonly heartbeatIntervalMilliseconds: number;
  readonly heartbeatDeadlineMilliseconds: number;
  readonly taskTimeoutMilliseconds: number;
  readonly nodeVersion: string;
}

export interface ContinuityTaskExecutionInput {
  readonly taskId: ContinuityRunTaskId;
  readonly repositoryRoot: string;
  readonly sourceSnapshotSha256: string;
  readonly publicCheckpointSha256: string;
  readonly signal: AbortSignal;
}

export interface ContinuityTaskExecutionResult {
  readonly resultSha256: string;
}

function executeExactLocalCommand(input: {
  readonly executable: string;
  readonly arguments: readonly string[];
  readonly cwd: string;
  readonly signal: AbortSignal;
}): Promise<{ readonly stdout: Buffer; readonly stderr: Buffer }> {
  return new Promise((resolveResult, reject) => {
    execFile(
      input.executable,
      [...input.arguments],
      {
        cwd: input.cwd,
        env: {
          CI: "true",
          HOME: "/private/tmp",
          LANG: "C",
          LC_ALL: "C",
          PATH: "/usr/bin:/bin",
          TMPDIR: "/private/tmp",
          TSX_DISABLE_CACHE: "1",
        },
        encoding: "buffer",
        maxBuffer: 4 * 1024 * 1024,
        signal: input.signal,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new ContinuityLifecycleError(
              "TASK_EXECUTION_FAILED",
              "The exact allowlisted local task did not complete successfully",
            ),
          );
          return;
        }
        resolveResult({ stdout: Buffer.from(stdout), stderr: Buffer.from(stderr) });
      },
    );
  });
}

async function runDefaultContinuityTask(
  input: ContinuityTaskExecutionInput,
): Promise<ContinuityTaskExecutionResult> {
  if (input.taskId === "RECOVERY_STATE_RECONSTRUCTION") {
    return {
      resultSha256: canonicalRecordSha256({
        kind: "agng.continuity.reconstruction-validation-result.v1",
        publicCheckpointSha256: input.publicCheckpointSha256,
        sourceSnapshotSha256: input.sourceSnapshotSha256,
        taskId: input.taskId,
      }),
    };
  }
  const result = await executeExactLocalCommand({
    executable: process.execPath,
    arguments: [
      join(input.repositoryRoot, "node_modules/vitest/vitest.mjs"),
      "run",
      "packages/continuity/tests",
    ],
    cwd: input.repositoryRoot,
    signal: input.signal,
  });
  return {
    resultSha256: canonicalRecordSha256({
      exitStatus: 0,
      kind: "agng.continuity.allowlisted-task-result.v1",
      sourceSnapshotSha256: input.sourceSnapshotSha256,
      stderrSha256: sha256Hex(result.stderr),
      stdoutSha256: sha256Hex(result.stdout),
      taskId: input.taskId,
    }),
  };
}

const DEFAULT_LIFECYCLE_DEPENDENCIES: ContinuityLifecycleDependencies = Object.freeze({
  ...DEFAULT_AUDIT_DEPENDENCIES,
  prepareVerifier: prepareRepositoryBoundExactProcessVerifier,
  startCoordinator: startPrivateCoordinator,
  heartbeatCoordinator: heartbeatPrivateCoordinator,
  pauseCoordinator: pausePrivateCoordinator,
  completeCoordinator: completePrivateCoordinator,
  writeCheckpoint: writePrivateCheckpoint,
  writeCapsule: writePrivateCapsule,
  writeRecoveryReceipt: writePrivateRecoveryReceipt,
  now: () => new Date().toISOString(),
  runTask: runDefaultContinuityTask,
  heartbeatIntervalMilliseconds: 4_000,
  heartbeatDeadlineMilliseconds: 5_000,
  taskTimeoutMilliseconds: 120_000,
  nodeVersion: process.versions.node,
});

export interface ContinuityLifecycleResult {
  readonly kind: "agng.continuity.lifecycle-result.v1";
  readonly schemaVersion: 1;
  readonly operation: "checkpoint" | "run";
  readonly projectId: string;
  readonly runId: string;
  readonly eventId: string;
  readonly generation: number;
  readonly triggerClass: TriggerClass;
  readonly mode: "PLANNED_PAUSE" | "RECOVER_EXECUTE";
  readonly leaseStatus: "PLANNED_PAUSE" | "COMPLETE";
  readonly checkpointSha256: string;
  readonly capsuleSha256: string;
  readonly receiptSha256: string;
  readonly adoptedExistingGeneration: boolean;
  readonly idempotentReplay: boolean;
  readonly containedAffectedLaneBlockers: readonly string[];
  readonly nextSafeActionId: string;
  readonly externalMutation: false;
}

function assertRefreshedSnapshot(before: ContinuityAuditReport, after: RepositorySnapshot): void {
  if (
    before.projectId !== after.project.projectId ||
    before.repository.sourceSnapshotSha256 !== after.sourceSnapshotSha256 ||
    before.repository.head !== after.head ||
    before.repository.tree !== after.tree ||
    before.repository.branch !== after.branch ||
    !repositoryIsUnique(after)
  ) {
    fail(
      "REPOSITORY_CHANGED_DURING_OPERATION",
      "The repository changed between read-only audit and coordinator acquisition",
    );
  }
}

function deterministicCheckpointId(eventId: string, generation: number, mode: string): string {
  return uuidV4FromDigest(
    canonicalRecordSha256({ eventId, generation, kind: "CHECKPOINT_ID", mode }),
  );
}

function commandIdentity(request: ContinuityRequest): string {
  return canonicalRecordSha256({
    acceptedPublicCheckpointSha256: request.acceptedPublicCheckpointSha256,
    acceptedRelocationReceiptSha256: request.acceptedRelocationReceiptSha256,
    objectiveId: request.objectiveId,
    occurrenceId: request.occurrenceId,
    operation: request.operation,
    triggerClass: request.triggerClass,
    triggerReason: request.triggerReason,
  });
}

function buildCheckpoint(input: {
  readonly request: ContinuityRequest;
  readonly audit: ContinuityAuditReport;
  readonly snapshot: RepositorySnapshot;
  readonly publicCheckpoint: PublicCheckpointRead;
  readonly publicRelocation: PublicRelocationRead;
  readonly started: StartedPrivateCoordinator;
  readonly createdAt: string;
  readonly mode: "PLANNED_PAUSE" | "RECOVER_EXECUTE";
  readonly priorCheckpointSha256: string | null;
  readonly reconstruction: boolean;
  readonly additionalCriticalBlockers?: readonly string[];
}): RunCheckpoint {
  const generation = input.started.lease.value.generation;
  const publicEvidence = input.publicCheckpoint.sha256;
  const relocationEvidence = input.publicRelocation.sha256;
  const unresolvedWriteControls = [
    "DATABASE_RECONCILIATION_REQUIRED",
    "QUEUE_RECONCILIATION_REQUIRED",
    "RELEASE_RECONCILIATION_REQUIRED",
    "PROVIDER_RECONCILIATION_REQUIRED",
    "PROCESS_RECONCILIATION_REQUIRED",
    "BLOCKCHAIN_RECONCILIATION_REQUIRED",
  ];
  const openCriticalBlockers = uniqueSorted([
    ...input.publicCheckpoint.checkpoint.criticalBlockers,
    ...unresolvedWriteControls,
    ...(input.additionalCriticalBlockers ?? []),
  ]);
  return RunCheckpointSchema.parse({
    kind: "agng.continuity.checkpoint.v1",
    schemaVersion: 1,
    canonicalSerialization: "agng.sorted-key-json.exact-lf.v1",
    digestAlgorithm: "sha256",
    projectId: input.snapshot.project.projectId,
    checkpointId: deterministicCheckpointId(
      input.started.lease.value.eventId,
      generation,
      input.mode,
    ),
    recoveryRunId: input.started.lease.value.runId,
    recoveryGeneration: generation,
    createdAt: input.createdAt,
    triggerClass: input.request.triggerClass,
    mode: input.mode,
    repository: {
      rootIdentity: input.snapshot.rootIdentity,
      priorRootIdentity: null,
      head: input.snapshot.head,
      tree: input.snapshot.tree,
      branch: input.snapshot.branch,
      dirtyStateSha256: input.snapshot.dirtyStateSha256,
      lockfileSha256: input.snapshot.lockfileSha256,
      buildIdentitySha256: input.snapshot.buildIdentitySha256,
    },
    worktrees: input.snapshot.worktrees.map((worktree) => ({
      rootIdentity: worktree.rootIdentity,
      head: worktree.head,
      branch: worktree.branch,
      dirtyStateSha256: worktree.dirtyStateSha256,
    })),
    objective: input.request.objectiveId,
    ethos: "FASTEST_SAFE_PATH_TO_NEXT_LIVE_CHECKPOINT",
    acceptedMilestones: input.publicCheckpoint.checkpoint.highestAcceptedCheckpoints,
    activeReleaseCandidate: null,
    runtimeStateRefs: [publicEvidence],
    writeControlReconciliations: [
      { control: "DATABASE", status: "RECONCILIATION_REQUIRED", evidenceRef: publicEvidence },
      { control: "QUEUE", status: "RECONCILIATION_REQUIRED", evidenceRef: publicEvidence },
      { control: "RELEASE", status: "RECONCILIATION_REQUIRED", evidenceRef: publicEvidence },
      { control: "PROVIDER", status: "RECONCILIATION_REQUIRED", evidenceRef: publicEvidence },
      { control: "PROCESS", status: "RECONCILIATION_REQUIRED", evidenceRef: publicEvidence },
      { control: "BLOCKCHAIN", status: "RECONCILIATION_REQUIRED", evidenceRef: publicEvidence },
    ],
    migrationEvidenceRefs: [relocationEvidence],
    backupEvidenceRefs: [relocationEvidence],
    rollbackEvidenceRefs: [publicEvidence],
    providerEvidenceRefs: [publicEvidence],
    bridgeEvidenceRefs: [publicEvidence],
    blockchainEvidenceRefs: [publicEvidence],
    taskRecordSha256s: [],
    testEvidenceSha256s: [],
    openCriticalBlockers,
    noncriticalBacklogDigest: canonicalRecordSha256([
      "OPTIONAL_SESSIONSTART_OR_SKILL",
      "EXTENDED_RECOVERY_CONVENIENCE",
    ]),
    nextSafeActions: input.reconstruction
      ? ["RESUME_EXACT_RECONSTRUCTED_EVENT", "COMPLETE_FOCUSED_CONTINUITY_VALIDATION"]
      : ["RESUME_ALLOWLISTED_REVERSIBLE_LOCAL_OBJECTIVE", "KEEP_AFFECTED_LANES_CONTAINED"],
    acceptedDecisionIds: ["ICLOUD_DESKTOP_DECOUPLING_ACCEPTED"],
    deferredTaskIds: ["PROOF_OF_RESONANCE"],
    previousRecordSha256: input.priorCheckpointSha256,
  });
}

function buildCapsule(input: {
  readonly request: ContinuityRequest;
  readonly audit: ContinuityAuditReport;
  readonly checkpoint: RunCheckpoint;
  readonly checkpointSha256: string;
  readonly eventId: string;
  readonly createdAt: string;
  readonly priorCapsuleSha256: string | null;
  readonly reconstruction: boolean;
}): RecoveryCapsule {
  const p0: string[] = [];
  const p1 = [...input.checkpoint.openCriticalBlockers];
  const commandSha256 = commandIdentity(input.request);
  return RecoveryCapsuleSchema.parse({
    kind: "agng.continuity.recovery-capsule.v1",
    schemaVersion: 1,
    canonicalSerialization: "agng.sorted-key-json.exact-lf.v1",
    digestAlgorithm: "sha256",
    projectId: input.checkpoint.projectId,
    recoveryRunId: input.checkpoint.recoveryRunId,
    recoveryGeneration: input.checkpoint.recoveryGeneration,
    eventId: input.eventId,
    triggerClass: input.request.triggerClass,
    mode: input.checkpoint.mode,
    checkpointSha256: input.checkpointSha256,
    taskRecordSha256s: [],
    testEvidenceSha256s: [],
    processRestartEvidenceRefs: [],
    externalOperationIds: [],
    migrationEvidenceRefs: input.checkpoint.migrationEvidenceRefs,
    chainEvidenceRefs: input.checkpoint.blockchainEvidenceRefs,
    canonicalRootStatus: "VERIFIED",
    invalidatedEvidenceCount: input.audit.invalidatedEvidenceCount,
    criticalTaskIds: uniqueSorted([...p0, ...p1]),
    blockerTaskIds: {
      p0,
      p1,
      p2: ["OPTIONAL_SESSIONSTART_OR_SKILL"],
      p3: [],
    },
    deferredDecisionIds: ["PROOF_OF_RESONANCE"],
    safeToRerunCommandSha256s: [commandSha256],
    reconciliationRequiredCommandSha256s: [],
    highestAcceptedMilestoneId: input.checkpoint.acceptedMilestones.local,
    exactNextActions: input.checkpoint.nextSafeActions,
    createdAt: input.createdAt,
    previousRecordSha256: input.priorCapsuleSha256,
  });
}

function buildReceipt(input: {
  readonly request: ContinuityRequest;
  readonly audit: ContinuityAuditReport;
  readonly snapshot: RepositorySnapshot;
  readonly checkpoint: RunCheckpoint;
  readonly checkpointSha256: string;
  readonly eventId: string;
  readonly occurredAt: string;
  readonly priorReceiptSha256: string | null;
  readonly reconstruction: boolean;
  readonly finalLeaseStatus?: "PLANNED_PAUSE" | "COMPLETE";
  readonly taskResultSha256?: string | null;
}): RecoveryReceipt {
  const criticalBlockers = uniqueSorted(input.checkpoint.openCriticalBlockers);
  return RecoveryReceiptSchema.parse({
    kind: "agng.continuity.recovery-receipt.v1",
    schemaVersion: 1,
    canonicalSerialization: "agng.sorted-key-json.exact-lf.v1",
    digestAlgorithm: "sha256",
    projectId: input.snapshot.project.projectId,
    recoveryRunId: input.checkpoint.recoveryRunId,
    recoveryGeneration: input.checkpoint.recoveryGeneration,
    eventId: input.eventId,
    triggerClass: input.request.triggerClass,
    triggerReason: input.request.triggerReason,
    currentMode: input.checkpoint.mode,
    baselineCheckpointSha256: input.checkpointSha256,
    canonicalRootIdentity: input.snapshot.rootIdentity,
    pathEffects: input.reconstruction ? ["PRIVATE_CONTINUITY_STATE_RECONSTRUCTED"] : [],
    processActions: [
      input.request.operation === "checkpoint"
        ? "COORDINATOR_PLANNED_PAUSE"
        : input.finalLeaseStatus === "PLANNED_PAUSE"
          ? "ALLOWLISTED_TASK_FAILED_COORDINATOR_PLANNED_PAUSE"
          : "ALLOWLISTED_TASK_COMPLETED_BEFORE_COORDINATOR_COMPLETE",
    ],
    tasksReused: [],
    tasksResumed:
      input.request.operation === "run" && input.request.objectiveId
        ? [input.request.objectiveId]
        : [],
    tasksSuperseded: [],
    tasksDeferred: ["PROOF_OF_RESONANCE"],
    logicalAgentRolesActivated: ["CONTINUITY_COORDINATOR"],
    evidenceReused: uniqueSorted([
      ...(input.audit.publicState.relocationReceiptSha256
        ? [input.audit.publicState.relocationReceiptSha256]
        : []),
      ...(input.audit.publicState.checkpointSha256
        ? [input.audit.publicState.checkpointSha256]
        : []),
    ]),
    evidenceRerun: input.taskResultSha256 ? [input.taskResultSha256] : [],
    criticalBlockers,
    noncriticalBacklogDigest: input.checkpoint.noncriticalBacklogDigest,
    currentMilestoneId: input.request.objectiveId,
    nextAutomaticAction: input.reconstruction
      ? "RESUME_EXACT_RECONSTRUCTED_EVENT"
      : criticalBlockers.length > 0
        ? "RECONCILE_REMAINING_WRITE_CONTROLS_BEFORE_AFFECTED_LANE_MUTATION"
        : "CONTINUE_ALLOWLISTED_REVERSIBLE_LOCAL_OBJECTIVE_UNDER_NEW_FENCE",
    exactOwnerAction: null,
    mutationAuthority: "NONE_FROM_RECOVERY_TRIGGER",
    status:
      input.request.operation === "checkpoint" || input.finalLeaseStatus === "PLANNED_PAUSE"
        ? "PLANNED_PAUSE_RECORDED"
        : criticalBlockers.length > 0
          ? "LOCAL_ROOT_VERIFIED_AFFECTED_LANE_BLOCKED"
          : "RECOVERED_CONTINUING",
    occurredAt: input.occurredAt,
    previousRecordSha256: input.priorReceiptSha256,
  });
}

async function refreshAcceptedPublicState(
  snapshot: RepositorySnapshot,
  dependencies: ContinuityLifecycleDependencies,
): Promise<{
  readonly relocation: PublicRelocationRead;
  readonly checkpoint: PublicCheckpointRead;
}> {
  const relocation = (await dependencies.readPublicRelocationReceipt(snapshot)) as
    | PublicRelocationRead
    | undefined;
  if (!relocation) {
    return fail("RECOVERY_EXECUTE_GATES_BLOCKED", "The accepted relocation receipt is unavailable");
  }
  const checkpoint = await dependencies.readPublicCheckpoint(snapshot, relocation);
  return { relocation, checkpoint };
}

async function finalizeAfterFailure(
  stateRoot: string,
  started: StartedPrivateCoordinator,
  objectiveId: ContinuityObjectiveId,
  dependencies: ContinuityLifecycleDependencies,
): Promise<void> {
  try {
    await dependencies.completeCoordinator(stateRoot, started.authority, objectiveId);
  } catch (closeError) {
    const state = await dependencies.inspectPrivateState(stateRoot).catch(() => undefined);
    if (
      state?.lease?.value.generation === started.lease.value.generation &&
      state.lease.value.status !== "RUNNING"
    ) {
      return;
    }
    throw new AggregateError(
      [closeError],
      "The continuity coordinator could not be closed after a failed lifecycle operation",
    );
  }
}

function resultFromRecords(input: {
  readonly operation: "checkpoint" | "run";
  readonly request: ContinuityRequest;
  readonly started: StartedPrivateCoordinator;
  readonly checkpointSha256: string;
  readonly capsuleSha256: string;
  readonly receiptSha256: string;
  readonly leaseStatus: "PLANNED_PAUSE" | "COMPLETE";
  readonly affectedLaneBlockers: readonly string[];
  readonly idempotentReplay: boolean;
}): ContinuityLifecycleResult {
  return Object.freeze({
    kind: "agng.continuity.lifecycle-result.v1",
    schemaVersion: 1,
    operation: input.operation,
    projectId: input.started.lease.value.projectId,
    runId: input.started.lease.value.runId,
    eventId: input.started.lease.value.eventId,
    generation: input.started.lease.value.generation,
    triggerClass: input.request.triggerClass,
    mode: input.operation === "checkpoint" ? "PLANNED_PAUSE" : "RECOVER_EXECUTE",
    leaseStatus: input.leaseStatus,
    checkpointSha256: input.checkpointSha256,
    capsuleSha256: input.capsuleSha256,
    receiptSha256: input.receiptSha256,
    adoptedExistingGeneration: input.started.adoptedExistingGeneration,
    idempotentReplay: input.idempotentReplay,
    containedAffectedLaneBlockers: [...input.affectedLaneBlockers],
    nextSafeActionId:
      input.operation === "checkpoint"
        ? "HOLD_UNTIL_EXPLICIT_RESUME"
        : "ALLOWLISTED_TASK_COMPLETED_UNDER_FENCE",
    externalMutation: false,
  });
}

function existingResult(
  request: ContinuityRequest,
  audit: ContinuityAuditReport,
  expectedLeaseStatus: "PLANNED_PAUSE" | "COMPLETE",
): ContinuityLifecycleResult {
  if (
    (request.operation !== "checkpoint" && request.operation !== "run") ||
    request.objectiveId === null ||
    !audit.proposedEventIdentity ||
    !audit.privateState.runId ||
    !audit.privateState.eventId ||
    audit.privateState.generation === null ||
    !audit.privateState.checkpointSha256 ||
    !audit.privateState.capsuleSha256 ||
    !audit.privateState.receiptSha256 ||
    audit.privateState.leaseStatus !== expectedLeaseStatus ||
    audit.privateState.eventId !== audit.proposedEventIdentity.eventId ||
    audit.privateState.runId !== audit.proposedEventIdentity.runId ||
    audit.privateState.triggerClass !== request.triggerClass ||
    audit.privateState.checkpointObjective !== request.objectiveId ||
    audit.privateState.checkpointMode !==
      (request.operation === "checkpoint" ? "PLANNED_PAUSE" : "RECOVER_EXECUTE") ||
    audit.privateState.capsuleGeneration !== audit.privateState.generation ||
    audit.privateState.receiptGeneration !== audit.privateState.generation
  ) {
    return fail("EVENT_MISMATCH", "The existing event is not a complete idempotent result");
  }
  return Object.freeze({
    kind: "agng.continuity.lifecycle-result.v1",
    schemaVersion: 1,
    operation: request.operation,
    projectId: audit.projectId,
    runId: audit.privateState.runId,
    eventId: audit.privateState.eventId,
    generation: audit.privateState.generation,
    triggerClass: request.triggerClass,
    mode: request.operation === "checkpoint" ? "PLANNED_PAUSE" : "RECOVER_EXECUTE",
    leaseStatus: audit.privateState.leaseStatus,
    checkpointSha256: audit.privateState.checkpointSha256,
    capsuleSha256: audit.privateState.capsuleSha256,
    receiptSha256: audit.privateState.receiptSha256,
    adoptedExistingGeneration: true,
    idempotentReplay: true,
    containedAffectedLaneBlockers: [...audit.publicState.affectedLaneBlockers],
    nextSafeActionId:
      request.operation === "checkpoint"
        ? "HOLD_UNTIL_EXPLICIT_RESUME"
        : "ACQUIRE_NEW_FENCE_FOR_ALLOWLISTED_LOCAL_TASK",
    externalMutation: false,
  });
}

export async function checkpointContinuity(
  requestInput: ContinuityRequest,
  dependencies: ContinuityLifecycleDependencies = DEFAULT_LIFECYCLE_DEPENDENCIES,
): Promise<ContinuityLifecycleResult> {
  const request = validateContinuityRequest(requestInput);
  if (request.operation !== "checkpoint" || request.objectiveId === null) {
    return fail("INVALID_REQUEST", "Checkpoint requires its dedicated operation and objective ID");
  }
  const audit = await auditContinuity(request, dependencies);
  const reconstruction = audit.classification === "PLANNED_PAUSE_UNCLEAN_CHECKPOINT";
  if (reconstruction && request.objectiveId !== "RECOVERY_STATE_RECONSTRUCTION") {
    return fail(
      "PRIVATE_STATE_RECONSTRUCTION_REQUIRED",
      "Missing private continuity state may only bootstrap an explicit reconstruction checkpoint",
    );
  }
  if (
    reconstruction &&
    (request.acceptedRelocationReceiptSha256 === null ||
      request.acceptedPublicCheckpointSha256 === null ||
      request.acceptedRelocationReceiptSha256 !== audit.publicState.relocationReceiptSha256 ||
      request.acceptedPublicCheckpointSha256 !== audit.publicState.checkpointSha256)
  ) {
    return fail(
      "BOOTSTRAP_TRUST_ANCHOR_MISMATCH",
      "Explicit reconstruction trust anchors do not match the exact public records",
    );
  }
  if (
    !reconstruction &&
    (request.acceptedRelocationReceiptSha256 !== null ||
      request.acceptedPublicCheckpointSha256 !== null)
  ) {
    return fail(
      "INVALID_REQUEST",
      "An adopted private registry path forbids reconstruction trust-anchor inputs",
    );
  }
  if (
    !reconstruction &&
    audit.classification !== "RECOVER_READ_ONLY_COMPLETE" &&
    !(
      audit.classification === "BLOCKED_CRITICAL" &&
      audit.continuityBlockers.length === 1 &&
      audit.continuityBlockers[0] === "PRIVATE_COORDINATOR_LEASE_MISSING" &&
      audit.privateState.registryStatus === "MATCH"
    )
  ) {
    return fail("RECOVERY_EXECUTE_GATES_BLOCKED", "Checkpoint continuity gates are blocked");
  }
  if (!audit.proposedEventIdentity) {
    return fail("EVENT_MISMATCH", "Checkpoint event identity could not be derived");
  }
  if (
    audit.privateState.eventId === audit.proposedEventIdentity.eventId &&
    audit.privateState.runId === audit.proposedEventIdentity.runId &&
    audit.privateState.leaseStatus === "PLANNED_PAUSE" &&
    audit.privateState.triggerClass === request.triggerClass &&
    audit.privateState.checkpointObjective === request.objectiveId &&
    audit.privateState.checkpointMode === "PLANNED_PAUSE" &&
    audit.privateState.capsuleGeneration === audit.privateState.generation &&
    audit.privateState.receiptGeneration === audit.privateState.generation
  ) {
    return existingResult(request, audit, "PLANNED_PAUSE");
  }

  assertNode24Runtime(dependencies.nodeVersion);
  const verifier = await dependencies.prepareVerifier();
  const snapshot = await dependencies.resolveRepositorySnapshot({
    startDirectory: process.cwd(),
    logicalPwd: process.cwd(),
  });
  assertRefreshedSnapshot(audit, snapshot);
  const publicState = await refreshAcceptedPublicState(snapshot, dependencies);
  if (
    publicState.relocation.sha256 !== audit.publicState.relocationReceiptSha256 ||
    publicState.checkpoint.sha256 !== audit.publicState.checkpointSha256
  ) {
    return fail("REPOSITORY_CHANGED_DURING_OPERATION", "Accepted public state changed after audit");
  }
  const stateRoot = dependencies.defaultPrivateStateRoot(snapshot.project.projectId);
  let started: StartedPrivateCoordinator | undefined;
  let finalized = false;
  try {
    started = await dependencies.startCoordinator(stateRoot, {
      snapshot,
      runId: audit.proposedEventIdentity.runId,
      eventId: audit.proposedEventIdentity.eventId,
      triggerClass: request.triggerClass,
      currentMilestoneId: request.objectiveId,
      registryOrigin: reconstruction
        ? "RECONSTRUCTED_AFTER_MISSING_REFERENCED_STATE"
        : "INITIAL_BOOTSTRAP",
      acceptedRelocationReceiptSha256: publicState.relocation.sha256,
      allowTakeover: audit.privateState.exists,
      verifier,
    });
    if (
      started.lease.value.runId !== audit.proposedEventIdentity.runId ||
      started.lease.value.eventId !== audit.proposedEventIdentity.eventId ||
      started.lease.value.triggerClass !== request.triggerClass
    ) {
      return fail("EVENT_MISMATCH", "The coordinator did not bind the requested checkpoint event");
    }
    await dependencies.heartbeatCoordinator(stateRoot, started.authority, request.objectiveId);
    const createdAt = dependencies.now();
    const checkpoint = buildCheckpoint({
      request,
      audit,
      snapshot,
      publicCheckpoint: publicState.checkpoint,
      publicRelocation: publicState.relocation,
      started,
      createdAt,
      mode: "PLANNED_PAUSE",
      priorCheckpointSha256: audit.privateState.checkpointSha256,
      reconstruction,
    });
    const checkpointRecord = await dependencies.writeCheckpoint(stateRoot, checkpoint);
    const capsule = buildCapsule({
      request,
      audit,
      checkpoint,
      checkpointSha256: checkpointRecord.sha256,
      eventId: started.lease.value.eventId,
      createdAt: dependencies.now(),
      priorCapsuleSha256: audit.privateState.capsuleSha256,
      reconstruction,
    });
    const capsuleRecord = await dependencies.writeCapsule(
      stateRoot,
      started.lease.value.eventId,
      capsule,
      started.authority,
    );
    const receipt = buildReceipt({
      request,
      audit,
      snapshot,
      checkpoint,
      checkpointSha256: checkpointRecord.sha256,
      eventId: started.lease.value.eventId,
      occurredAt: dependencies.now(),
      priorReceiptSha256: audit.privateState.receiptSha256,
      reconstruction,
    });
    const receiptRecord = await dependencies.writeRecoveryReceipt(
      stateRoot,
      started.lease.value.eventId,
      receipt,
      started.authority,
    );
    await dependencies.pauseCoordinator(stateRoot, started.authority, request.objectiveId);
    finalized = true;
    return resultFromRecords({
      operation: "checkpoint",
      request,
      started,
      checkpointSha256: checkpointRecord.sha256,
      capsuleSha256: capsuleRecord.sha256,
      receiptSha256: receiptRecord.sha256,
      leaseStatus: "PLANNED_PAUSE",
      affectedLaneBlockers: audit.publicState.affectedLaneBlockers,
      idempotentReplay: false,
    });
  } catch (error) {
    if (started && !finalized) {
      try {
        await finalizeAfterFailure(stateRoot, started, request.objectiveId, dependencies);
      } catch (closeError) {
        throw new AggregateError(
          [error, closeError],
          "Checkpoint failed and coordinator finalization also failed",
        );
      }
    }
    throw error;
  }
}

function resumeObjectiveIsCurrentlySafe(objectiveId: ContinuityObjectiveId): boolean {
  return (CONTINUITY_RUN_TASK_IDS as readonly string[]).includes(objectiveId);
}

export interface ContinuityResumeValidationResult {
  readonly kind: "agng.continuity.resume-validation.v1";
  readonly schemaVersion: 1;
  readonly operation: "resume";
  readonly projectId: string;
  readonly eventId: string;
  readonly runId: string;
  readonly objectiveId: ContinuityRunTaskId;
  readonly currentLeaseStatus: ContinuityAuditReport["privateState"]["leaseStatus"];
  readonly validationStatus: "READY_FOR_SUPERVISED_RUN" | "EVENT_ALREADY_COMPLETE";
  readonly nextSafeActionId: "RUN_ALLOWLISTED_TASK_UNDER_LIVE_COORDINATOR" | "NONE";
  readonly externalMutation: false;
}

function assertRecoverableRunState(
  request: ContinuityRequest,
  audit: ContinuityAuditReport,
): { readonly sameEvent: boolean; readonly alreadyComplete: boolean } {
  if (!audit.proposedEventIdentity) {
    return fail("EVENT_MISMATCH", "A supervised event identity could not be derived");
  }
  if (
    !audit.privateState.exists ||
    audit.privateState.recordReadState !== "DETERMINATE" ||
    audit.privateState.registryStatus !== "MATCH" ||
    audit.privateState.mutationClaimStatus !== "ABSENT"
  ) {
    return fail("PRIVATE_STATE_INDETERMINATE", "Private continuity state is not safely adoptable");
  }
  const sameEvent =
    audit.privateState.eventId === audit.proposedEventIdentity.eventId &&
    audit.privateState.runId === audit.proposedEventIdentity.runId;
  const alreadyComplete =
    sameEvent &&
    audit.privateState.leaseStatus === "COMPLETE" &&
    audit.privateState.triggerClass === request.triggerClass &&
    audit.privateState.checkpointObjective === request.objectiveId &&
    audit.privateState.checkpointMode === "RECOVER_EXECUTE" &&
    audit.privateState.capsuleGeneration === audit.privateState.generation &&
    audit.privateState.receiptGeneration === audit.privateState.generation;
  if (alreadyComplete) return { sameEvent, alreadyComplete };

  if (audit.continuityBlockers.length > 0) {
    return fail(
      "RECOVERY_EXECUTE_GATES_BLOCKED",
      "Continuity blockers prevent supervised execution",
    );
  }
  if (request.triggerClass === "PLANNED_PAUSE_RESUME") {
    if (
      !sameEvent ||
      audit.privateState.leaseStatus !== "PLANNED_PAUSE" ||
      (audit.privateState.triggerClass !== "PLANNED_PAUSE_CHECKPOINT" &&
        audit.privateState.triggerClass !== "PLANNED_PAUSE_RESUME") ||
      !audit.privateState.checkpointSha256 ||
      audit.privateState.checkpointObjective !== request.objectiveId ||
      audit.privateState.checkpointMode !== "PLANNED_PAUSE" ||
      audit.privateState.capsuleGeneration !== audit.privateState.generation ||
      audit.privateState.receiptGeneration !== audit.privateState.generation
    ) {
      return fail(
        "EVENT_MISMATCH",
        "Planned resume does not bind the exact paused event and source",
      );
    }
  } else if (audit.privateState.leaseStatus !== "RUNNING") {
    return fail(
      "EVENT_MISMATCH",
      "Unexpected recovery requires the exact stale running lease for takeover",
    );
  }
  return { sameEvent, alreadyComplete };
}

export async function resumeContinuity(
  requestInput: ContinuityRequest,
  dependencies: ContinuityAuditDependencies = DEFAULT_AUDIT_DEPENDENCIES,
): Promise<ContinuityResumeValidationResult> {
  const request = validateContinuityRequest(requestInput);
  if (request.operation !== "resume" || request.objectiveId === null) {
    return fail("INVALID_REQUEST", "Resume requires its dedicated operation and objective ID");
  }
  if (!resumeObjectiveIsCurrentlySafe(request.objectiveId)) {
    return fail(
      "OBJECTIVE_REQUIRES_ADDITIONAL_GATES",
      "The requested objective requires gates outside the minimum continuity lifecycle",
    );
  }
  const audit = await auditContinuity(request, dependencies);
  if (audit.classification === "PLANNED_PAUSE_UNCLEAN_CHECKPOINT") {
    return fail(
      "PRIVATE_STATE_RECONSTRUCTION_REQUIRED",
      "Resume cannot bootstrap missing private continuity history",
    );
  }
  const state = assertRecoverableRunState(request, audit);
  const identity = audit.proposedEventIdentity;
  if (!identity) return fail("EVENT_MISMATCH", "Resume event identity could not be derived");
  return Object.freeze({
    kind: "agng.continuity.resume-validation.v1",
    schemaVersion: 1,
    operation: "resume",
    projectId: audit.projectId,
    eventId: identity.eventId,
    runId: identity.runId,
    objectiveId: request.objectiveId as ContinuityRunTaskId,
    currentLeaseStatus: audit.privateState.leaseStatus,
    validationStatus: state.alreadyComplete ? "EVENT_ALREADY_COMPLETE" : "READY_FOR_SUPERVISED_RUN",
    nextSafeActionId: state.alreadyComplete
      ? "NONE"
      : "RUN_ALLOWLISTED_TASK_UNDER_LIVE_COORDINATOR",
    externalMutation: false,
  });
}

async function executeTaskWithSerializedHeartbeats(input: {
  readonly taskId: ContinuityRunTaskId;
  readonly stateRoot: string;
  readonly started: StartedPrivateCoordinator;
  readonly snapshot: RepositorySnapshot;
  readonly publicCheckpointSha256: string;
  readonly dependencies: ContinuityLifecycleDependencies;
}): Promise<ContinuityTaskExecutionResult> {
  const interval = input.dependencies.heartbeatIntervalMilliseconds;
  const heartbeatDeadline = input.dependencies.heartbeatDeadlineMilliseconds;
  const timeout = input.dependencies.taskTimeoutMilliseconds;
  if (!Number.isInteger(interval) || interval <= 0 || interval > 5_000) {
    return fail(
      "INVALID_REQUEST",
      "Heartbeat cadence must be an integer no greater than five seconds",
    );
  }
  if (
    !Number.isInteger(heartbeatDeadline) ||
    heartbeatDeadline < interval ||
    heartbeatDeadline > 5_000
  ) {
    return fail(
      "INVALID_REQUEST",
      "Heartbeat deadline must contain the cadence within five seconds",
    );
  }
  if (!Number.isInteger(timeout) || timeout <= interval) {
    return fail("INVALID_REQUEST", "The supervised task timeout must exceed its heartbeat cadence");
  }

  const controller = new AbortController();
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let heartbeatFailure: unknown;
  let lastHeartbeatAt = Date.now();
  let activeHeartbeat: Promise<void> = Promise.resolve();

  const scheduleHeartbeat = (): void => {
    if (stopped) return;
    timer = setTimeout(() => {
      if (stopped) return;
      activeHeartbeat = input.dependencies
        .heartbeatCoordinator(input.stateRoot, input.started.authority, input.taskId)
        .then(() => {
          const completedAt = Date.now();
          if (completedAt - lastHeartbeatAt > heartbeatDeadline) {
            heartbeatFailure = new ContinuityLifecycleError(
              "TASK_EXECUTION_FAILED",
              "The supervised task missed its maximum heartbeat cadence",
            );
            controller.abort();
            return;
          }
          lastHeartbeatAt = completedAt;
          scheduleHeartbeat();
        })
        .catch((error: unknown) => {
          heartbeatFailure = error;
          controller.abort();
        });
    }, interval);
  };

  const timeoutTimer = setTimeout(() => controller.abort(), timeout);
  scheduleHeartbeat();
  let result: ContinuityTaskExecutionResult | undefined;
  let taskFailure: unknown;
  try {
    result = await input.dependencies.runTask({
      taskId: input.taskId,
      repositoryRoot: input.snapshot.root,
      sourceSnapshotSha256: input.snapshot.sourceSnapshotSha256,
      publicCheckpointSha256: input.publicCheckpointSha256,
      signal: controller.signal,
    });
  } catch (error) {
    taskFailure = error;
  } finally {
    stopped = true;
    clearTimeout(timeoutTimer);
    if (timer) clearTimeout(timer);
    await activeHeartbeat.catch(() => undefined);
  }
  if (heartbeatFailure) {
    if (heartbeatFailure instanceof Error) throw heartbeatFailure;
    throw new Error("The supervised continuity heartbeat failed", { cause: heartbeatFailure });
  }
  if (controller.signal.aborted && !taskFailure) {
    return fail("TASK_EXECUTION_FAILED", "The bounded continuity task exceeded its deadline");
  }
  if (taskFailure) {
    if (taskFailure instanceof Error) throw taskFailure;
    throw new Error("The supervised continuity task failed", { cause: taskFailure });
  }
  if (!result) return fail("TASK_EXECUTION_FAILED", "The allowlisted task produced no result");
  return Object.freeze({ resultSha256: Sha256Schema.parse(result.resultSha256) });
}

async function writeRunGenerationRecords(input: {
  readonly request: ContinuityRequest;
  readonly audit: ContinuityAuditReport;
  readonly snapshot: RepositorySnapshot;
  readonly publicState: {
    readonly relocation: PublicRelocationRead;
    readonly checkpoint: PublicCheckpointRead;
  };
  readonly stateRoot: string;
  readonly started: StartedPrivateCoordinator;
  readonly sameEvent: boolean;
  readonly mode: "PLANNED_PAUSE" | "RECOVER_EXECUTE";
  readonly taskResultSha256: string | null;
  readonly taskFailed: boolean;
  readonly dependencies: ContinuityLifecycleDependencies;
}): Promise<{
  readonly checkpointSha256: string;
  readonly capsuleSha256: string;
  readonly receiptSha256: string;
}> {
  const checkpoint = buildCheckpoint({
    request: input.request,
    audit: input.audit,
    snapshot: input.snapshot,
    publicCheckpoint: input.publicState.checkpoint,
    publicRelocation: input.publicState.relocation,
    started: input.started,
    createdAt: input.dependencies.now(),
    mode: input.mode,
    priorCheckpointSha256: input.audit.privateState.checkpointSha256,
    reconstruction: false,
    additionalCriticalBlockers: input.taskFailed ? ["ALLOWLISTED_TASK_FAILED"] : [],
  });
  const checkpointRecord = await input.dependencies.writeCheckpoint(input.stateRoot, checkpoint);
  const capsule = buildCapsule({
    request: input.request,
    audit: input.audit,
    checkpoint,
    checkpointSha256: checkpointRecord.sha256,
    eventId: input.started.lease.value.eventId,
    createdAt: input.dependencies.now(),
    priorCapsuleSha256: input.sameEvent ? input.audit.privateState.capsuleSha256 : null,
    reconstruction: false,
  });
  const capsuleRecord = await input.dependencies.writeCapsule(
    input.stateRoot,
    input.started.lease.value.eventId,
    capsule,
    input.started.authority,
  );
  const receipt = buildReceipt({
    request: input.request,
    audit: input.audit,
    snapshot: input.snapshot,
    checkpoint,
    checkpointSha256: checkpointRecord.sha256,
    eventId: input.started.lease.value.eventId,
    occurredAt: input.dependencies.now(),
    priorReceiptSha256: input.sameEvent ? input.audit.privateState.receiptSha256 : null,
    reconstruction: false,
    finalLeaseStatus: input.mode === "PLANNED_PAUSE" ? "PLANNED_PAUSE" : "COMPLETE",
    taskResultSha256: input.taskResultSha256,
  });
  const receiptRecord = await input.dependencies.writeRecoveryReceipt(
    input.stateRoot,
    input.started.lease.value.eventId,
    receipt,
    input.started.authority,
  );
  return {
    checkpointSha256: checkpointRecord.sha256,
    capsuleSha256: capsuleRecord.sha256,
    receiptSha256: receiptRecord.sha256,
  };
}

export async function runContinuityTask(
  requestInput: ContinuityRequest,
  taskIdInput: string,
  dependencies: ContinuityLifecycleDependencies = DEFAULT_LIFECYCLE_DEPENDENCIES,
): Promise<ContinuityLifecycleResult> {
  const request = validateContinuityRequest(requestInput);
  if (request.operation !== "run" || request.objectiveId === null) {
    return fail("INVALID_REQUEST", "Run requires its dedicated operation and objective ID");
  }
  if (!(CONTINUITY_RUN_TASK_IDS as readonly string[]).includes(taskIdInput)) {
    return fail("TASK_NOT_ALLOWLISTED", "The supervised task ID is not allowlisted");
  }
  const taskId = taskIdInput as ContinuityRunTaskId;
  if (request.objectiveId !== taskId) {
    return fail("EVENT_MISMATCH", "The supervised task ID must exactly equal the objective ID");
  }
  assertNode24Runtime(dependencies.nodeVersion);
  const audit = await auditContinuity(request, dependencies);
  if (audit.classification === "PLANNED_PAUSE_UNCLEAN_CHECKPOINT") {
    return fail("PRIVATE_STATE_RECONSTRUCTION_REQUIRED", "Run cannot bootstrap private state");
  }
  const recoveryState = assertRecoverableRunState(request, audit);
  if (recoveryState.alreadyComplete) return existingResult(request, audit, "COMPLETE");
  const identity = audit.proposedEventIdentity;
  if (!identity) return fail("EVENT_MISMATCH", "Run event identity could not be derived");

  const stateRoot = dependencies.defaultPrivateStateRoot(audit.projectId);
  const verifier = await dependencies.prepareVerifier();
  const snapshot = await dependencies.resolveRepositorySnapshot({
    startDirectory: process.cwd(),
    logicalPwd: process.cwd(),
  });
  assertRefreshedSnapshot(audit, snapshot);
  const publicState = await refreshAcceptedPublicState(snapshot, dependencies);
  if (
    publicState.relocation.sha256 !== audit.publicState.relocationReceiptSha256 ||
    publicState.checkpoint.sha256 !== audit.publicState.checkpointSha256
  ) {
    return fail("REPOSITORY_CHANGED_DURING_OPERATION", "Accepted public state changed after audit");
  }

  let started: StartedPrivateCoordinator | undefined;
  let finalized = false;
  try {
    started = await dependencies.startCoordinator(stateRoot, {
      snapshot,
      runId: identity.runId,
      eventId: identity.eventId,
      triggerClass: request.triggerClass,
      currentMilestoneId: request.objectiveId,
      registryOrigin:
        audit.privateState.checkpointObjective === "RECOVERY_STATE_RECONSTRUCTION"
          ? "RECONSTRUCTED_AFTER_MISSING_REFERENCED_STATE"
          : "INITIAL_BOOTSTRAP",
      acceptedRelocationReceiptSha256: publicState.relocation.sha256,
      allowTakeover: true,
      verifier,
    });
    if (
      started.lease.value.runId !== identity.runId ||
      started.lease.value.eventId !== identity.eventId ||
      started.lease.value.triggerClass !== request.triggerClass ||
      started.lease.value.currentMilestoneId !== taskId
    ) {
      return fail("EVENT_MISMATCH", "The coordinator did not bind the supervised task event");
    }
    await dependencies.heartbeatCoordinator(stateRoot, started.authority, taskId);
    let taskResult: ContinuityTaskExecutionResult;
    try {
      taskResult = await executeTaskWithSerializedHeartbeats({
        taskId,
        stateRoot,
        started,
        snapshot,
        publicCheckpointSha256: publicState.checkpoint.sha256,
        dependencies,
      });
    } catch (taskError) {
      await writeRunGenerationRecords({
        request,
        audit,
        snapshot,
        publicState,
        stateRoot,
        started,
        sameEvent: recoveryState.sameEvent,
        mode: "PLANNED_PAUSE",
        taskResultSha256: null,
        taskFailed: true,
        dependencies,
      });
      await dependencies.pauseCoordinator(stateRoot, started.authority, taskId);
      finalized = true;
      throw taskError;
    }
    const records = await writeRunGenerationRecords({
      request,
      audit,
      snapshot,
      publicState,
      stateRoot,
      started,
      sameEvent: recoveryState.sameEvent,
      mode: "RECOVER_EXECUTE",
      taskResultSha256: taskResult.resultSha256,
      taskFailed: false,
      dependencies,
    });
    await dependencies.completeCoordinator(stateRoot, started.authority, taskId);
    finalized = true;
    return resultFromRecords({
      operation: "run",
      request,
      started,
      checkpointSha256: records.checkpointSha256,
      capsuleSha256: records.capsuleSha256,
      receiptSha256: records.receiptSha256,
      leaseStatus: "COMPLETE",
      affectedLaneBlockers: audit.publicState.affectedLaneBlockers,
      idempotentReplay: false,
    });
  } catch (error) {
    if (started && !finalized) {
      try {
        await finalizeAfterFailure(stateRoot, started, request.objectiveId, dependencies);
      } catch (closeError) {
        throw new AggregateError(
          [error, closeError],
          "Supervised run failed and coordinator finalization also failed",
        );
      }
    }
    throw error;
  }
}
