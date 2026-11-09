import { createHash } from "node:crypto";

import { canonicalizeJson, type JsonValue } from "@agng/cloud-contracts";
import { z } from "zod";

import { CONTINUITY_CANONICAL_SERIALIZATION } from "./canonical.js";

export const CONTINUITY_SCHEMA_VERSION = 1 as const;
export const CONTINUITY_DIGEST_ALGORITHM = "sha256" as const;

const CanonicalSerializationSchema = z.literal(CONTINUITY_CANONICAL_SERIALIZATION);

function canonicalSha256(value: JsonValue): string {
  return createHash("sha256")
    .update(`${canonicalizeJson(value)}\n`, "utf8")
    .digest("hex");
}

export const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);
export const UuidSchema = z
  .string()
  .regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u);
export const IsoTimestampSchema = z.string().refine((value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}, "Expected a canonical UTC ISO-8601 timestamp");
export const GitObjectSchema = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u);
export const IdentifierSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9._:-]+$/u);
export const PublicRepositoryPathSchema = z
  .string()
  .min(1)
  .max(1_024)
  .regex(/^[A-Za-z0-9._/@*?{},!+()[\]-]+$/u)
  .refine((value) => {
    if (value.startsWith("/") || value.includes("\\") || value.includes("\0")) return false;
    const components = value.normalize("NFKC").toLocaleLowerCase("en-US").split("/");
    const forbidden = new Set([
      ".env",
      "backups",
      "credentials",
      "data",
      "keys",
      "normalized",
      "private-keys",
      "secrets",
      "var",
      "wallet",
      "wallets",
      "witnesses",
    ]);
    if (components[0] === "state") return false;
    return !components.some(
      (component) =>
        component === "" ||
        component === "." ||
        component === ".." ||
        forbidden.has(component) ||
        (component.startsWith(".env.") && component !== ".env.example"),
    );
  }, "Expected a public repository-relative source path");

export const PublicInputManifestSchema = z
  .object({
    kind: z.literal("agng.continuity.public-input-manifest.v1"),
    schemaVersion: z.literal(CONTINUITY_SCHEMA_VERSION),
    projectId: UuidSchema,
    entries: z
      .array(
        z
          .object({
            path: PublicRepositoryPathSchema,
            class: z.enum(["CONTROL", "DOCUMENTATION", "SOURCE", "TEST"]),
          })
          .strict(),
      )
      .max(32_768),
  })
  .strict()
  .superRefine((value, context) => {
    for (let index = 0; index < value.entries.length; index += 1) {
      const current = value.entries[index];
      const previous = value.entries[index - 1];
      if (previous && current && previous.path >= current.path) {
        context.addIssue({
          code: "custom",
          path: ["entries", index, "path"],
          message: "Public input entries must be unique and bytewise path-sorted",
        });
      }
    }
  });
export type PublicInputManifest = z.infer<typeof PublicInputManifestSchema>;
export const GitBranchReferenceSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9._/-]+$/u)
  .refine(
    (value) =>
      !value.startsWith("/") &&
      !value.endsWith("/") &&
      !value.includes("..") &&
      !value.includes("//") &&
      !value.includes("@{"),
    "Expected a canonical Git branch reference",
  );

export const TriggerClassSchema = z.enum([
  "UNEXPECTED_INTERRUPTION",
  "PLANNED_PAUSE_CHECKPOINT",
  "PLANNED_PAUSE_RESUME",
  "OWNER_PLANNED_ICLOUD_DESKTOP_DECOUPLING",
  "RELEASE_INTERRUPTED_RECONCILE",
  "STATUS_ONLY",
]);
export type TriggerClass = z.infer<typeof TriggerClassSchema>;

export const RecoveryModeSchema = z.enum([
  "RECOVER_READ_ONLY",
  "RECOVER_EXECUTE",
  "PLANNED_PAUSE",
  "STATUS_ONLY",
]);

export const ProjectIdentitySchema = z
  .object({
    kind: z.literal("agng.project-identity.v1"),
    projectId: UuidSchema,
    schemaVersion: z.literal(CONTINUITY_SCHEMA_VERSION),
  })
  .strict();
export type ProjectIdentity = z.infer<typeof ProjectIdentitySchema>;

export const RootIdentitySchema = z
  .object({
    physicalIdentitySha256: Sha256Schema,
    resolvedRootSha256: Sha256Schema,
  })
  .strict();

export const ProcessIdentitySchema = z
  .object({
    pid: z.number().int().positive(),
    parentPid: z.number().int().positive(),
    realUid: z.number().int().nonnegative(),
    effectiveUid: z.number().int().nonnegative(),
    processStartId: Sha256Schema,
    kernelStart: z
      .object({
        seconds: z.number().int().positive(),
        microseconds: z.number().int().min(0).max(999_999),
        source: z.enum(["DARWIN_KINFO_PROC", "PS_LSTART"]),
        resolution: z.enum(["MICROSECOND", "SECOND"]),
        identitySha256: Sha256Schema,
      })
      .strict()
      .superRefine((value, context) => {
        if (value.source === "DARWIN_KINFO_PROC" && value.resolution !== "MICROSECOND") {
          context.addIssue({
            code: "custom",
            message: "Darwin kinfo start identity is microsecond resolution",
          });
        }
        if (
          value.source === "PS_LSTART" &&
          (value.resolution !== "SECOND" || value.microseconds !== 0)
        ) {
          context.addIssue({
            code: "custom",
            message: "ps lstart identity is second resolution",
          });
        }
      }),
    executableSha256: Sha256Schema,
    argumentsSha256: Sha256Schema,
    cwdSha256: Sha256Schema,
    projectId: UuidSchema,
  })
  .strict()
  .superRefine((value, context) => {
    if (value.processStartId !== value.kernelStart.identitySha256) {
      context.addIssue({
        code: "custom",
        message: "Process start identity must bind the exact kernel-start identity",
      });
    }
  });
export type ProcessIdentity = z.infer<typeof ProcessIdentitySchema>;

export const HostRegistrySchema = z
  .object({
    kind: z.literal("agng.continuity.host-registry.v1"),
    schemaVersion: z.literal(CONTINUITY_SCHEMA_VERSION),
    canonicalSerialization: CanonicalSerializationSchema,
    digestAlgorithm: z.literal(CONTINUITY_DIGEST_ALGORITHM),
    projectId: UuidSchema,
    origin: z.enum(["INITIAL_BOOTSTRAP", "RECONSTRUCTED_AFTER_MISSING_REFERENCED_STATE"]),
    canonicalRoot: z.string().min(1),
    canonicalRootIdentity: RootIdentitySchema,
    acceptedRelocationReceiptSha256: Sha256Schema.nullable(),
    sourceSnapshotSha256: Sha256Schema,
    dirtyStateSha256: Sha256Schema,
    localityEvidenceSha256: Sha256Schema,
    lockfileSha256: Sha256Schema,
    coordinatorGeneration: z.number().int().nonnegative(),
    updatedAt: IsoTimestampSchema,
    previousRecordSha256: Sha256Schema.nullable(),
  })
  .strict();
export type HostRegistry = z.infer<typeof HostRegistrySchema>;

export const CoordinatorLeaseStatusSchema = z.enum(["RUNNING", "PLANNED_PAUSE", "COMPLETE"]);
export const CoordinatorLeaseSchema = z
  .object({
    kind: z.literal("agng.continuity.coordinator-lease.v1"),
    schemaVersion: z.literal(CONTINUITY_SCHEMA_VERSION),
    canonicalSerialization: CanonicalSerializationSchema,
    digestAlgorithm: z.literal(CONTINUITY_DIGEST_ALGORITHM),
    projectId: UuidSchema,
    runId: UuidSchema,
    eventId: Sha256Schema,
    generation: z.number().int().positive(),
    triggerClass: TriggerClassSchema,
    repoHeadHash: GitObjectSchema,
    repoTreeHash: GitObjectSchema,
    branch: z.string().min(1).max(512),
    dirtyStateSha256: Sha256Schema,
    sourceSnapshotSha256: Sha256Schema,
    localityEvidenceSha256: Sha256Schema,
    lockfileSha256: Sha256Schema,
    buildIdentitySha256: Sha256Schema.nullable(),
    currentRepoRootIdentity: RootIdentitySchema,
    status: CoordinatorLeaseStatusSchema,
    processIdentity: ProcessIdentitySchema,
    heartbeatAt: IsoTimestampSchema,
    heartbeatPolicy: z
      .object({
        policyId: z.literal("agng.continuity.coordinator-heartbeat.v1"),
        intervalSeconds: z.literal(5),
        timeoutSeconds: z.literal(30),
        takeoverEligibleAt: IsoTimestampSchema,
      })
      .strict(),
    checkpointAt: IsoTimestampSchema,
    currentMilestoneId: IdentifierSchema,
    previousRecordSha256: Sha256Schema.nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    const heartbeat = Date.parse(value.heartbeatAt);
    const checkpoint = Date.parse(value.checkpointAt);
    const takeover = Date.parse(value.heartbeatPolicy.takeoverEligibleAt);
    if (checkpoint > heartbeat) {
      context.addIssue({ code: "custom", message: "A checkpoint cannot postdate its heartbeat" });
    }
    if (
      value.status === "RUNNING" &&
      takeover !== heartbeat + value.heartbeatPolicy.timeoutSeconds * 1_000
    ) {
      context.addIssue({
        code: "custom",
        message: "A running lease must bind the exact heartbeat timeout",
      });
    }
    if (value.status !== "RUNNING" && takeover !== heartbeat) {
      context.addIssue({
        code: "custom",
        message: "A closed lease must be immediately takeover-eligible",
      });
    }
  });
export type CoordinatorLease = z.infer<typeof CoordinatorLeaseSchema>;

export const TaskStateSchema = z.enum([
  "VERIFIED_COMPLETE",
  "COMPLETE_EVIDENCE_STALE",
  "RUNNING_CONFIRMED",
  "RUNNING_RESUMABLE",
  "INTERRUPTED_DIRTY",
  "NOT_STARTED",
  "BLOCKED_CRITICAL",
  "BLOCKED_NONCRITICAL",
  "SUPERSEDED",
  "DEFERRED",
]);
export const TaskRecordSchema = z
  .object({
    kind: z.literal("agng.continuity.task.v1"),
    schemaVersion: z.literal(CONTINUITY_SCHEMA_VERSION),
    canonicalSerialization: CanonicalSerializationSchema,
    digestAlgorithm: z.literal(CONTINUITY_DIGEST_ALGORITHM),
    taskId: IdentifierSchema,
    milestoneId: IdentifierSchema,
    objective: IdentifierSchema,
    dependencies: z.array(IdentifierSchema).max(256),
    scopeAndOwnedFiles: z.array(PublicRepositoryPathSchema).max(1_024),
    state: TaskStateSchema,
    baselineTreeHash: GitObjectSchema,
    idempotencyKey: IdentifierSchema,
    taskAttemptId: UuidSchema,
    assignmentGeneration: z.number().int().nonnegative(),
    assignmentLeaseOwner: IdentifierSchema.nullable(),
    assignmentLeaseExpiry: IsoTimestampSchema.nullable(),
    assignmentFencingToken: z.number().int().nonnegative(),
    authoritativeInputs: z.array(Sha256Schema).max(1_024),
    inheritedEvidenceRefs: z.array(Sha256Schema).max(1_024),
    expectedArtifact: IdentifierSchema,
    verificationCommandOrProbe: Sha256Schema,
    stopConditions: z.array(IdentifierSchema).max(256),
    logicalAgentRole: IdentifierSchema,
    worktreeOrBranch: GitBranchReferenceSchema,
    lastCheckpoint: IsoTimestampSchema,
    previousRecordSha256: Sha256Schema.nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    const running = value.state === "RUNNING_CONFIRMED" || value.state === "RUNNING_RESUMABLE";
    const hasOwner = value.assignmentLeaseOwner !== null;
    const hasExpiry = value.assignmentLeaseExpiry !== null;
    if (hasOwner !== hasExpiry) {
      context.addIssue({ code: "custom", message: "Task lease owner and expiry must be paired" });
    }
    if (
      running &&
      (!hasOwner || value.assignmentGeneration < 1 || value.assignmentFencingToken < 1)
    ) {
      context.addIssue({
        code: "custom",
        message: "A running task requires an active generation-bound assignment lease",
      });
    }
    if (!running && (hasOwner || hasExpiry)) {
      context.addIssue({
        code: "custom",
        message: "A non-running task cannot retain an active assignment lease",
      });
    }
  });
export type TaskRecord = z.infer<typeof TaskRecordSchema>;

export function validateTaskRecordTransition(
  previousInput: TaskRecord,
  nextInput: TaskRecord,
  previousRecordSha256: string,
): TaskRecord {
  const previous = TaskRecordSchema.parse(previousInput);
  const next = TaskRecordSchema.parse(nextInput);
  Sha256Schema.parse(previousRecordSha256);
  const allowedTransitions: Record<TaskRecord["state"], readonly TaskRecord["state"][]> = {
    NOT_STARTED: [
      "NOT_STARTED",
      "RUNNING_CONFIRMED",
      "RUNNING_RESUMABLE",
      "BLOCKED_CRITICAL",
      "BLOCKED_NONCRITICAL",
      "DEFERRED",
      "SUPERSEDED",
    ],
    RUNNING_CONFIRMED: [
      "RUNNING_CONFIRMED",
      "RUNNING_RESUMABLE",
      "VERIFIED_COMPLETE",
      "COMPLETE_EVIDENCE_STALE",
      "INTERRUPTED_DIRTY",
      "BLOCKED_CRITICAL",
      "BLOCKED_NONCRITICAL",
      "DEFERRED",
      "SUPERSEDED",
    ],
    RUNNING_RESUMABLE: [
      "RUNNING_RESUMABLE",
      "VERIFIED_COMPLETE",
      "COMPLETE_EVIDENCE_STALE",
      "INTERRUPTED_DIRTY",
      "BLOCKED_CRITICAL",
      "BLOCKED_NONCRITICAL",
      "DEFERRED",
      "SUPERSEDED",
    ],
    INTERRUPTED_DIRTY: [
      "INTERRUPTED_DIRTY",
      "RUNNING_RESUMABLE",
      "BLOCKED_CRITICAL",
      "BLOCKED_NONCRITICAL",
      "DEFERRED",
      "SUPERSEDED",
    ],
    COMPLETE_EVIDENCE_STALE: [
      "COMPLETE_EVIDENCE_STALE",
      "RUNNING_RESUMABLE",
      "BLOCKED_CRITICAL",
      "BLOCKED_NONCRITICAL",
      "DEFERRED",
      "SUPERSEDED",
    ],
    VERIFIED_COMPLETE: ["VERIFIED_COMPLETE", "COMPLETE_EVIDENCE_STALE"],
    BLOCKED_CRITICAL: ["BLOCKED_CRITICAL", "RUNNING_RESUMABLE", "DEFERRED", "SUPERSEDED"],
    BLOCKED_NONCRITICAL: ["BLOCKED_NONCRITICAL", "RUNNING_RESUMABLE", "DEFERRED", "SUPERSEDED"],
    DEFERRED: ["DEFERRED"],
    SUPERSEDED: ["SUPERSEDED"],
  };
  if (!allowedTransitions[previous.state].includes(next.state)) {
    throw new Error("A task transition attempts to reactivate a closed or deferred state");
  }
  if (
    next.taskId !== previous.taskId ||
    next.milestoneId !== previous.milestoneId ||
    next.previousRecordSha256 !== previousRecordSha256 ||
    next.assignmentGeneration < previous.assignmentGeneration ||
    next.assignmentFencingToken < previous.assignmentFencingToken
  ) {
    throw new Error("A task transition violates identity, lineage, or monotonic fencing");
  }
  const ownershipChanged =
    next.assignmentLeaseOwner !== previous.assignmentLeaseOwner ||
    next.assignmentLeaseExpiry !== previous.assignmentLeaseExpiry;
  if (
    ownershipChanged &&
    (next.assignmentGeneration <= previous.assignmentGeneration ||
      next.assignmentFencingToken <= previous.assignmentFencingToken)
  ) {
    throw new Error("A task ownership transition requires a strictly newer generation and fence");
  }
  return next;
}

export const SensitiveInputClasses = [
  "ENV",
  "CREDENTIAL",
  "PRIVATE_KEY",
  "WALLET",
  "CORPUS_BODY",
  "NORMALIZED_DATA",
  "PRIVATE_DATABASE",
  "S0",
  "S1",
] as const;
export const SensitiveInputClassesSchema = z.tuple([
  z.literal("ENV"),
  z.literal("CREDENTIAL"),
  z.literal("PRIVATE_KEY"),
  z.literal("WALLET"),
  z.literal("CORPUS_BODY"),
  z.literal("NORMALIZED_DATA"),
  z.literal("PRIVATE_DATABASE"),
  z.literal("S0"),
  z.literal("S1"),
]);

type RelevantInputClass =
  | "TRACKED_TREE"
  | "STAGED_INDEX"
  | "UNSTAGED_PUBLIC_SOURCE"
  | "RELEVANT_UNTRACKED_PUBLIC_SOURCE"
  | "IGNORED_GENERATED_PUBLIC_INPUT"
  | "LOCATION_SENSITIVE_PUBLIC_INPUT";

function relevantInputEntry<T extends RelevantInputClass>(inputClass: T) {
  return z
    .object({
      inputClass: z.literal(inputClass),
      identitySha256: Sha256Schema,
    })
    .strict();
}

export const RelevantInputManifestSchema = z
  .object({
    kind: z.literal("agng.continuity.relevant-input-manifest.v1"),
    schemaVersion: z.literal(CONTINUITY_SCHEMA_VERSION),
    canonicalSerialization: CanonicalSerializationSchema,
    digestAlgorithm: z.literal(CONTINUITY_DIGEST_ALGORITHM),
    projectId: UuidSchema,
    complete: z.literal(true),
    entries: z.tuple([
      relevantInputEntry("TRACKED_TREE"),
      relevantInputEntry("STAGED_INDEX"),
      relevantInputEntry("UNSTAGED_PUBLIC_SOURCE"),
      relevantInputEntry("RELEVANT_UNTRACKED_PUBLIC_SOURCE"),
      relevantInputEntry("IGNORED_GENERATED_PUBLIC_INPUT"),
      relevantInputEntry("LOCATION_SENSITIVE_PUBLIC_INPUT"),
    ]),
    forbiddenClasses: SensitiveInputClassesSchema,
  })
  .strict();
export type RelevantInputManifest = z.infer<typeof RelevantInputManifestSchema>;

export const TestClassificationSchema = z.enum([
  "PASS",
  "FAIL",
  "INTERRUPTED",
  "INCONCLUSIVE",
  "CENSORED",
]);
export const TestEvidenceSchema = z
  .object({
    kind: z.literal("agng.continuity.test-evidence.v1"),
    schemaVersion: z.literal(CONTINUITY_SCHEMA_VERSION),
    canonicalSerialization: CanonicalSerializationSchema,
    digestAlgorithm: z.literal(CONTINUITY_DIGEST_ALGORITHM),
    testId: IdentifierSchema,
    commandIdentitySha256: Sha256Schema,
    exitStatus: z.number().int().nullable(),
    testedTreeOrDirtyStateSha256: Sha256Schema,
    relevantInputManifestSha256: Sha256Schema,
    relevantInputManifest: RelevantInputManifestSchema,
    excludedSensitiveClasses: SensitiveInputClassesSchema,
    lockfileSha256: Sha256Schema,
    dependencyGraphSha256: Sha256Schema,
    publicConfigurationScope: z.literal("PUBLIC_NAMES_AND_NONSECRET_SETTINGS_ONLY"),
    publicConfigurationFingerprintSha256: Sha256Schema.nullable(),
    schemaMigrationFingerprintSha256: Sha256Schema.nullable(),
    fixtureSeedSha256: Sha256Schema.nullable(),
    toolchainIdentitySha256: Sha256Schema,
    executionIdentities: z
      .object({
        runtime: z.union([Sha256Schema, z.literal("NOT_APPLICABLE")]),
        compiler: z.union([Sha256Schema, z.literal("NOT_APPLICABLE")]),
        browser: z.union([Sha256Schema, z.literal("NOT_APPLICABLE")]),
        container: z.union([Sha256Schema, z.literal("NOT_APPLICABLE")]),
        binaryOrImage: z.union([Sha256Schema, z.literal("NOT_APPLICABLE")]),
        environmentHardware: z.union([Sha256Schema, z.literal("NOT_APPLICABLE")]),
      })
      .strict(),
    startedAt: IsoTimestampSchema,
    endedAt: IsoTimestampSchema,
    resultArtifactSha256: Sha256Schema.nullable(),
    classification: TestClassificationSchema,
    claimScope: z.array(IdentifierSchema).max(256),
    evidenceClass: z.enum(["DETERMINISTIC", "LIVE_STATE"]),
    observationAt: IsoTimestampSchema.nullable(),
    maximumAgeSeconds: z.number().int().positive().nullable(),
    readbackTarget: IdentifierSchema.nullable(),
    freshnessRule: IdentifierSchema.nullable(),
    previousRecordSha256: Sha256Schema.nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.relevantInputManifestSha256 !== canonicalSha256(value.relevantInputManifest)) {
      context.addIssue({
        code: "custom",
        message: "Relevant-input manifest digest does not bind the embedded manifest",
      });
    }
    if (value.classification === "PASS" && value.exitStatus !== 0) {
      context.addIssue({ code: "custom", message: "PASS requires exit status zero" });
    }
    if (value.classification === "PASS" && value.resultArtifactSha256 === null) {
      context.addIssue({ code: "custom", message: "PASS requires a result artifact identity" });
    }
    if (Date.parse(value.startedAt) > Date.parse(value.endedAt)) {
      context.addIssue({ code: "custom", message: "Test evidence timestamps are reversed" });
    }
    const liveFields = [
      value.observationAt,
      value.maximumAgeSeconds,
      value.readbackTarget,
      value.freshnessRule,
    ];
    if (value.evidenceClass === "LIVE_STATE" && liveFields.some((field) => field === null)) {
      context.addIssue({
        code: "custom",
        message: "LIVE_STATE evidence requires freshness fields",
      });
    }
    if (value.evidenceClass === "DETERMINISTIC" && liveFields.some((field) => field !== null)) {
      context.addIssue({
        code: "custom",
        message: "DETERMINISTIC evidence cannot claim live freshness",
      });
    }
    if (
      value.evidenceClass === "LIVE_STATE" &&
      value.observationAt !== null &&
      (Date.parse(value.observationAt) < Date.parse(value.startedAt) ||
        Date.parse(value.observationAt) > Date.parse(value.endedAt))
    ) {
      context.addIssue({
        code: "custom",
        message: "Live observation must fall within the evidence interval",
      });
    }
  });
export type TestEvidence = z.infer<typeof TestEvidenceSchema>;

export const RunCheckpointSchema = z
  .object({
    kind: z.literal("agng.continuity.checkpoint.v1"),
    schemaVersion: z.literal(CONTINUITY_SCHEMA_VERSION),
    canonicalSerialization: CanonicalSerializationSchema,
    digestAlgorithm: z.literal(CONTINUITY_DIGEST_ALGORITHM),
    projectId: UuidSchema,
    checkpointId: UuidSchema,
    recoveryRunId: UuidSchema,
    recoveryGeneration: z.number().int().nonnegative(),
    createdAt: IsoTimestampSchema,
    triggerClass: TriggerClassSchema,
    mode: RecoveryModeSchema,
    repository: z
      .object({
        rootIdentity: RootIdentitySchema,
        priorRootIdentity: RootIdentitySchema.nullable(),
        head: GitObjectSchema,
        tree: GitObjectSchema,
        branch: z.string().min(1).max(512),
        dirtyStateSha256: Sha256Schema,
        lockfileSha256: Sha256Schema,
        buildIdentitySha256: Sha256Schema.nullable(),
      })
      .strict(),
    worktrees: z
      .array(
        z
          .object({
            rootIdentity: RootIdentitySchema,
            head: GitObjectSchema,
            branch: z.string().min(1).max(512),
            dirtyStateSha256: Sha256Schema,
          })
          .strict(),
      )
      .min(1)
      .max(128),
    objective: IdentifierSchema,
    ethos: z.literal("FASTEST_SAFE_PATH_TO_NEXT_LIVE_CHECKPOINT"),
    acceptedMilestones: z
      .object({
        local: IdentifierSchema,
        cloud: IdentifierSchema,
        blockchain: IdentifierSchema,
        integration: IdentifierSchema,
      })
      .strict(),
    activeReleaseCandidate: IdentifierSchema.nullable(),
    runtimeStateRefs: z.array(Sha256Schema).max(1_024),
    writeControlReconciliations: z.tuple([
      z
        .object({
          control: z.literal("DATABASE"),
          status: z.enum([
            "DETERMINATE_IDLE",
            "DETERMINATE_CONTAINED",
            "RECONCILIATION_REQUIRED",
            "NOT_IN_SCOPE",
          ]),
          evidenceRef: Sha256Schema,
        })
        .strict(),
      z
        .object({
          control: z.literal("QUEUE"),
          status: z.enum([
            "DETERMINATE_IDLE",
            "DETERMINATE_CONTAINED",
            "RECONCILIATION_REQUIRED",
            "NOT_IN_SCOPE",
          ]),
          evidenceRef: Sha256Schema,
        })
        .strict(),
      z
        .object({
          control: z.literal("RELEASE"),
          status: z.enum([
            "DETERMINATE_IDLE",
            "DETERMINATE_CONTAINED",
            "RECONCILIATION_REQUIRED",
            "NOT_IN_SCOPE",
          ]),
          evidenceRef: Sha256Schema,
        })
        .strict(),
      z
        .object({
          control: z.literal("PROVIDER"),
          status: z.enum([
            "DETERMINATE_IDLE",
            "DETERMINATE_CONTAINED",
            "RECONCILIATION_REQUIRED",
            "NOT_IN_SCOPE",
          ]),
          evidenceRef: Sha256Schema,
        })
        .strict(),
      z
        .object({
          control: z.literal("PROCESS"),
          status: z.enum([
            "DETERMINATE_IDLE",
            "DETERMINATE_CONTAINED",
            "RECONCILIATION_REQUIRED",
            "NOT_IN_SCOPE",
          ]),
          evidenceRef: Sha256Schema,
        })
        .strict(),
      z
        .object({
          control: z.literal("BLOCKCHAIN"),
          status: z.enum([
            "DETERMINATE_IDLE",
            "DETERMINATE_CONTAINED",
            "RECONCILIATION_REQUIRED",
            "NOT_IN_SCOPE",
          ]),
          evidenceRef: Sha256Schema,
        })
        .strict(),
    ]),
    migrationEvidenceRefs: z.array(Sha256Schema).max(1_024),
    backupEvidenceRefs: z.array(Sha256Schema).max(1_024),
    rollbackEvidenceRefs: z.array(Sha256Schema).max(1_024),
    providerEvidenceRefs: z.array(Sha256Schema).max(1_024),
    bridgeEvidenceRefs: z.array(Sha256Schema).max(1_024),
    blockchainEvidenceRefs: z.array(Sha256Schema).max(1_024),
    taskRecordSha256s: z.array(Sha256Schema).max(4_096),
    testEvidenceSha256s: z.array(Sha256Schema).max(4_096),
    openCriticalBlockers: z.array(IdentifierSchema).max(1_024),
    noncriticalBacklogDigest: Sha256Schema,
    nextSafeActions: z.array(IdentifierSchema).max(256),
    acceptedDecisionIds: z.array(IdentifierSchema).max(1_024),
    deferredTaskIds: z.array(IdentifierSchema).max(1_024),
    previousRecordSha256: Sha256Schema.nullable(),
  })
  .strict();
export type RunCheckpoint = z.infer<typeof RunCheckpointSchema>;

export const RecoveryReceiptSchema = z
  .object({
    kind: z.literal("agng.continuity.recovery-receipt.v1"),
    schemaVersion: z.literal(CONTINUITY_SCHEMA_VERSION),
    canonicalSerialization: CanonicalSerializationSchema,
    digestAlgorithm: z.literal(CONTINUITY_DIGEST_ALGORITHM),
    projectId: UuidSchema,
    recoveryRunId: UuidSchema,
    recoveryGeneration: z.number().int().nonnegative(),
    eventId: Sha256Schema,
    triggerClass: TriggerClassSchema,
    triggerReason: IdentifierSchema,
    currentMode: RecoveryModeSchema,
    baselineCheckpointSha256: Sha256Schema,
    canonicalRootIdentity: RootIdentitySchema,
    pathEffects: z.array(IdentifierSchema).max(256),
    processActions: z.array(IdentifierSchema).max(256),
    tasksReused: z.array(IdentifierSchema).max(4_096),
    tasksResumed: z.array(IdentifierSchema).max(4_096),
    tasksSuperseded: z.array(IdentifierSchema).max(4_096),
    tasksDeferred: z.array(IdentifierSchema).max(4_096),
    logicalAgentRolesActivated: z.array(IdentifierSchema).max(64),
    evidenceReused: z.array(Sha256Schema).max(4_096),
    evidenceRerun: z.array(Sha256Schema).max(4_096),
    criticalBlockers: z.array(IdentifierSchema).max(1_024),
    noncriticalBacklogDigest: Sha256Schema,
    currentMilestoneId: IdentifierSchema,
    nextAutomaticAction: IdentifierSchema,
    exactOwnerAction: IdentifierSchema.nullable(),
    mutationAuthority: z.literal("NONE_FROM_RECOVERY_TRIGGER"),
    status: z.enum([
      "STORAGE_BOUNDARY_VERIFY_READ_ONLY",
      "LOCAL_ROOT_READ_ONLY_VERIFIED",
      "STORAGE_CONTROLLED_RUNTIME_VALIDATION",
      "PAUSED_AWAITING_LOCAL_ROOT_VALIDATION",
      "LOCAL_ROOT_VERIFIED_AFFECTED_LANE_BLOCKED",
      "LOCAL_ROOT_VERIFIED_RESUMING",
      "RECOVER_READ_ONLY_REQUIRED",
      "PLANNED_PAUSE_RECORDED",
      "ICLOUD_DESKTOP_DECOUPLING_ACCEPTED",
      "RECOVERED_CONTINUING",
      "BLOCKED_CRITICAL",
    ]),
    occurredAt: IsoTimestampSchema,
    previousRecordSha256: Sha256Schema.nullable(),
  })
  .strict();
export type RecoveryReceipt = z.infer<typeof RecoveryReceiptSchema>;

export const RecoveryCapsuleSchema = z
  .object({
    kind: z.literal("agng.continuity.recovery-capsule.v1"),
    schemaVersion: z.literal(CONTINUITY_SCHEMA_VERSION),
    canonicalSerialization: CanonicalSerializationSchema,
    digestAlgorithm: z.literal(CONTINUITY_DIGEST_ALGORITHM),
    projectId: UuidSchema,
    recoveryRunId: UuidSchema,
    recoveryGeneration: z.number().int().nonnegative(),
    eventId: Sha256Schema,
    triggerClass: TriggerClassSchema,
    mode: RecoveryModeSchema,
    checkpointSha256: Sha256Schema,
    taskRecordSha256s: z.array(Sha256Schema).max(4_096),
    testEvidenceSha256s: z.array(Sha256Schema).max(4_096),
    processRestartEvidenceRefs: z.array(Sha256Schema).max(1_024),
    externalOperationIds: z.array(IdentifierSchema).max(1_024),
    migrationEvidenceRefs: z.array(Sha256Schema).max(1_024),
    chainEvidenceRefs: z.array(Sha256Schema).max(1_024),
    canonicalRootStatus: z.enum([
      "UNVERIFIED",
      "VERIFIED",
      "MOVED_ROOT_DETECTED",
      "SPLIT_BRAIN",
      "AFFECTED_LANE_BLOCKED",
    ]),
    invalidatedEvidenceCount: z.number().int().nonnegative(),
    criticalTaskIds: z.array(IdentifierSchema).max(1_024),
    blockerTaskIds: z
      .object({
        p0: z.array(IdentifierSchema).max(1_024),
        p1: z.array(IdentifierSchema).max(1_024),
        p2: z.array(IdentifierSchema).max(1_024),
        p3: z.array(IdentifierSchema).max(1_024),
      })
      .strict(),
    deferredDecisionIds: z.array(IdentifierSchema).max(1_024),
    safeToRerunCommandSha256s: z.array(Sha256Schema).max(1_024),
    reconciliationRequiredCommandSha256s: z.array(Sha256Schema).max(1_024),
    highestAcceptedMilestoneId: IdentifierSchema,
    exactNextActions: z.array(IdentifierSchema).max(256),
    createdAt: IsoTimestampSchema,
    previousRecordSha256: Sha256Schema.nullable(),
  })
  .strict();
export type RecoveryCapsule = z.infer<typeof RecoveryCapsuleSchema>;

export const PublicRelocationReceiptSchema = z
  .object({
    kind: z.literal("agng.continuity.public-relocation-receipt.v1"),
    schemaVersion: z.literal(CONTINUITY_SCHEMA_VERSION),
    canonicalSerialization: CanonicalSerializationSchema,
    digestAlgorithm: z.literal(CONTINUITY_DIGEST_ALGORITHM),
    projectId: UuidSchema,
    recoveryRunId: IdentifierSchema,
    recoveryGeneration: z.number().int().nonnegative(),
    eventClass: z.literal("OWNER_PLANNED_ICLOUD_DESKTOP_DECOUPLING"),
    stage1Status: z.literal("LOCAL_ROOT_READ_ONLY_VERIFIED"),
    stage2Status: z.literal("STORAGE_CONTROLLED_RUNTIME_VALIDATION_PASSED"),
    status: z.literal("ICLOUD_DESKTOP_DECOUPLING_ACCEPTED"),
    boundaryClass: z.literal("LOCAL_APFS_OUTSIDE_SYNCHRONIZED_ROOT"),
    repository: z
      .object({
        head: GitObjectSchema,
        tree: GitObjectSchema,
        branch: z.string().min(1).max(512),
        publicSourceStateSha256: Sha256Schema,
      })
      .strict(),
    hydration: z.literal("COMPLETE_ZERO_REQUIRED_PLACEHOLDERS"),
    preservation: z.tuple([
      z.literal("SOURCE_ARCHIVE_OWNER_ONLY_VERIFIED"),
      z.literal("POSTGRES_BACKUP_OWNER_ONLY_VERIFIED"),
      z.literal("REDIS_BACKUP_OWNER_ONLY_VERIFIED"),
    ]),
    oldRoot: z.literal("NONAUTHORITATIVE_ARCHIVE_ONLY_UNMODIFIED"),
    compatibilityAlias: z.literal("NONAUTHORITATIVE_EXECUTION_FORBIDDEN"),
    composeVolumes: z.literal("PRESERVED_REBOUND_STOPPED"),
    migrationLedger: z.literal("CURRENT_15_OF_15"),
    queueState: z.literal("WAIT_ACTIVE_DELAYED_AND_LOCKS_ZERO"),
    controlledSmokes: z.tuple([
      z.literal("MOCK_WEB_HEALTH_PASS"),
      z.literal("MOCK_WORKER_STARTUP_PASS"),
      z.literal("DISABLED_BRIDGE_STARTUP_PASS"),
    ]),
    affectedLanes: z.array(IdentifierSchema).max(64),
    externalMutation: z.literal(false),
    acceptedAt: IsoTimestampSchema,
    previousRecordSha256: Sha256Schema.nullable(),
  })
  .strict();
export type PublicRelocationReceipt = z.infer<typeof PublicRelocationReceiptSchema>;

export const PublicCheckpointSchema = z
  .object({
    kind: z.literal("agng.continuity.public-checkpoint.v1"),
    schemaVersion: z.literal(CONTINUITY_SCHEMA_VERSION),
    canonicalSerialization: CanonicalSerializationSchema,
    digestAlgorithm: z.literal(CONTINUITY_DIGEST_ALGORITHM),
    projectId: UuidSchema,
    checkpointId: UuidSchema,
    recoveryRunId: IdentifierSchema,
    recoveryGeneration: z.number().int().nonnegative(),
    repository: z
      .object({
        head: GitObjectSchema,
        tree: GitObjectSchema,
        branch: z.string().min(1).max(512),
        publicSourceStateSha256: Sha256Schema,
      })
      .strict(),
    highestAcceptedCheckpoints: z
      .object({
        local: IdentifierSchema,
        cloud: IdentifierSchema,
        blockchain: IdentifierSchema,
        integration: IdentifierSchema,
      })
      .strict(),
    relocationReceiptSha256: Sha256Schema,
    privateRecoveryCapsule: z.literal("OWNER_PRIVATE_REGISTRY"),
    criticalBlockers: z.array(IdentifierSchema).max(1_024),
    containedAffectedLanes: z.array(IdentifierSchema).max(256),
    nextSafeActions: z.array(z.string().min(1).max(4_096)).max(256),
    publicConfigurationScope: z.literal("PUBLIC_NAMES_AND_NONSECRET_SETTINGS_ONLY"),
    externalMutation: z.literal(false),
    recordedAt: IsoTimestampSchema,
    previousRecordSha256: Sha256Schema.nullable(),
  })
  .strict();
export type PublicCheckpoint = z.infer<typeof PublicCheckpointSchema>;
