import { z } from "zod";

export const Sha256HexSchema = z.string().regex(/^[a-f0-9]{64}$/u);
export const ConsensusPublicKeyFingerprintSchema = Sha256HexSchema.brand(
  "ConsensusPublicKeyFingerprint",
);
export type ConsensusPublicKeyFingerprint = z.infer<typeof ConsensusPublicKeyFingerprintSchema>;

export const IsoTimestampSchema = z.string().datetime({ offset: true });
export const IdentifierSchema = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:@+-]*$/u);

export const OperatorActivationIdentifierSchema = z
  .string()
  .min(16)
  .max(128)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u);
export type OperatorActivationIdentifier = z.infer<typeof OperatorActivationIdentifierSchema>;

export const RuntimeRootPolicySchema = z
  .object({
    runtimeRoot: z.string().min(1),
    repositoryRoot: z.string().min(1),
    synchronizedRoots: z.array(z.string().min(1)).default([]),
    expectedUid: z.number().int().nonnegative().optional(),
  })
  .strict();
export type RuntimeRootPolicy = z.infer<typeof RuntimeRootPolicySchema>;

export const RuntimeLayoutSchema = z
  .object({
    directories: z.array(z.string().min(1)).default([]),
    sensitiveFiles: z.array(z.string().min(1)).default([]),
  })
  .strict();
export type RuntimeLayout = z.infer<typeof RuntimeLayoutSchema>;

export const MinimumSignerStaleMsSchema = z
  .number()
  .int()
  .min(1_000)
  .max(30 * 24 * 60 * 60 * 1_000);

export const SignerRegistryPolicySchema = RuntimeRootPolicySchema.extend({
  authorityRoot: z.string().min(1),
  runtimeInstanceId: OperatorActivationIdentifierSchema,
  chainId: IdentifierSchema,
  genesisSha256: Sha256HexSchema,
  fencingAuthorityPublicKeySha256: Sha256HexSchema,
  minimumSignerStaleMs: MinimumSignerStaleMsSchema,
}).strict();
export type SignerRegistryPolicy = z.infer<typeof SignerRegistryPolicySchema>;

export const SignerRegistryIdentitySchema = z
  .object({
    version: z.literal(2),
    registryId: OperatorActivationIdentifierSchema,
    runtimeInstanceId: OperatorActivationIdentifierSchema,
    chainId: IdentifierSchema,
    genesisSha256: Sha256HexSchema,
    authorityRootBindingSha256: Sha256HexSchema,
    fencingAuthorityPublicKeySha256: Sha256HexSchema,
    minimumSignerStaleMs: MinimumSignerStaleMsSchema,
    backupDisposition: z.literal("SIGNER_AUTHORITY_EXCLUDED_FROM_STATE_BACKUP"),
    createdAt: IsoTimestampSchema,
  })
  .strict();
export type SignerRegistryIdentity = z.infer<typeof SignerRegistryIdentitySchema>;

const BackupBaseSchema = z.object({
  version: z.literal(2),
  backupId: IdentifierSchema,
  chainId: IdentifierSchema,
  runtimeInstanceId: OperatorActivationIdentifierSchema,
  genesisSha256: Sha256HexSchema,
  releaseSha256: Sha256HexSchema,
  createdAt: IsoTimestampSchema,
});

export const StateBackupIdentitySchema = BackupBaseSchema.extend({
  kind: z.literal("STATE_BACKUP"),
  snapshotHeight: z.number().int().nonnegative(),
  appHashSha256: Sha256HexSchema,
  stateSha256: Sha256HexSchema,
  validatorSigningStateSha256: Sha256HexSchema,
  consensusPublicKeyFingerprint: ConsensusPublicKeyFingerprintSchema,
  signingHeight: z.number().int().nonnegative(),
  signingRound: z.number().int().nonnegative(),
  signingStep: z.number().int().nonnegative(),
  encryptedValidatorKeyMaterial: z.literal(false),
  signingCapable: z.literal(false),
  signerAuthorityRegistryIncluded: z.literal(false),
  signerNonceAuthorityIncluded: z.literal(false),
}).strict();

export const ValidatorKeyBackupIdentitySchema = BackupBaseSchema.extend({
  kind: z.literal("ENCRYPTED_VALIDATOR_KEY_BACKUP"),
  consensusPublicKeyFingerprint: ConsensusPublicKeyFingerprintSchema,
  ciphertextSha256: Sha256HexSchema,
  encryptionProfile: z.enum(["AGE_X25519", "AES_256_GCM_ENVELOPE"]),
  encryptedValidatorKeyMaterial: z.literal(true),
  signingCapable: z.literal(false),
  signerAuthorityRegistryIncluded: z.literal(false),
  signerNonceAuthorityIncluded: z.literal(false),
}).strict();

export const BackupIdentitySchema = z.discriminatedUnion("kind", [
  StateBackupIdentitySchema,
  ValidatorKeyBackupIdentitySchema,
]);
export type StateBackupIdentity = z.infer<typeof StateBackupIdentitySchema>;
export type ValidatorKeyBackupIdentity = z.infer<typeof ValidatorKeyBackupIdentitySchema>;
export type BackupIdentity = z.infer<typeof BackupIdentitySchema>;

export const OfflineRestoreIntentSchema = z
  .object({
    version: z.literal(2),
    evidenceClass: z.literal("DECLARATION_ONLY_NOT_EXECUTION_EVIDENCE"),
    mode: z.literal("OFFLINE_NON_SIGNING"),
    networkEnabled: z.literal(false),
    signingEnabled: z.literal(false),
    transactionIngressEnabled: z.literal(false),
    restoreState: z.boolean(),
    restoreEncryptedValidatorKeyBackup: z.boolean(),
  })
  .strict();
export type OfflineRestoreIntent = z.infer<typeof OfflineRestoreIntentSchema>;

const SocketEvidenceClassSchema = z.literal("DECLARATION_ONLY_NOT_LISTENER_EVIDENCE");

export const LoopbackSocketSchema = z
  .object({
    evidenceClass: SocketEvidenceClassSchema,
    host: z.enum(["127.0.0.1", "::1"]),
    port: z.number().int().min(1).max(65_535),
    protocol: z.enum(["tcp", "http", "https", "ws", "wss", "grpc"]),
  })
  .strict();
export type LoopbackSocket = z.infer<typeof LoopbackSocketSchema>;

export const LoopbackRouteSchema = z
  .object({
    evidenceClass: SocketEvidenceClassSchema,
    url: z.string().url(),
  })
  .strict();
export type LoopbackRoute = z.infer<typeof LoopbackRouteSchema>;

export const SignerProcessIdentitySchema = z
  .object({
    hostId: IdentifierSchema,
    pid: z.number().int().positive(),
    processStartId: IdentifierSchema,
  })
  .strict();
export type SignerProcessIdentity = z.infer<typeof SignerProcessIdentitySchema>;

const SignerAuthorityBindingSchema = z.object({
  registryId: OperatorActivationIdentifierSchema,
  runtimeInstanceId: OperatorActivationIdentifierSchema,
  chainId: IdentifierSchema,
  genesisSha256: Sha256HexSchema,
});

export const SignerLeaseSchema = SignerAuthorityBindingSchema.extend({
  version: z.literal(2),
  fingerprint: ConsensusPublicKeyFingerprintSchema,
  leaseId: OperatorActivationIdentifierSchema,
  acquisitionOperationId: IdentifierSchema,
  owner: SignerProcessIdentitySchema,
  acquiredAt: IsoTimestampSchema,
}).strict();
export type SignerLease = z.infer<typeof SignerLeaseSchema>;

export const SignerPositiveFencePayloadSchema = SignerAuthorityBindingSchema.extend({
  version: z.literal(2),
  purpose: z.literal("STALE_SIGNER_LEASE_TAKEOVER"),
  fenceId: IdentifierSchema,
  operationId: IdentifierSchema,
  fingerprint: ConsensusPublicKeyFingerprintSchema,
  priorLeaseId: OperatorActivationIdentifierSchema,
  successorLeaseId: OperatorActivationIdentifierSchema,
  replacementOwner: SignerProcessIdentitySchema,
  authorityPublicKeySha256: Sha256HexSchema,
  issuedAt: IsoTimestampSchema,
  expiresAt: IsoTimestampSchema,
  nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
}).strict();
export type SignerPositiveFencePayload = z.infer<typeof SignerPositiveFencePayloadSchema>;

export const SignerPositiveFenceArtifactSchema = SignerPositiveFencePayloadSchema.extend({
  signatureBase64: z
    .string()
    .min(1)
    .max(512)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/u),
}).strict();
export type SignerPositiveFenceArtifact = z.infer<typeof SignerPositiveFenceArtifactSchema>;

export const SignerTransitionOperationSchema = z.enum([
  "ACQUIRE",
  "RELEASE",
  "TAKEOVER",
  "MAINTENANCE_ENTER",
  "MAINTENANCE_COMPLETE",
]);
export type SignerTransitionOperation = z.infer<typeof SignerTransitionOperationSchema>;

export const SignerTransitionPhaseSchema = z.enum([
  "INTENT_RECORDED",
  "FENCE_CONSUMED",
  "AUTHORITY_CHANGED",
  "JOURNAL_COMMITTED",
]);
export type SignerTransitionPhase = z.infer<typeof SignerTransitionPhaseSchema>;

export const SignerTransitionFenceSchema = z
  .object({
    fenceId: IdentifierSchema,
    artifactSha256: Sha256HexSchema,
    sourceRelativePath: z.string().min(1).max(1_024),
    consumedRelativePath: z.string().min(1).max(1_024),
    authorityPublicKeyPem: z.string().min(1).max(2_048),
  })
  .strict();
export type SignerTransitionFence = z.infer<typeof SignerTransitionFenceSchema>;

const SignerRecoveryMaintenanceBaseSchema = SignerAuthorityBindingSchema.extend({
  version: z.literal(1),
  kind: z.literal("agng.aen.signer-recovery-maintenance.v1"),
  maintenanceId: OperatorActivationIdentifierSchema,
  operationId: IdentifierSchema,
  fingerprint: ConsensusPublicKeyFingerprintSchema,
  priorLeaseId: OperatorActivationIdentifierSchema,
  owner: SignerProcessIdentitySchema,
  cleanStopReceiptSha256: Sha256HexSchema,
  controllerCompletionReceiptSha256: Sha256HexSchema,
  enterJournalSequence: z.number().int().positive(),
  enterPreviousEntrySha256: Sha256HexSchema.nullable(),
  previousMaintenanceRecordSha256: Sha256HexSchema.nullable(),
  authority: z.literal("NONE"),
  activatedAt: IsoTimestampSchema,
});

export const SignerRecoveryMaintenanceReceiptSetSchema = z
  .object({
    backupReceiptSha256: Sha256HexSchema,
    restoreReceiptSha256: Sha256HexSchema,
    fencingReceiptSha256: Sha256HexSchema,
    evidenceReceiptSha256: Sha256HexSchema,
  })
  .strict();
export type SignerRecoveryMaintenanceReceiptSet = z.infer<
  typeof SignerRecoveryMaintenanceReceiptSetSchema
>;

export const ActiveSignerRecoveryMaintenanceSchema = SignerRecoveryMaintenanceBaseSchema.extend({
  status: z.literal("ACTIVE"),
  activatedRecordSha256: z.null(),
  completionOperationId: z.null(),
  completionJournalSequence: z.null(),
  completionPreviousEntrySha256: z.null(),
  receipts: z.null(),
  completedAt: z.null(),
  recordSha256: Sha256HexSchema,
}).strict();

export const CompletedSignerRecoveryMaintenanceSchema = SignerRecoveryMaintenanceBaseSchema.extend({
  status: z.literal("COMPLETED"),
  activatedRecordSha256: Sha256HexSchema,
  completionOperationId: IdentifierSchema,
  completionJournalSequence: z.number().int().positive(),
  completionPreviousEntrySha256: Sha256HexSchema,
  receipts: SignerRecoveryMaintenanceReceiptSetSchema,
  completedAt: IsoTimestampSchema,
  recordSha256: Sha256HexSchema,
}).strict();

export const SignerRecoveryMaintenanceSchema = z.discriminatedUnion("status", [
  ActiveSignerRecoveryMaintenanceSchema,
  CompletedSignerRecoveryMaintenanceSchema,
]);
export type ActiveSignerRecoveryMaintenance = z.infer<typeof ActiveSignerRecoveryMaintenanceSchema>;
export type CompletedSignerRecoveryMaintenance = z.infer<
  typeof CompletedSignerRecoveryMaintenanceSchema
>;
export type SignerRecoveryMaintenance = z.infer<typeof SignerRecoveryMaintenanceSchema>;

export const SignerTransitionRecordSchema = SignerAuthorityBindingSchema.extend({
  version: z.literal(2),
  operationId: IdentifierSchema,
  fingerprint: ConsensusPublicKeyFingerprintSchema,
  operation: SignerTransitionOperationSchema,
  phase: SignerTransitionPhaseSchema,
  owner: SignerProcessIdentitySchema,
  priorLease: SignerLeaseSchema.nullable(),
  successorLease: SignerLeaseSchema.nullable(),
  fence: SignerTransitionFenceSchema.nullable(),
  priorMaintenance: SignerRecoveryMaintenanceSchema.nullable().optional(),
  successorMaintenance: SignerRecoveryMaintenanceSchema.nullable().optional(),
  reason: z.string().min(1).max(500).nullable(),
  createdAt: IsoTimestampSchema,
  updatedAt: IsoTimestampSchema,
  recordSha256: Sha256HexSchema,
}).strict();
export type SignerTransitionRecord = z.infer<typeof SignerTransitionRecordSchema>;

const SignerRecoveryClaimBaseSchema = SignerAuthorityBindingSchema.extend({
  version: z.literal(2),
  claimId: IdentifierSchema,
  operationId: IdentifierSchema,
  fingerprint: ConsensusPublicKeyFingerprintSchema,
  owner: SignerProcessIdentitySchema,
  reason: z.string().min(1).max(500),
  claimedAt: IsoTimestampSchema,
});

export const ActiveSignerRecoveryClaimSchema = SignerRecoveryClaimBaseSchema.extend({
  status: z.literal("ACTIVE"),
  completedAt: z.null(),
  recordSha256: Sha256HexSchema,
}).strict();

export const CompletedSignerRecoveryClaimSchema = SignerRecoveryClaimBaseSchema.extend({
  status: z.literal("COMPLETED"),
  completedAt: IsoTimestampSchema,
  recordSha256: Sha256HexSchema,
}).strict();

export const SignerRecoveryClaimSchema = z.discriminatedUnion("status", [
  ActiveSignerRecoveryClaimSchema,
  CompletedSignerRecoveryClaimSchema,
]);
export type ActiveSignerRecoveryClaim = z.infer<typeof ActiveSignerRecoveryClaimSchema>;
export type CompletedSignerRecoveryClaim = z.infer<typeof CompletedSignerRecoveryClaimSchema>;
export type SignerRecoveryClaim = z.infer<typeof SignerRecoveryClaimSchema>;

export const SignerJournalActionSchema = z.enum([
  "ACQUIRED",
  "RELEASED",
  "STALE_TAKEOVER",
  "RECOVERY_MAINTENANCE_ENTERED",
  "RECOVERY_MAINTENANCE_COMPLETED",
]);
export type SignerJournalAction = z.infer<typeof SignerJournalActionSchema>;

export const SignerJournalEntrySchema = SignerAuthorityBindingSchema.extend({
  version: z.literal(2),
  sequence: z.number().int().positive(),
  previousEntrySha256: Sha256HexSchema.nullable(),
  eventId: IdentifierSchema,
  operationId: IdentifierSchema,
  fingerprint: ConsensusPublicKeyFingerprintSchema,
  action: SignerJournalActionSchema,
  leaseId: OperatorActivationIdentifierSchema,
  priorLeaseId: OperatorActivationIdentifierSchema.nullable(),
  actor: SignerProcessIdentitySchema,
  occurredAt: IsoTimestampSchema,
  reason: z.string().min(1).max(500).nullable(),
  fenceId: IdentifierSchema.nullable(),
  fenceArtifactSha256: Sha256HexSchema.nullable(),
  maintenanceId: OperatorActivationIdentifierSchema.nullable().optional(),
  maintenanceRecordSha256: Sha256HexSchema.nullable().optional(),
  entrySha256: Sha256HexSchema,
}).strict();
export type SignerJournalEntry = z.infer<typeof SignerJournalEntrySchema>;

export const SignerJournalTailSchema = SignerAuthorityBindingSchema.extend({
  version: z.literal(2),
  fingerprint: ConsensusPublicKeyFingerprintSchema,
  sequence: z.number().int().nonnegative(),
  lastEntrySha256: Sha256HexSchema.nullable(),
  journalByteLength: z.number().int().nonnegative(),
  updatedAt: IsoTimestampSchema,
  tailSha256: Sha256HexSchema,
}).strict();
export type SignerJournalTail = z.infer<typeof SignerJournalTailSchema>;
