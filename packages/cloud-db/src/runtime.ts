import { createPublicKey, randomBytes, verify as verifyEd25519 } from "node:crypto";

import {
  BridgeOperationEnvelopeSchema,
  ClaimedJobPayloadSchema,
  ClaimMailboxResponseSchema,
  DeviceMutationResultSchema,
  ControlSnapshotBodySchema,
  ControlSnapshotProjectionSchema,
  DeletionMaintenanceClaimSchema,
  DeletionMaintenanceResultSchema,
  DeviceKeyCeremonyAuthorizationReceiptSchema,
  DeviceKeyCeremonyEnrollmentSchema,
  DeviceKeyCeremonyChallengeSchema,
  DeviceKeyCeremonyProofSchema,
  DeviceKeyCeremonyConfirmationSchema,
  DeviceKeyCeremonyConfirmationQuerySchema,
  DeviceKeyCeremonyPreProofResolutionQuerySchema,
  DeviceRepairAuthorityRequestSchema,
  DeviceRepairAuthorityResultSchema,
  OrdinaryStorageCleanupClaimSchema,
  OrdinaryStorageCleanupResultSchema,
  OwnerActionResultSchema,
  OwnerMemberExportClaimSchema,
  OwnerMemberExportFinalizeResultSchema,
  OwnerMemberExportRetrievalSchema,
  IngressDownloadAuthorizationSchema,
  LeaseRenewalResultSchema,
  JobAdvanceResultSchema,
  JobDeliveryResultSchema,
  JobDeliveryPreparationSchema,
  ProviderExecutionAuthorizationSchema,
  ProviderExecutionStartResolutionSchema,
  ProviderAuthorizationReleaseResolutionSchema,
  ProviderExecutionAbortSchema,
  ProviderExecutionUncertaintySchema,
  ProviderExecutionSettlementSchema,
  CLOUD_PROTOCOL_MAJOR,
  CLOUD_PROTOCOL_VERSION,
  ArtifactDownloadAuthorizationSchema,
  MemberArtifactDetailProjectionSchema,
  JobSubmissionSchema,
  MemberUploadProjectionSchema,
  MemberProfileProjectionSchema,
  MemberWorkspaceProjectionSchema,
  PairingChallengeSchema,
  PairingEnrollmentSchema,
  PairingProofSchema,
  InitialPairingResolutionQuerySchema,
  InitialPairingResolutionResultSchema,
  PendingUploadValidationAuthorizationSchema,
  PublicProcessingProfileProjectionSchema,
  SafeResultProjectionSchema,
  StationStatusProjectionSchema,
  bridgePathForEnvelope,
  canonicalPriorKeyAuthorizationPayload,
  canonicalDeviceKeyCeremonyProofPayload,
  deviceKeyCeremonyRecoveryQuerySha256,
  deviceKeyCeremonyPreProofResolutionQuerySha256,
  parseDeviceKeyCeremonyPreProofResolutionResult,
  parseDeviceKeyCeremonyRecoveryResultForQuery,
  canonicalBridgeQueryString,
  canonicalBridgeSigningPayload,
  controlSnapshotChecksum,
  canonicalizeJson,
  canonicalPairingProofPayload,
  jobWorkKindForRequest,
  ownerControlCommandChecksum,
  sha256Hex,
  type BridgeOperationEnvelope,
  type ControlSnapshotProjection,
  type DeletionMaintenanceClaim,
  type DeletionMaintenancePhase,
  type DeletionMaintenanceResult,
  type DeviceKeyCeremonyAuthorizationReceipt,
  type DeviceKeyCeremonyEnrollment,
  type DeviceKeyCeremonyChallenge,
  type DeviceKeyCeremonyProof,
  type DeviceKeyCeremonyConfirmation,
  type DeviceKeyCeremonyConfirmationQuery,
  type DeviceKeyCeremonyRecoveryResult,
  type DeviceKeyCeremonyPreProofResolutionQuery,
  type DeviceKeyCeremonyPreProofResolutionResult,
  type DeviceRepairAuthorityRequest,
  type DeviceRepairAuthorityResult,
  type OrdinaryStorageCleanupClaim,
  type OrdinaryStorageCleanupResult,
  type OwnerActionResult,
  type OwnerMemberExportClaim,
  type OwnerMemberExportFinalizeResult,
  type OwnerMemberExportRetrieval,
  type DeviceMutationResult,
  type ClaimedJobPayload,
  type ClaimMailboxResponse,
  type JobSubmission,
  type IngressDownloadAuthorization,
  type LeaseRenewalResult,
  type JobAdvanceResult,
  type JobDeliveryResult,
  type JobDeliveryPreparation,
  type ProviderExecutionAuthorization,
  type ProviderExecutionStartResolution,
  type ProviderAuthorizationReleaseResolution,
  type ProviderExecutionAbort,
  type ProviderExecutionUncertainty,
  type ProviderExecutionSettlement,
  type ArtifactDownloadAuthorization,
  type MemberArtifactDetailProjection,
  type MemberProfileProjection,
  type MemberUploadProjection,
  type MemberWorkspaceProjection,
  type PairingChallenge,
  type PairingEnrollment,
  type PairingProof,
  type InitialPairingResolutionQuery,
  type InitialPairingResolutionResult,
  type PendingUploadValidationAuthorization,
  type PublicProcessingProfileProjection,
  type StationStatusProjection,
  type JsonValue,
} from "@agng/cloud-contracts";
import postgres from "postgres";

import {
  parseSupabaseProjectOrigin,
  parseSupabaseRuntimeDatabaseUrl,
} from "./connection-contract.js";
import { materializeCloudSql, type CloudDeploymentEnvironment } from "./environment.js";
import type { CloudRuntimeLoginKind } from "./runtime-login-specs.js";

type PostgresClient = ReturnType<typeof postgres>;

// Netlify scheduled functions have a 30-second platform ceiling and their cores stop accepting
// new work after 24 seconds. A dedicated maintenance connection must therefore release locks and
// reject a stalled statement early enough for the exact claim to be reconciled in the same run.
const SCHEDULED_MAINTENANCE_STATEMENT_TIMEOUT_MILLISECONDS = 2_000;
const SCHEDULED_MAINTENANCE_CONNECT_TIMEOUT_SECONDS = 2;

export interface CloudRuntimeConnectionOptions {
  readonly url: string;
  readonly supabaseProjectUrl: string;
  readonly environment: CloudDeploymentEnvironment;
  readonly maxConnections?: number;
  readonly idleTimeoutSeconds?: number;
  readonly connectTimeoutSeconds?: number;
  readonly applicationName?: string;
}

export interface ResolvedIdentity {
  readonly memberId: string;
  readonly accountStatus: string;
  readonly privacyVersionAccepted?: string;
  readonly termsVersionAccepted?: string;
  readonly rowVersion: number;
}

export type MemberDatabaseCommand =
  | { readonly kind: "get_workspace" }
  | { readonly kind: "get_profile" }
  | { readonly kind: "get_processing_profile"; readonly profileId?: string }
  | {
      readonly kind: "update_profile";
      readonly displayName: string;
      readonly locale: string;
      readonly timezone: string;
      readonly expectedRowVersion: number;
      readonly idempotencyKey: string;
      readonly requestSha256: string;
    }
  | { readonly kind: "get_job"; readonly jobId: string }
  | { readonly kind: "get_artifact"; readonly artifactId: string }
  | { readonly kind: "get_artifact_detail"; readonly artifactId: string }
  | { readonly kind: "authorize_artifact_download"; readonly artifactId: string }
  | { readonly kind: "get_pending_upload_validation"; readonly uploadId: string }
  | { readonly kind: "get_station_status" }
  | { readonly kind: "list_jobs"; readonly limit?: number }
  | { readonly kind: "list_artifacts"; readonly limit?: number }
  | { readonly kind: "list_memories"; readonly limit?: number }
  | { readonly kind: "list_uploads"; readonly limit?: number }
  | {
      readonly kind: "save_memory";
      readonly memoryId: string;
      readonly artifactId: string;
      readonly displayName: string;
      readonly idempotencyKey: string;
      readonly requestSha256: string;
    }
  | {
      readonly kind: "forget_memory";
      readonly memoryId: string;
      readonly expectedRowVersion: number;
      readonly idempotencyKey: string;
      readonly requestSha256: string;
    }
  | {
      readonly kind: "pin_artifact" | "unpin_artifact";
      readonly artifactId: string;
      readonly expectedRowVersion: number;
      readonly idempotencyKey: string;
      readonly requestSha256: string;
    }
  | {
      readonly kind: "request_artifact_deletion";
      readonly artifactId: string;
      readonly expectedRowVersion: number;
      readonly idempotencyKey: string;
      readonly requestSha256: string;
    }
  | { readonly kind: "cleanup_retention"; readonly limit?: number }
  | {
      readonly kind: "accept_policies";
      readonly privacyVersion: string;
      readonly termsVersion: string;
      readonly idempotencyKey: string;
      readonly requestSha256: string;
    }
  | {
      readonly kind: "reserve_upload";
      readonly uploadId: string;
      readonly idempotencyKey: string;
      readonly requestSha256: string;
      readonly storageObjectKey: string;
      readonly displayName: string;
      readonly declaredMediaType: string;
      readonly declaredBytes: number;
      readonly expectedSha256: string;
      readonly uploadRightsAffirmation: "I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT";
      readonly providerCapabilityLifetimeSeconds: number;
    }
  | {
      readonly kind: "finalize_upload";
      readonly uploadId: string;
      readonly idempotencyKey: string;
      readonly requestSha256: string;
      readonly expectedRowVersion: number;
      readonly actualBytes: number;
      readonly actualSha256: string;
      readonly detectedMediaType: string;
      readonly safeValidationCode: string;
    }
  | {
      readonly kind: "submit_job";
      readonly submission: JobSubmission;
      readonly requestSha256: string;
    }
  | {
      readonly kind: "cancel_job";
      readonly jobId: string;
      readonly expectedRowVersion: number;
      readonly idempotencyKey: string;
      readonly requestSha256: string;
    }
  | {
      readonly kind: "request_account_deletion";
      readonly idempotencyKey: string;
      readonly requestSha256: string;
    };

export type MemberDatabaseResult =
  | { readonly kind: "get_workspace"; readonly workspace: MemberWorkspaceProjection }
  | { readonly kind: "get_profile"; readonly profile: MemberProfileProjection }
  | {
      readonly kind: "get_processing_profile";
      readonly profile: PublicProcessingProfileProjection | null;
    }
  | { readonly kind: "update_profile"; readonly profile: MemberProfileProjection }
  | { readonly kind: "get_job"; readonly row: MemberJobProjectionRow | null }
  | { readonly kind: "get_artifact"; readonly row: MemberArtifactProjectionRow | null }
  | { readonly kind: "get_artifact_detail"; readonly detail: MemberArtifactDetailProjection | null }
  | {
      readonly kind: "authorize_artifact_download";
      readonly authorization: ArtifactDownloadAuthorization;
    }
  | {
      readonly kind: "get_pending_upload_validation";
      readonly authorization: PendingUploadValidationAuthorization;
    }
  | { readonly kind: "get_station_status"; readonly station: StationStatusProjection }
  | { readonly kind: "list_jobs"; readonly rows: readonly MemberJobProjectionRow[] }
  | { readonly kind: "list_artifacts"; readonly rows: readonly MemberArtifactProjectionRow[] }
  | { readonly kind: "list_memories"; readonly rows: readonly MemberMemoryProjectionRow[] }
  | { readonly kind: "list_uploads"; readonly rows: readonly MemberUploadProjection[] }
  | {
      readonly kind: "save_memory";
      readonly memoryId: string;
      readonly created: boolean;
      readonly state: string;
    }
  | {
      readonly kind: "forget_memory";
      readonly memoryId: string;
      readonly state: string;
      readonly rowVersion: number;
    }
  | {
      readonly kind: "pin_artifact" | "unpin_artifact";
      readonly artifactId: string;
      readonly pinned: boolean;
      readonly state: string;
      readonly rowVersion: number;
    }
  | {
      readonly kind: "request_artifact_deletion";
      readonly artifactId: string;
      readonly state: string;
      readonly rowVersion: number;
    }
  | { readonly kind: "cleanup_retention"; readonly affected: number }
  | { readonly kind: "accept_policies"; readonly rowVersion: number }
  | {
      readonly kind: "reserve_upload";
      readonly uploadId: string;
      readonly created: boolean;
      readonly rowVersion: number;
      readonly retentionExpiresAt: string;
      readonly storageObjectKey: string;
      readonly declaredMediaType: string;
      readonly declaredBytes: number;
      readonly expectedSha256: string;
      readonly providerCapabilityMaximumBytes: number;
      readonly providerWriteCapabilityNotAfter: string;
    }
  | {
      readonly kind: "finalize_upload";
      readonly uploadId: string;
      readonly state: string;
      readonly rowVersion: number;
    }
  | {
      readonly kind: "submit_job";
      readonly jobId: string;
      readonly created: boolean;
      readonly status: string;
    }
  | {
      readonly kind: "cancel_job";
      readonly jobId: string;
      readonly status: string;
      readonly rowVersion: number;
    }
  | {
      readonly kind: "request_account_deletion";
      readonly deletionRequestId: string;
      readonly created: boolean;
      readonly localState: string;
    };

export interface MemberJobProjectionRow {
  readonly jobId: string;
  readonly state: string;
  readonly eventSequence: number;
  readonly safeStatusCode: string;
  readonly retryable: boolean;
  readonly expiresAt: string;
  readonly updatedAt: string;
  readonly rowVersion: number;
}

export interface MemberArtifactProjectionRow {
  readonly artifactId: string;
  readonly jobId: string;
  readonly artifactType: string;
  readonly sha256: string;
  readonly byteCount: number;
  readonly state: string;
  readonly pinned: boolean;
  readonly retainedUntil?: string;
  readonly rowVersion: number;
  readonly createdAt: string;
}

export interface MemberMemoryProjectionRow {
  readonly memoryId: string;
  readonly artifactId?: string;
  readonly displayName: string;
  readonly state: string;
  readonly savedAt: string;
  readonly forgottenAt?: string;
  readonly rowVersion: number;
}

interface StationStatusRow {
  readonly state: string;
  readonly last_heartbeat_at: string | null;
  readonly safe_build_identity: string | null;
  readonly bounded_capacity: number;
  readonly bounded_queue_depth: number;
  readonly updated_at: string;
}

export interface CloudPortalDatabase {
  close(): Promise<void>;
  getPublicStationStatus(): Promise<StationStatusProjection>;
  resolveIdentitySubject(subject: string): Promise<ResolvedIdentity | null>;
  registerIdentitySubject(
    subject: string,
    subjectSha256: string,
  ): Promise<{
    memberId: string;
    created: boolean;
  }>;
  bindPairingOperator(input: {
    subject: string;
    subjectSha256: string;
    authorizationSha256: string;
    verifiedRole: "station_pairer";
  }): Promise<{ bindingId: string; created: boolean }>;
  createPairingSession(subjectSha256: string, enrollment: PairingEnrollment): Promise<string>;
  issuePairingChallenge(input: {
    subjectSha256: string;
    enrollmentId: string;
    oneTimeCode: string;
    requestSha256: string;
    lifetimeSeconds?: number;
  }): Promise<PairingChallenge>;
  consumePairingProof(input: {
    subjectSha256: string;
    challenge: PairingChallenge;
    proof: PairingProof;
    requestSha256: string;
  }): Promise<{
    deviceId: string;
    keyVersion: number;
    publicKeySha256: string;
    pairedAt: string;
    requiresSessionRefresh: true;
  }>;
  resolveInitialPairing(input: {
    readonly subjectSha256: string;
    readonly query: InitialPairingResolutionQuery;
  }): Promise<InitialPairingResolutionResult>;
  assertDeviceKeyCeremonyOperator(input: {
    readonly subjectSha256: string;
    readonly commandId?: string;
    readonly ceremonyId?: string;
    readonly deviceId?: string;
  }): Promise<void>;
  stageDeviceRepairAuthority(input: {
    readonly subjectSha256: string;
    readonly request: DeviceRepairAuthorityRequest;
  }): Promise<DeviceRepairAuthorityResult>;
  authorizeDeviceKeyCeremony(input: {
    readonly subjectSha256: string;
    readonly commandId: string;
    readonly lifetimeSeconds?: number;
  }): Promise<DeviceKeyCeremonyAuthorizationReceipt>;
  createDeviceKeyCeremonySession(input: {
    readonly subjectSha256: string;
    readonly enrollment: DeviceKeyCeremonyEnrollment;
  }): Promise<string>;
  issueDeviceKeyCeremonyChallenge(input: {
    readonly subjectSha256: string;
    readonly enrollment: DeviceKeyCeremonyEnrollment;
    readonly requestSha256: string;
    readonly lifetimeSeconds?: number;
  }): Promise<DeviceKeyCeremonyChallenge>;
  confirmDeviceKeyCeremony(input: {
    readonly subjectSha256: string;
    readonly challenge: DeviceKeyCeremonyChallenge;
    readonly proof: DeviceKeyCeremonyProof;
    readonly requestSha256: string;
  }): Promise<DeviceKeyCeremonyConfirmation>;
  recoverDeviceKeyCeremonyConfirmation(input: {
    readonly subjectSha256: string;
    readonly query: DeviceKeyCeremonyConfirmationQuery;
  }): Promise<DeviceKeyCeremonyRecoveryResult>;
  resolveDeviceKeyCeremonyPreProof(input: {
    readonly subjectSha256: string;
    readonly query: DeviceKeyCeremonyPreProofResolutionQuery;
  }): Promise<DeviceKeyCeremonyPreProofResolutionResult>;
  executeMemberCommand(
    memberId: string,
    command: MemberDatabaseCommand,
  ): Promise<MemberDatabaseResult>;
}

export interface SignedDeviceDispatchInput {
  readonly envelope: BridgeOperationEnvelope;
  readonly exactBodyBytes: Uint8Array;
  readonly signature: string;
  readonly timestamp: string;
  readonly nonce: string;
  readonly keyVersion: number;
  readonly canonicalQuery?: readonly {
    readonly name: "after_sequence" | "cursor" | "limit" | "wait_seconds";
    readonly value: string;
  }[];
}

export type DeviceDatabaseResult =
  | { readonly operation: "heartbeat"; readonly accepted: true }
  | {
      readonly operation: "claim_job";
      readonly leaseToken?: string;
      readonly row?: DeviceClaimRow;
      readonly mailbox: ClaimMailboxResponse;
    }
  | {
      readonly operation: "authorize_ingress_download";
      readonly authorization: IngressDownloadAuthorization;
    }
  | {
      readonly operation: "authorize_provider_execution";
      readonly authorization: ProviderExecutionAuthorization;
    }
  | {
      readonly operation: "begin_provider_execution";
      readonly start: ProviderExecutionStartResolution;
    }
  | {
      readonly operation: "release_provider_authorization";
      readonly release: ProviderAuthorizationReleaseResolution;
    }
  | {
      readonly operation: "abort_provider_execution_before_call";
      readonly abort: ProviderExecutionAbort;
    }
  | {
      readonly operation: "report_provider_execution_uncertain";
      readonly uncertainty: ProviderExecutionUncertainty;
    }
  | {
      readonly operation: "settle_provider_execution";
      readonly settlement: ProviderExecutionSettlement;
    }
  | {
      readonly operation: "fetch_control_snapshot";
      readonly snapshot: ControlSnapshotProjection;
    }
  | {
      readonly operation: "renew_lease";
      readonly renewal: LeaseRenewalResult;
    }
  | {
      readonly operation: "acknowledge_local_acceptance" | "append_progress";
      readonly advance: JobAdvanceResult;
    }
  | {
      readonly operation: "deliver_result";
      readonly preparation: JobDeliveryPreparation;
    }
  | {
      readonly operation: "execute_owner_command";
      readonly mutation: DeviceMutationResult;
      readonly ownerAction?: OwnerActionResult;
      readonly ownerExportDocument?: OwnerMemberExportRetrieval;
    }
  | {
      readonly operation: Exclude<
        BridgeOperationEnvelope["operation"],
        | "heartbeat"
        | "claim_job"
        | "authorize_ingress_download"
        | "authorize_provider_execution"
        | "begin_provider_execution"
        | "report_provider_execution_uncertain"
        | "abort_provider_execution_before_call"
        | "release_provider_authorization"
        | "settle_provider_execution"
        | "fetch_control_snapshot"
        | "renew_lease"
        | "acknowledge_local_acceptance"
        | "append_progress"
        | "deliver_result"
        | "execute_owner_command"
      >;
      readonly rows: readonly Record<string, string | number | boolean | null>[];
    };

export type DeviceClaimRow = ClaimedJobPayload;

export interface CloudBridgeDatabase {
  close(): Promise<void>;
  dispatchSignedRequest(input: SignedDeviceDispatchInput): Promise<DeviceDatabaseResult>;
  finalizePreparedDelivery(input: {
    readonly deviceId: string;
    readonly operationId: string;
    readonly idempotencyKey: string;
    readonly deliveryId: string;
    readonly requestSha256: string;
    readonly observedObjectKey: string;
    readonly observedContentType: "text/markdown";
    readonly observedBytes: number;
    readonly observedSha256: string;
  }): Promise<JobDeliveryResult>;
}

export interface CloudOwnerExportDatabase {
  close(): Promise<void>;
  claimExport(lifetimeSeconds?: number): Promise<OwnerMemberExportClaim | null>;
  finalizeExport(input: {
    readonly claimId: string;
    readonly claimToken: string;
    readonly observedObjectKey: string;
    readonly observedMediaType: "application/json";
    readonly observedBytes: number;
    readonly observedSha256: string;
  }): Promise<OwnerMemberExportFinalizeResult>;
  failExport(input: {
    readonly claimId: string;
    readonly claimToken: string;
    readonly safeCode: string;
  }): Promise<OwnerMemberExportFinalizeResult>;
}

export interface CloudMaintenanceDatabase {
  close(): Promise<void>;
  cleanupRetention(limit?: number): Promise<CloudMaintenanceResult>;
}

export interface CloudMaintenanceResult {
  readonly affected: number;
  readonly jobsExpiredOrCancellationRequested: number;
  readonly retentionTransitions: number;
  readonly quotaReservationsExpired: number;
  readonly providerAuthorizationsReleased: number;
  readonly deviceNoncesDeleted: number;
  readonly pairingRecordsDeleted: number;
  readonly egressPreparationsQueuedForDeletion: number;
  readonly ownerExportsQueuedForDeletion: number;
}

export interface CloudDeletionMaintenanceDatabase {
  close(): Promise<void>;
  claimDeletionWork(lifetimeSeconds?: number): Promise<DeletionMaintenanceClaim | null>;
  acknowledgeDeletionWork(input: {
    readonly claimId: string;
    readonly claimToken: string;
    readonly outcome: "applied" | "already_absent";
    readonly safeCode: string;
  }): Promise<DeletionMaintenanceResult>;
  failDeletionWork(input: {
    readonly claimId: string;
    readonly claimToken: string;
    readonly safeCode: string;
  }): Promise<DeletionMaintenanceResult>;
  claimStorageCleanup(lifetimeSeconds?: number): Promise<OrdinaryStorageCleanupClaim | null>;
  acknowledgeStorageCleanup(input: {
    readonly claimId: string;
    readonly claimToken: string;
    readonly outcome: "applied" | "already_absent";
    readonly safeCode: string;
  }): Promise<OrdinaryStorageCleanupResult>;
  failStorageCleanup(input: {
    readonly claimId: string;
    readonly claimToken: string;
    readonly safeCode: string;
  }): Promise<OrdinaryStorageCleanupResult>;
}

export function createCloudPortalDatabase(
  options: CloudRuntimeConnectionOptions,
): CloudPortalDatabase {
  const client = createRuntimeClient(options, "agng-cloud-portal", "portal");
  const portalTransaction = async <T>(
    action: (transaction: postgres.TransactionSql) => Promise<T>,
  ): Promise<T> =>
    (await client.begin(async (transaction) => {
      await transaction.unsafe("set local role cloud_portal_runtime");
      return action(transaction);
    })) as T;

  return {
    close: () => client.end({ timeout: 5 }),
    async getPublicStationStatus() {
      const [row] = await portalTransaction(
        (transaction) =>
          transaction<StationStatusRow[]>`
          select state, last_heartbeat_at, safe_build_identity, bounded_capacity,
            bounded_queue_depth, updated_at
          from cloud_control.station_status where singleton
        `,
      );
      if (!row) throw new Error("Station status unavailable");
      return stationStatusProjection(row);
    },
    async resolveIdentitySubject(subject) {
      const rows = await portalTransaction(
        (transaction) =>
          transaction<
            {
              member_id: string;
              account_status: string;
              privacy_version_accepted: string | null;
              terms_version_accepted: string | null;
              row_version: number;
            }[]
          >`select * from cloud_private.resolve_identity_subject(${subject})`,
      );
      const row = rows[0];
      return row
        ? {
            memberId: row.member_id,
            accountStatus: row.account_status,
            ...(row.privacy_version_accepted === null
              ? {}
              : { privacyVersionAccepted: row.privacy_version_accepted }),
            ...(row.terms_version_accepted === null
              ? {}
              : { termsVersionAccepted: row.terms_version_accepted }),
            rowVersion: Number(row.row_version),
          }
        : null;
    },
    async registerIdentitySubject(subject, subjectSha256) {
      const [row] = await portalTransaction(
        (transaction) =>
          transaction<{ member_id: string; created: boolean }[]>`
          select * from cloud_private.register_identity_subject(${subject}, ${subjectSha256})
        `,
      );
      if (!row) throw new Error("Identity registration returned no result");
      return { memberId: row.member_id, created: row.created };
    },
    async bindPairingOperator(input) {
      if (input.verifiedRole !== "station_pairer")
        throw new Error("Verified station_pairer role required");
      const [row] = await portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${input.subjectSha256})`;
        return transaction<{ binding_id: string; created: boolean }[]>`
          select * from cloud_private.bind_pairing_operator(
            ${input.subject}, ${input.subjectSha256}, ${input.authorizationSha256}
          )
        `;
      });
      if (!row) throw new Error("Pairing operator binding returned no result");
      return { bindingId: row.binding_id, created: row.created };
    },
    async createPairingSession(subjectSha256, candidate) {
      const enrollment = PairingEnrollmentSchema.parse(candidate);
      if (enrollment.keyVersion !== 1)
        throw new Error("Initial station pairing requires key version 1");
      const publicKey = Buffer.from(enrollment.publicKey, "base64url");
      const codeSha256 = sha256Hex(enrollment.oneTimeCode);
      const [row] = await portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${subjectSha256})`;
        return transaction<{ enrollment_id: string }[]>`
          select cloud_private.create_pairing_session(
            ${enrollment.enrollmentId}::uuid, ${codeSha256}, ${enrollment.deviceId}::uuid,
            ${publicKey}, ${enrollment.publicKeySha256}, ${CLOUD_PROTOCOL_MAJOR}, 0,
            ${enrollment.buildIdentity}, ${enrollment.expiresAt}::timestamptz
          ) as enrollment_id
        `;
      });
      if (!row || row.enrollment_id !== enrollment.enrollmentId) {
        throw new Error("Pairing session identity mismatch");
      }
      return row.enrollment_id;
    },
    async issuePairingChallenge(input) {
      const lifetimeSeconds = input.lifetimeSeconds ?? 300;
      if (!Number.isInteger(lifetimeSeconds) || lifetimeSeconds < 30 || lifetimeSeconds > 300) {
        throw new Error("Pairing challenge lifetime must be 30-300 seconds");
      }
      const challengeBytes = randomBytes(32);
      const challenge = challengeBytes.toString("base64url");
      const challengeSha256 = sha256Hex(challengeBytes);
      const issuedAt = new Date();
      const expiresAt = new Date(issuedAt.getTime() + lifetimeSeconds * 1_000);
      const [row] = await portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${input.subjectSha256})`;
        return transaction<
          { challenge_id: string; proposed_device_id: string; key_version: number }[]
        >`
          select * from cloud_private.issue_pairing_challenge_v2(
            ${input.enrollmentId}::uuid, ${sha256Hex(input.oneTimeCode)}, ${challengeSha256},
            ${input.requestSha256}, ${expiresAt.toISOString()}::timestamptz
          )
        `;
      });
      if (!row) throw new Error("Pairing challenge issuance returned no result");
      return PairingChallengeSchema.parse({
        protocolVersion: CLOUD_PROTOCOL_VERSION,
        enrollmentId: input.enrollmentId,
        challengeId: row.challenge_id,
        deviceId: row.proposed_device_id,
        keyVersion: Number(row.key_version),
        challenge,
        challengeSha256,
        issuedAt: issuedAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
      });
    },
    async consumePairingProof(input) {
      const challenge = PairingChallengeSchema.parse(input.challenge);
      const proof = PairingProofSchema.parse(input.proof);
      const codeSha256 = sha256Hex(proof.oneTimeCode);
      return portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${input.subjectSha256})`;
        const [material] = await transaction<
          {
            proposed_device_id: string;
            key_version: number;
            public_key: Uint8Array;
            public_key_sha256: string;
            challenge_sha256: string;
          }[]
        >`
          select * from cloud_private.lock_pairing_proof_material(
            ${proof.enrollmentId}::uuid, ${proof.challengeId}::uuid, ${codeSha256}
          )
        `;
        if (!material) throw new Error("Pairing proof material unavailable");
        if (
          material.proposed_device_id !== proof.deviceId ||
          Number(material.key_version) !== proof.keyVersion ||
          material.public_key_sha256 !== proof.publicKeySha256 ||
          material.challenge_sha256 !== challenge.challengeSha256
        ) {
          throw new Error("Pairing proof binding mismatch");
        }
        const verified = verifyRawEd25519(
          material.public_key,
          canonicalPairingProofPayload({
            challenge,
            proof: {
              protocolVersion: proof.protocolVersion,
              enrollmentId: proof.enrollmentId,
              challengeId: proof.challengeId,
              deviceId: proof.deviceId,
              keyVersion: proof.keyVersion,
              publicKey: proof.publicKey,
              publicKeySha256: proof.publicKeySha256,
              proofTimestamp: proof.proofTimestamp,
            },
          }),
          Buffer.from(proof.signature, "base64url"),
        );
        if (!verified) throw new Error("Pairing signature verification failed");
        const proofSha256 = sha256Hex(Buffer.from(proof.signature, "base64url"));
        const [result] = await transaction<
          {
            device_id: string;
            key_version: number;
            public_key_sha256: string;
            paired_at: string;
          }[]
        >`
          select * from cloud_private.consume_verified_pairing_proof(
            ${proof.enrollmentId}::uuid, ${proof.challengeId}::uuid, ${codeSha256},
            ${challenge.challengeSha256}, ${proofSha256}, ${input.requestSha256}
          )
        `;
        if (!result) throw new Error("Pairing proof consumption returned no result");
        return {
          deviceId: result.device_id,
          keyVersion: Number(result.key_version),
          publicKeySha256: result.public_key_sha256,
          pairedAt: new Date(result.paired_at).toISOString(),
          requiresSessionRefresh: true as const,
        };
      });
    },
    async resolveInitialPairing(input) {
      const query = InitialPairingResolutionQuerySchema.parse(input.query);
      const [row] = await portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${input.subjectSha256})`;
        return transaction<
          {
            outcome: "consumed" | "pending" | "terminal_unconsumed";
            request_id: string;
            enrollment_id: string;
            device_id: string;
            key_version: number;
            public_key_sha256: string;
            paired_at: string | null;
            cancelled_at: string | null;
          }[]
        >`
          select * from cloud_private.resolve_initial_pairing_v1(
            ${query.requestId}::uuid, ${query.enrollmentId}::uuid,
            ${query.deviceId}::uuid, ${query.keyVersion}, ${query.publicKeySha256},
            ${query.action === "cancel"}
          )
        `;
      });
      if (!row) throw new Error("Initial pairing resolution returned no result");
      const identity = {
        requestId: row.request_id,
        enrollmentId: row.enrollment_id,
        deviceId: row.device_id,
        keyVersion: Number(row.key_version),
        publicKeySha256: row.public_key_sha256,
      };
      if (row.outcome === "consumed") {
        if (!row.paired_at || row.cancelled_at) {
          throw new Error("Consumed initial pairing resolution is incomplete");
        }
        return InitialPairingResolutionResultSchema.parse({
          resultVersion: "agng-initial-pairing-resolution-v1",
          outcome: "consumed",
          ...identity,
          confirmation: {
            deviceId: row.device_id,
            keyVersion: Number(row.key_version),
            publicKeySha256: row.public_key_sha256,
            status: "active",
            pairedAt: new Date(row.paired_at).toISOString(),
          },
        });
      }
      if (row.outcome === "terminal_unconsumed") {
        if (row.paired_at || !row.cancelled_at) {
          throw new Error("Terminal initial pairing resolution is incomplete");
        }
        return InitialPairingResolutionResultSchema.parse({
          resultVersion: "agng-initial-pairing-resolution-v1",
          outcome: "terminal_unconsumed",
          ...identity,
          cancellationReceipt: {
            receiptVersion: "agng-initial-pairing-cancellation-v1",
            outcome: "terminal_unconsumed",
            reason: "cancelled_before_consumption",
            ...identity,
            cancelledAt: new Date(row.cancelled_at).toISOString(),
          },
        });
      }
      if (row.paired_at || row.cancelled_at) {
        throw new Error("Pending initial pairing resolution contains terminal evidence");
      }
      return InitialPairingResolutionResultSchema.parse({
        resultVersion: "agng-initial-pairing-resolution-v1",
        outcome: "pending",
        ...identity,
        safeState: "not_consumed",
      });
    },
    async assertDeviceKeyCeremonyOperator(input) {
      await portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${input.subjectSha256})`;
        const [row] = await transaction<{ authorized: boolean }[]>`
          select cloud_private.assert_device_key_ceremony_operator_v2(
            ${input.commandId ?? null}::uuid,
            ${input.ceremonyId ?? null}::uuid,
            ${input.deviceId ?? null}::uuid
          ) as authorized
        `;
        if (!row?.authorized)
          throw new Error("Device-key ceremony operator binding was not accepted");
      });
    },
    async stageDeviceRepairAuthority(input) {
      const request = DeviceRepairAuthorityRequestSchema.parse(input.request);
      const [row] = await portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${input.subjectSha256})`;
        return transaction<
          {
            command_id: string;
            ceremony_id: string;
            device_id: string;
            command_sha256: string;
            owner_confirmation_sha256: string;
            prior_key_version: number;
            prior_device_row_version: number;
            authority_expected_device_row_version: number;
            authority_row_version: number;
            outcome: "staged" | "idempotent";
          }[]
        >`
          select * from cloud_private.stage_identity_device_repair_authority_v2(
            ${request.commandId}::uuid,${request.ceremonyId}::uuid,${request.deviceId}::uuid,
            ${request.expectedDeviceRowVersion},${request.expectedKeyVersion},
            ${request.ownerConfirmationSha256},${request.idempotencyKey},
            ${request.reasonCode},${request.lifetimeSeconds}
          )
        `;
      });
      if (!row) throw new Error("Identity device-repair authority returned no result");
      return DeviceRepairAuthorityResultSchema.parse({
        resultVersion: "agng-device-repair-authority-result-v1",
        commandId: row.command_id,
        ceremonyId: row.ceremony_id,
        deviceId: row.device_id,
        commandSha256: row.command_sha256,
        ownerConfirmationSha256: row.owner_confirmation_sha256,
        priorKeyVersion: Number(row.prior_key_version),
        priorDeviceRowVersion: Number(row.prior_device_row_version),
        authorityExpectedDeviceRowVersion: Number(row.authority_expected_device_row_version),
        authorityRowVersion: Number(row.authority_row_version),
        outcome: row.outcome,
      });
    },
    async authorizeDeviceKeyCeremony(input) {
      const lifetimeSeconds = input.lifetimeSeconds ?? 300;
      if (!Number.isInteger(lifetimeSeconds) || lifetimeSeconds < 60 || lifetimeSeconds > 600) {
        throw new Error("Device-key ceremony authorization lifetime must be 60-600 seconds");
      }
      const [row] = await portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${input.subjectSha256})`;
        return transaction<{ receipt: unknown }[]>`
          select cloud_private.authorize_device_key_ceremony_v2(
            ${randomBytes(16).toString("hex")}::uuid,
            ${input.commandId}::uuid, ${lifetimeSeconds}
          ) as receipt
        `;
      });
      if (!row) throw new Error("Device-key ceremony authorization returned no receipt");
      return DeviceKeyCeremonyAuthorizationReceiptSchema.parse(row.receipt);
    },
    async createDeviceKeyCeremonySession(input) {
      const enrollment = DeviceKeyCeremonyEnrollmentSchema.parse(input.enrollment);
      const codeSha256 = sha256Hex(enrollment.oneTimeCode);
      const priorSignature = enrollment.priorKeyAuthorizationSignature;
      return portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${input.subjectSha256})`;
        const [material] = await transaction<
          { receipt_json: unknown; current_public_key: Uint8Array }[]
        >`
          select * from cloud_private.lock_device_key_ceremony_authorization_v2(
            ${enrollment.authorizationId}::uuid, ${enrollment.authorizationReceiptSha256}
          )
        `;
        if (!material) throw new Error("Device-key ceremony authorization material unavailable");
        const receipt = DeviceKeyCeremonyAuthorizationReceiptSchema.parse(material.receipt_json);
        if (
          receipt.ceremonyId !== enrollment.ceremonyId ||
          receipt.deviceId !== enrollment.deviceId ||
          receipt.ceremonyKind !== enrollment.ceremonyKind ||
          receipt.currentKeyVersion !== enrollment.currentKeyVersion ||
          receipt.nextKeyVersion !== enrollment.nextKeyVersion ||
          receipt.priorPublicKeySha256 !== enrollment.priorPublicKeySha256 ||
          receipt.commandSha256 !== enrollment.ownerCommandSha256 ||
          receipt.ownerConfirmationSha256 !== enrollment.ownerConfirmationSha256 ||
          receipt.reasonCode !== enrollment.reasonCode ||
          Date.parse(enrollment.expiresAt) > Date.parse(receipt.expiresAt)
        ) {
          throw new Error(
            "Device-key ceremony enrollment does not match its authorization receipt",
          );
        }
        if (enrollment.ceremonyKind === "rotate") {
          if (
            !priorSignature ||
            !verifyRawEd25519(
              material.current_public_key,
              canonicalPriorKeyAuthorizationPayload({
                ceremonyVersion: enrollment.ceremonyVersion,
                protocolVersion: enrollment.protocolVersion,
                ceremonyId: enrollment.ceremonyId,
                operationId: enrollment.operationId,
                authorizationId: enrollment.authorizationId,
                authorizationReceiptSha256: enrollment.authorizationReceiptSha256,
                ceremonyKind: enrollment.ceremonyKind,
                deviceId: enrollment.deviceId,
                currentKeyVersion: enrollment.currentKeyVersion,
                nextKeyVersion: enrollment.nextKeyVersion,
                expiresAt: enrollment.expiresAt,
                localDisplayIdentity: enrollment.localDisplayIdentity,
                newPublicKeyAlgorithm: enrollment.newPublicKeyAlgorithm,
                newPublicKey: enrollment.newPublicKey,
                newPublicKeySha256: enrollment.newPublicKeySha256,
                priorPublicKeySha256: enrollment.priorPublicKeySha256,
                buildIdentity: enrollment.buildIdentity,
                ownerCommandSha256: enrollment.ownerCommandSha256,
                ownerConfirmationSha256: enrollment.ownerConfirmationSha256,
                reasonCode: enrollment.reasonCode,
              }),
              Buffer.from(priorSignature, "base64url"),
            )
          ) {
            throw new Error("Current device key did not authorize rotation");
          }
        }
        const [row] = await transaction<{ ceremony_id: string }[]>`
          select cloud_private.create_device_key_ceremony_session_v2(
            ${enrollment.authorizationId}::uuid, ${enrollment.authorizationReceiptSha256},
            ${enrollment.ceremonyId}::uuid, ${enrollment.operationId}::uuid,
            ${enrollment.deviceId}::uuid, ${enrollment.ceremonyKind},
            ${enrollment.currentKeyVersion}, ${enrollment.nextKeyVersion},
            ${enrollment.priorPublicKeySha256},
            ${Buffer.from(enrollment.newPublicKey, "base64url")},
            ${enrollment.newPublicKeySha256}, ${codeSha256}, ${enrollment.buildIdentity},
            ${priorSignature === undefined ? null : sha256Hex(Buffer.from(priorSignature, "base64url"))},
            ${enrollment.expiresAt}::timestamptz
          ) as ceremony_id
        `;
        if (!row || row.ceremony_id !== enrollment.ceremonyId) {
          throw new Error("Device-key ceremony session identity mismatch");
        }
        return row.ceremony_id;
      });
    },
    async issueDeviceKeyCeremonyChallenge(input) {
      const enrollment = DeviceKeyCeremonyEnrollmentSchema.parse(input.enrollment);
      const lifetimeSeconds = input.lifetimeSeconds ?? 120;
      if (!Number.isInteger(lifetimeSeconds) || lifetimeSeconds < 30 || lifetimeSeconds > 300) {
        throw new Error("Device-key ceremony challenge lifetime must be 30-300 seconds");
      }
      const challengeBytes = randomBytes(32);
      const challenge = challengeBytes.toString("base64url");
      const challengeSha256 = sha256Hex(challengeBytes);
      const challengeId = `${randomBytes(4).toString("hex")}-${randomBytes(2).toString("hex")}-4${randomBytes(2).toString("hex").slice(1)}-8${randomBytes(2).toString("hex").slice(1)}-${randomBytes(6).toString("hex")}`;
      const expiresAt = new Date(
        Math.min(Date.now() + lifetimeSeconds * 1_000, Date.parse(enrollment.expiresAt)),
      );
      const [row] = await portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${input.subjectSha256})`;
        return transaction<
          {
            challenge_id: string;
            challenge_value: string;
            challenge_sha256: string;
            issued_at: string;
            expires_at: string;
          }[]
        >`
          select * from cloud_private.issue_device_key_ceremony_challenge_v2(
            ${enrollment.ceremonyId}::uuid, ${challengeId}::uuid,
            ${challenge}, ${sha256Hex(enrollment.oneTimeCode)}, ${challengeSha256},
            ${input.requestSha256}, ${expiresAt.toISOString()}::timestamptz
          )
        `;
      });
      if (!row) throw new Error("Device-key ceremony challenge issuance returned no result");
      return DeviceKeyCeremonyChallengeSchema.parse({
        challengeVersion: "agng-device-key-ceremony-challenge-v1",
        protocolVersion: enrollment.protocolVersion,
        ceremonyId: enrollment.ceremonyId,
        operationId: enrollment.operationId,
        challengeId: row.challenge_id,
        authorizationId: enrollment.authorizationId,
        authorizationReceiptSha256: enrollment.authorizationReceiptSha256,
        ceremonyKind: enrollment.ceremonyKind,
        deviceId: enrollment.deviceId,
        currentKeyVersion: enrollment.currentKeyVersion,
        nextKeyVersion: enrollment.nextKeyVersion,
        newPublicKeySha256: enrollment.newPublicKeySha256,
        ownerConfirmationSha256: enrollment.ownerConfirmationSha256,
        challenge: row.challenge_value,
        challengeSha256: row.challenge_sha256,
        issuedAt: new Date(row.issued_at).toISOString(),
        expiresAt: new Date(row.expires_at).toISOString(),
      });
    },
    async confirmDeviceKeyCeremony(input) {
      const challenge = DeviceKeyCeremonyChallengeSchema.parse(input.challenge);
      const proof = DeviceKeyCeremonyProofSchema.parse(input.proof);
      return portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${input.subjectSha256})`;
        const codeSha256 = sha256Hex(proof.oneTimeCode);
        const [material] = await transaction<
          {
            receipt_json: unknown;
            new_public_key: Uint8Array;
            challenge_value: string;
            challenge_sha256: string;
            proof_sha256: string | null;
            proof_request_sha256: string | null;
            ceremony_state: "challenged" | "consumed";
            current_device_row_version: number;
          }[]
        >`
          select * from cloud_private.lock_device_key_ceremony_proof_v2(
            ${proof.ceremonyId}::uuid, ${proof.challengeId}::uuid, ${codeSha256}
          )
        `;
        if (!material) throw new Error("Device-key ceremony proof material unavailable");
        const receipt = DeviceKeyCeremonyAuthorizationReceiptSchema.parse(material.receipt_json);
        const expectedCurrentRowVersion =
          receipt.expectedDeviceRowVersion +
          (material.ceremony_state === "consumed"
            ? receipt.ceremonyKind === "rotate"
              ? 2
              : 1
            : receipt.ceremonyKind === "rotate"
              ? 1
              : 0);
        const proofSha256 = sha256Hex(Buffer.from(proof.signature, "base64url"));
        if (
          receipt.authorizationId !== proof.authorizationId ||
          receipt.receiptSha256 !== proof.authorizationReceiptSha256 ||
          expectedCurrentRowVersion !== Number(material.current_device_row_version) ||
          material.challenge_value !== challenge.challenge ||
          material.challenge_sha256 !== challenge.challengeSha256 ||
          (material.ceremony_state === "consumed" &&
            (material.proof_sha256 !== proofSha256 ||
              material.proof_request_sha256 !== input.requestSha256)) ||
          (material.ceremony_state === "challenged" &&
            (material.proof_sha256 !== null || material.proof_request_sha256 !== null))
        ) {
          throw new Error("Device-key ceremony proof authorization mismatch");
        }
        const verified = verifyRawEd25519(
          material.new_public_key,
          canonicalDeviceKeyCeremonyProofPayload({
            challenge,
            proof: {
              ceremonyVersion: proof.ceremonyVersion,
              protocolVersion: proof.protocolVersion,
              ceremonyId: proof.ceremonyId,
              operationId: proof.operationId,
              challengeId: proof.challengeId,
              authorizationId: proof.authorizationId,
              authorizationReceiptSha256: proof.authorizationReceiptSha256,
              ceremonyKind: proof.ceremonyKind,
              deviceId: proof.deviceId,
              currentKeyVersion: proof.currentKeyVersion,
              nextKeyVersion: proof.nextKeyVersion,
              newPublicKey: proof.newPublicKey,
              newPublicKeySha256: proof.newPublicKeySha256,
              ownerConfirmationSha256: proof.ownerConfirmationSha256,
              proofTimestamp: proof.proofTimestamp,
            },
          }),
          Buffer.from(proof.signature, "base64url"),
        );
        if (!verified) throw new Error("New device key proof signature verification failed");
        const [row] = await transaction<
          {
            authorization_id: string;
            authorization_receipt_sha256: string;
            operation_id: string;
            ceremony_kind: "rotate" | "re_pair";
            device_id: string;
            prior_key_version: number;
            active_key_version: number;
            prior_public_key_sha256: string;
            active_public_key_sha256: string;
            owner_confirmation_sha256: string;
            expected_device_row_version: number;
            device_row_version: number;
            activated_at: string;
            outcome: "activated" | "idempotent";
          }[]
        >`
          select * from cloud_private.consume_verified_device_key_ceremony_v2(
            ${proof.ceremonyId}::uuid, ${proof.challengeId}::uuid, ${codeSha256},
            ${challenge.challengeSha256}, ${proofSha256},
            ${input.requestSha256}
          )
        `;
        if (!row) throw new Error("Device-key ceremony confirmation returned no result");
        if (Number(row.expected_device_row_version) !== receipt.expectedDeviceRowVersion) {
          throw new Error("Device-key ceremony confirmation row-version binding mismatch");
        }
        return DeviceKeyCeremonyConfirmationSchema.parse({
          resultVersion: "agng-device-key-ceremony-confirmation-v1",
          ceremonyId: proof.ceremonyId,
          operationId: row.operation_id,
          authorizationId: row.authorization_id,
          authorizationReceiptSha256: row.authorization_receipt_sha256,
          ceremonyKind: row.ceremony_kind,
          deviceId: row.device_id,
          priorKeyVersion: Number(row.prior_key_version),
          activeKeyVersion: Number(row.active_key_version),
          priorPublicKeySha256: row.prior_public_key_sha256,
          activePublicKeySha256: row.active_public_key_sha256,
          ownerConfirmationSha256: row.owner_confirmation_sha256,
          expectedDeviceRowVersion: Number(row.expected_device_row_version),
          deviceRowVersion: Number(row.device_row_version),
          outcome: row.outcome,
          activatedAt: new Date(row.activated_at).toISOString(),
          requiresSessionRefresh: true,
        });
      });
    },
    async recoverDeviceKeyCeremonyConfirmation(input) {
      const query = DeviceKeyCeremonyConfirmationQuerySchema.parse(input.query);
      const queryJson = canonicalizeJson(query);
      const querySha256 = deviceKeyCeremonyRecoveryQuerySha256(query);
      const recovered = await portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${input.subjectSha256})`;
        const [resolution] = await transaction<
          {
            status: "confirmed" | "pending" | "terminal_unconsumed";
            query_sha256: string;
            terminal_status: "expired" | "cancelled" | "failed" | null;
            terminal_at: string | null;
          }[]
        >`
          select * from cloud_private.resolve_device_key_ceremony_recovery_v1(
            ${queryJson}, ${querySha256}
          )
        `;
        if (!resolution) throw new Error("Device-key ceremony recovery returned no result");
        if (resolution.status !== "confirmed") {
          return { resolution, confirmation: undefined };
        }
        const [confirmation] = await transaction<
          {
            authorization_id: string;
            authorization_receipt_sha256: string;
            operation_id: string;
            ceremony_kind: "rotate" | "re_pair";
            device_id: string;
            prior_key_version: number;
            active_key_version: number;
            prior_public_key_sha256: string;
            active_public_key_sha256: string;
            owner_confirmation_sha256: string;
            expected_device_row_version: number;
            device_row_version: number;
            activated_at: string;
          }[]
        >`
          select * from cloud_private.lookup_device_key_ceremony_confirmation_v2(
            ${query.authorizationId}::uuid,${query.authorizationReceiptSha256},
            ${query.ceremonyId}::uuid,${query.operationId}::uuid,${query.commandId}::uuid,
            ${query.commandSha256},${query.ceremonyKind},${query.deviceId}::uuid,
            ${query.currentKeyVersion},${query.nextKeyVersion},${query.priorPublicKeySha256},
            ${query.newPublicKeySha256},${query.ownerConfirmationSha256},
            ${query.expectedDeviceRowVersion},${query.challengeId}::uuid,
            ${query.challengeSha256},${query.proofSha256}
          )
        `;
        if (!confirmation) {
          throw new Error("Confirmed device-key recovery has no durable confirmation");
        }
        return { resolution, confirmation };
      });
      if (recovered.resolution.status === "confirmed") {
        const confirmation = recovered.confirmation;
        if (!confirmation) throw new Error("Confirmed device-key recovery is incomplete");
        return parseDeviceKeyCeremonyRecoveryResultForQuery({
          query,
          result: {
            resultVersion: "agng-device-key-ceremony-recovery-v1",
            status: "confirmed",
            querySha256: recovered.resolution.query_sha256,
            confirmation: DeviceKeyCeremonyConfirmationSchema.parse({
              resultVersion: "agng-device-key-ceremony-confirmation-v1",
              ceremonyId: query.ceremonyId,
              operationId: confirmation.operation_id,
              authorizationId: confirmation.authorization_id,
              authorizationReceiptSha256: confirmation.authorization_receipt_sha256,
              ceremonyKind: confirmation.ceremony_kind,
              deviceId: confirmation.device_id,
              priorKeyVersion: Number(confirmation.prior_key_version),
              activeKeyVersion: Number(confirmation.active_key_version),
              priorPublicKeySha256: confirmation.prior_public_key_sha256,
              activePublicKeySha256: confirmation.active_public_key_sha256,
              ownerConfirmationSha256: confirmation.owner_confirmation_sha256,
              expectedDeviceRowVersion: Number(confirmation.expected_device_row_version),
              deviceRowVersion: Number(confirmation.device_row_version),
              outcome: "idempotent",
              activatedAt: new Date(confirmation.activated_at).toISOString(),
              requiresSessionRefresh: true,
            }),
          },
        });
      }
      if (recovered.resolution.status === "terminal_unconsumed") {
        if (!recovered.resolution.terminal_status || !recovered.resolution.terminal_at) {
          throw new Error("Terminal device-key recovery receipt is incomplete");
        }
        return parseDeviceKeyCeremonyRecoveryResultForQuery({
          query,
          result: {
            resultVersion: "agng-device-key-ceremony-recovery-v1",
            status: "terminal_unconsumed",
            querySha256: recovered.resolution.query_sha256,
            terminalStatus: recovered.resolution.terminal_status,
            terminalAt: new Date(recovered.resolution.terminal_at).toISOString(),
          },
        });
      }
      if (recovered.resolution.terminal_status || recovered.resolution.terminal_at) {
        throw new Error("Pending device-key recovery contains terminal evidence");
      }
      return parseDeviceKeyCeremonyRecoveryResultForQuery({
        query,
        result: {
          resultVersion: "agng-device-key-ceremony-recovery-v1",
          status: "pending",
          querySha256: recovered.resolution.query_sha256,
        },
      });
    },
    async resolveDeviceKeyCeremonyPreProof(input) {
      const query = DeviceKeyCeremonyPreProofResolutionQuerySchema.parse(input.query);
      const queryJson = canonicalizeJson(query);
      const querySha256 = deviceKeyCeremonyPreProofResolutionQuerySha256(query);
      const [row] = await portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_verified_pairing_context(${input.subjectSha256})`;
        return transaction<
          {
            status: "terminal_unconsumed";
            query_sha256: string;
            terminal_status: "expired" | "cancelled" | "failed" | null;
            terminal_at: string | null;
          }[]
        >`
          select * from cloud_private.resolve_device_key_ceremony_pre_proof_v1(
            ${queryJson}, ${querySha256}
          )
        `;
      });
      if (!row || !row.terminal_status || !row.terminal_at) {
        throw new Error("Device-key pre-proof resolution returned no terminal receipt");
      }
      return parseDeviceKeyCeremonyPreProofResolutionResult({
        query,
        result: {
          resultVersion: "agng-device-key-pre-proof-resolution-v1",
          status: row.status,
          querySha256: row.query_sha256,
          terminalStatus: row.terminal_status,
          terminalAt: new Date(row.terminal_at).toISOString(),
        },
      });
    },
    async executeMemberCommand(memberId, command) {
      return portalTransaction(async (transaction) => {
        await transaction`select cloud_private.set_member_context(${memberId}::uuid)`;
        switch (command.kind) {
          case "get_workspace": {
            const [row] = await transaction<
              {
                account_status: string;
                privacy_version_accepted: string | null;
                terms_version_accepted: string | null;
                current_privacy_version: string | null;
                current_terms_version: string | null;
                display_name: string;
                locale: string;
                timezone: string;
                conversation_projection_enabled: boolean;
                memory_enabled: boolean;
                default_retention_days: number;
                quota_version: number | null;
                max_file_bytes: number | null;
                max_files_per_job: number | null;
                max_queued_or_running_jobs: number | null;
                max_result_bytes: number | null;
                provider_jobs_remaining: number | null;
                provider_tokens_remaining: number | null;
                provider_budget_remaining: number | null;
                updated_at: string;
              }[]
            >`
              select member.account_status, member.privacy_version_accepted,
                member.terms_version_accepted, controls.current_privacy_version,
                controls.current_terms_version, profile.display_name, profile.locale,
                profile.timezone, settings.conversation_projection_enabled,
                settings.memory_enabled, settings.default_retention_days,
                quota.version as quota_version, quota.max_file_bytes, quota.max_files_per_job,
                quota.max_queued_or_running_jobs, quota.max_result_bytes,
                greatest(quota.max_provider_jobs_per_day - coalesce(counter.provider_jobs_day, 0), 0) as provider_jobs_remaining,
                greatest(quota.provider_token_limit - coalesce(counter.provider_tokens_reserved_day, 0) - coalesce(counter.provider_tokens_used_day, 0), 0) as provider_tokens_remaining,
                greatest(quota.provider_budget_microusd - coalesce(counter.provider_microusd_reserved_month, 0) - coalesce(counter.provider_microusd_used_month, 0), 0) as provider_budget_remaining,
                greatest(member.updated_at, profile.updated_at, settings.updated_at) as updated_at
              from cloud_control.members member
              join cloud_control.member_profiles profile on profile.member_id = member.id
              join cloud_control.member_settings settings on settings.member_id = member.id
              cross join cloud_control.global_controls controls
              left join cloud_control.quota_profiles quota on quota.id = member.quota_profile_id
              left join cloud_private.member_quota_counters counter on counter.member_id = member.id
              where member.id = ${memberId}::uuid and controls.singleton
            `;
            if (!row) throw new Error("Member workspace unavailable");
            const workspace = MemberWorkspaceProjectionSchema.parse({
              projectionVersion: "agng-member-workspace-v1",
              accountStatus: row.account_status,
              currentPolicyAccepted:
                row.current_privacy_version !== null &&
                row.current_terms_version !== null &&
                row.privacy_version_accepted === row.current_privacy_version &&
                row.terms_version_accepted === row.current_terms_version,
              ...(row.current_privacy_version === null || row.current_terms_version === null
                ? {}
                : {
                    currentPolicy: {
                      privacyVersion: row.current_privacy_version,
                      termsVersion: row.current_terms_version,
                    },
                  }),
              profile: {
                displayName: row.display_name,
                locale: row.locale,
                timezone: row.timezone,
              },
              settings: {
                conversationProjectionEnabled: row.conversation_projection_enabled,
                memoryEnabled: row.memory_enabled,
                defaultRetentionDays: Number(row.default_retention_days),
              },
              ...(row.quota_version === null
                ? {}
                : {
                    quota: {
                      profileVersion: Number(row.quota_version),
                      maxFileBytes: Number(row.max_file_bytes),
                      maxFilesPerJob: Number(row.max_files_per_job),
                      maxQueuedOrRunningJobs: Number(row.max_queued_or_running_jobs),
                      maxResultBytes: Number(row.max_result_bytes),
                      providerJobsRemainingToday: Number(row.provider_jobs_remaining),
                      providerTokensRemainingToday: Number(row.provider_tokens_remaining),
                      providerBudgetMicrousdRemaining: Number(row.provider_budget_remaining),
                    },
                  }),
              updatedAt: new Date(row.updated_at).toISOString(),
            });
            return { kind: command.kind, workspace };
          }
          case "get_profile": {
            const [row] = await transaction<
              {
                display_name: string;
                locale: string;
                timezone: string;
                row_version: number;
                updated_at: string;
              }[]
            >`
              select display_name, locale, timezone, row_version, updated_at
              from cloud_control.member_profiles where member_id = ${memberId}::uuid
            `;
            if (!row) throw new Error("Member profile unavailable");
            return {
              kind: command.kind,
              profile: MemberProfileProjectionSchema.parse({
                projectionVersion: "agng-member-profile-v1",
                displayName: row.display_name,
                locale: row.locale,
                timezone: row.timezone,
                rowVersion: Number(row.row_version),
                updatedAt: new Date(row.updated_at).toISOString(),
              }),
            };
          }
          case "get_processing_profile": {
            const [profileRow] = await transaction<
              {
                id: string;
                version: number;
                row_version: number;
                checksum: string;
                opaque_name: string;
                allowed_source_modes: string[];
                allowed_request_kinds: string[];
                semantic_processing_allowed: boolean;
                model_policy_id: string;
                model_policy_checksum: string;
                model_name: string;
                input_microusd_per_million_tokens: number;
                output_microusd_per_million_tokens: number;
                max_input_tokens: number;
                max_output_tokens: number;
                provider_token_limit: number;
                provider_budget_microusd: number;
                output_character_limit: number;
                citation_excerpt_limit: number;
                effective_at: string;
              }[]
            >`
              select id, version, row_version, checksum, opaque_name,
                allowed_source_modes, allowed_request_kinds,
                semantic_processing_allowed, model_policy_id, model_policy_checksum,
                model_name, input_microusd_per_million_tokens,
                output_microusd_per_million_tokens, max_input_tokens,
                max_output_tokens, provider_token_limit, provider_budget_microusd,
                output_character_limit,
                citation_excerpt_limit, effective_at
              from cloud_control.public_processing_profiles
              where state = 'published'
                and (${command.profileId ?? null}::uuid is null
                  or id = ${command.profileId ?? null}::uuid)
              order by effective_at desc, version desc limit 1
            `;
            if (!profileRow) return { kind: command.kind, profile: null };
            const [releaseRow] = await transaction<
              { id: string; version: number; row_version: number; checksum: string }[]
            >`
              select id, version, row_version, checksum
              from cloud_control.published_source_releases
              where processing_profile_id = ${profileRow.id}::uuid and state = 'published'
              order by effective_at desc, version desc limit 1
            `;
            const aliases = releaseRow
              ? await transaction<
                  {
                    opaque_alias: string;
                    public_title: string;
                    release_ordinal: number;
                    citation_excerpt_limit: number;
                  }[]
                >`
                  select opaque_alias, public_title,
                    row_number() over (order by opaque_alias) as release_ordinal,
                    citation_excerpt_limit
                  from cloud_control.published_source_aliases
                  where release_id = ${releaseRow.id}::uuid
                  order by opaque_alias limit 18
                `
              : [];
            const hasQuestion = profileRow.allowed_request_kinds.includes("chat");
            const hasArtifact = profileRow.allowed_request_kinds.some((kind) => kind !== "chat");
            const profile = PublicProcessingProfileProjectionSchema.parse({
              profileId: profileRow.id,
              version: Number(profileRow.version),
              rowVersion: Number(profileRow.row_version),
              checksum: profileRow.checksum,
              displayName: profileRow.opaque_name,
              sourceScopeModes: profileRow.allowed_source_modes,
              allowedArtifactTypes: profileRow.allowed_request_kinds.filter(
                (kind) => kind !== "chat",
              ),
              allowedRequestKinds: [
                ...(hasQuestion ? (["source_bounded_question"] as const) : []),
                ...(hasArtifact ? (["artifact_generation"] as const) : []),
              ],
              publicSources: aliases.map((alias) => ({
                alias: alias.opaque_alias,
                title: alias.public_title,
                releaseOrdinal: Number(alias.release_ordinal),
                citationExcerptCharacterLimit: Number(alias.citation_excerpt_limit),
              })),
              ...(releaseRow
                ? {
                    sourceRelease: {
                      releaseId: releaseRow.id,
                      version: Number(releaseRow.version),
                      rowVersion: Number(releaseRow.row_version),
                      checksum: releaseRow.checksum,
                    },
                  }
                : {}),
              semanticProviderProcessingAllowed: profileRow.semantic_processing_allowed,
              ...(profileRow.semantic_processing_allowed
                ? {
                    providerPolicy: {
                      modelPolicy: {
                        policyVersion: "agng-model-policy-v1" as const,
                        id: profileRow.model_policy_id,
                        model: profileRow.model_name,
                        inputMicrousdPerMillionTokens: Number(
                          profileRow.input_microusd_per_million_tokens,
                        ),
                        outputMicrousdPerMillionTokens: Number(
                          profileRow.output_microusd_per_million_tokens,
                        ),
                        checksum: profileRow.model_policy_checksum,
                      },
                      maximumInputTokens: Number(profileRow.max_input_tokens),
                      maximumOutputTokens: Number(profileRow.max_output_tokens),
                      maximumTotalTokens: Math.min(
                        Number(profileRow.provider_token_limit),
                        Number(profileRow.max_input_tokens) + Number(profileRow.max_output_tokens),
                      ),
                      maximumMicrousdPerJob: Number(profileRow.provider_budget_microusd),
                    },
                  }
                : {}),
              maxOutputCharacters: Number(profileRow.output_character_limit),
              maxCitationExcerptCharacters: Number(profileRow.citation_excerpt_limit),
              publicationState: "active",
              effectiveAt: new Date(profileRow.effective_at).toISOString(),
            });
            return { kind: command.kind, profile };
          }
          case "update_profile": {
            const [row] = await transaction<
              {
                display_name: string;
                locale: string;
                timezone: string;
                row_version: number;
                updated_at: string;
              }[]
            >`
              select * from cloud_private.update_member_profile_v3(
                ${command.displayName}, ${command.locale}, ${command.timezone},
                ${command.expectedRowVersion}, ${command.idempotencyKey},
                ${command.requestSha256}
              )
            `;
            if (!row) throw new Error("Profile update returned no result");
            return {
              kind: command.kind,
              profile: MemberProfileProjectionSchema.parse({
                projectionVersion: "agng-member-profile-v1",
                displayName: row.display_name,
                locale: row.locale,
                timezone: row.timezone,
                rowVersion: Number(row.row_version),
                updatedAt: new Date(row.updated_at).toISOString(),
              }),
            };
          }
          case "get_job": {
            const [row] = await transaction<MemberJobProjectionRow[]>`
              select job_id as "jobId", state, event_sequence as "eventSequence",
                safe_status_code as "safeStatusCode", retryable, expires_at as "expiresAt",
                updated_at as "updatedAt", row_version as "rowVersion"
              from cloud_private.get_member_job_projection(${command.jobId}::uuid)
            `;
            return { kind: command.kind, row: row ?? null };
          }
          case "get_artifact": {
            const [row] = await transaction<MemberArtifactProjectionRow[]>`
              select artifact_id as "artifactId", job_id as "jobId",
                artifact_type as "artifactType", sha256, byte_count as "byteCount", state,
                pinned, retained_until as "retainedUntil", row_version as "rowVersion",
                created_at as "createdAt"
              from cloud_private.get_member_artifact_projection(${command.artifactId}::uuid)
            `;
            return { kind: command.kind, row: row ?? null };
          }
          case "get_artifact_detail": {
            const [row] = await transaction<{ detail: unknown }[]>`
              select cloud_private.get_member_artifact_detail_v2(
                ${command.artifactId}::uuid
              ) as detail
            `;
            return {
              kind: command.kind,
              detail:
                row?.detail == null ? null : MemberArtifactDetailProjectionSchema.parse(row.detail),
            };
          }
          case "authorize_artifact_download": {
            const [row] = await transaction<
              {
                artifact_id: string;
                storage_object_key: string;
                artifact_type: string;
                byte_count: number;
                sha256: string;
              }[]
            >`select * from cloud_private.authorize_member_artifact_download(${command.artifactId}::uuid)`;
            if (!row) throw new Error("Artifact download unavailable");
            const authorization = ArtifactDownloadAuthorizationSchema.parse({
              authorizationVersion: "agng-artifact-download-authorization-v1",
              artifactId: row.artifact_id,
              opaqueObjectKey: row.storage_object_key,
              // Local resultSha256/resultBytes bind the exact UTF-8 renderedText bytes for both
              // source-bounded chat and monograph artifacts.
              mediaType: "text/markdown",
              bytes: Number(row.byte_count),
              sha256: row.sha256,
              expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
            });
            return { kind: command.kind, authorization };
          }
          case "get_pending_upload_validation": {
            const [row] = await transaction<
              {
                upload_id: string;
                storage_object_key: string;
                expected_bytes: number;
                expected_sha256: string;
                declared_media_type: string;
                row_version: number;
                retention_expires_at: string;
              }[]
            >`select * from cloud_private.authorize_member_upload_validation(${command.uploadId}::uuid)`;
            if (!row) throw new Error("Upload validation unavailable");
            const authorization = PendingUploadValidationAuthorizationSchema.parse({
              authorizationVersion: "agng-upload-validation-authorization-v1",
              uploadId: row.upload_id,
              opaqueObjectKey: row.storage_object_key,
              expectedBytes: Number(row.expected_bytes),
              expectedSha256: row.expected_sha256,
              declaredMediaType: row.declared_media_type,
              rowVersion: Number(row.row_version),
              expiresAt: new Date(row.retention_expires_at).toISOString(),
            });
            return { kind: command.kind, authorization };
          }
          case "get_station_status": {
            const [row] = await transaction<StationStatusRow[]>`
              select state, last_heartbeat_at, safe_build_identity, bounded_capacity,
                bounded_queue_depth, updated_at from cloud_control.station_status where singleton
            `;
            if (!row) throw new Error("Station status unavailable");
            const station = stationStatusProjection(row);
            return { kind: command.kind, station };
          }
          case "list_jobs": {
            const rows = await transaction<MemberJobProjectionRow[]>`
              select job_id as "jobId", state, event_sequence as "eventSequence",
                safe_status_code as "safeStatusCode", retryable, expires_at as "expiresAt",
                updated_at as "updatedAt", row_version as "rowVersion"
              from cloud_private.list_member_job_projections(${command.limit ?? 50})
            `;
            return { kind: command.kind, rows };
          }
          case "list_artifacts": {
            const rows = await transaction<MemberArtifactProjectionRow[]>`
              select artifact_id as "artifactId", job_id as "jobId",
                artifact_type as "artifactType", sha256, byte_count as "byteCount", state,
                pinned, retained_until as "retainedUntil", row_version as "rowVersion",
                created_at as "createdAt"
              from cloud_private.list_member_artifact_projections(${command.limit ?? 50})
            `;
            return { kind: command.kind, rows };
          }
          case "list_memories": {
            const rows = await transaction<MemberMemoryProjectionRow[]>`
              select memory_id as "memoryId", artifact_id as "artifactId",
                display_name as "displayName", state, saved_at as "savedAt",
                forgotten_at as "forgottenAt", row_version as "rowVersion"
              from cloud_private.list_member_memory_projections(${command.limit ?? 50})
            `;
            return { kind: command.kind, rows };
          }
          case "list_uploads": {
            const rows = await transaction<
              {
                upload_id: string;
                display_name: string;
                declared_media_type: string;
                detected_media_type: string | null;
                declared_bytes: number;
                actual_bytes: number | null;
                expected_sha256: string;
                actual_sha256: string | null;
                state: string;
                expires_at: string;
                row_version: number;
                created_at: string;
                updated_at: string;
              }[]
            >`
              select * from cloud_private.list_member_upload_projections(${command.limit ?? 50})
            `;
            return {
              kind: command.kind,
              rows: rows.map((row) =>
                MemberUploadProjectionSchema.parse({
                  projectionVersion: "agng-upload-v1",
                  uploadId: row.upload_id,
                  displayName: row.display_name,
                  declaredMediaType: row.declared_media_type,
                  ...(row.detected_media_type === null
                    ? {}
                    : { detectedMediaType: row.detected_media_type }),
                  declaredBytes: Number(row.declared_bytes),
                  ...(row.actual_bytes === null ? {} : { actualBytes: Number(row.actual_bytes) }),
                  expectedSha256: row.expected_sha256,
                  ...(row.actual_sha256 === null ? {} : { actualSha256: row.actual_sha256 }),
                  state: row.state,
                  expiresAt: new Date(row.expires_at).toISOString(),
                  rowVersion: Number(row.row_version),
                  createdAt: new Date(row.created_at).toISOString(),
                  updatedAt: new Date(row.updated_at).toISOString(),
                }),
              ),
            };
          }
          case "save_memory": {
            const [row] = await transaction<
              { memory_id: string; created: boolean; state: string }[]
            >`
              select * from cloud_private.save_named_memory(${command.memoryId}::uuid,
                ${command.artifactId}::uuid, ${command.displayName}, ${command.idempotencyKey},
                ${command.requestSha256})
            `;
            if (!row) throw new Error("Memory save returned no result");
            return {
              kind: command.kind,
              memoryId: row.memory_id,
              created: row.created,
              state: row.state,
            };
          }
          case "forget_memory": {
            const [row] = await transaction<
              { memory_id: string; state: string; row_version: number }[]
            >`
              select * from cloud_private.forget_named_memory_v2(${command.memoryId}::uuid,
                ${command.expectedRowVersion}, ${command.idempotencyKey},
                ${command.requestSha256})
            `;
            if (!row) throw new Error("Memory forget returned no result");
            return {
              kind: command.kind,
              memoryId: row.memory_id,
              state: row.state,
              rowVersion: Number(row.row_version),
            };
          }
          case "pin_artifact":
          case "unpin_artifact": {
            const [row] = await transaction<
              { artifact_id: string; pinned: boolean; state: string; row_version: number }[]
            >`
              select * from cloud_private.set_member_artifact_pin_v2(
                ${command.artifactId}::uuid, ${command.expectedRowVersion},
                ${command.kind === "pin_artifact"}, ${command.idempotencyKey},
                ${command.requestSha256}
              )
            `;
            if (!row) throw new Error("Artifact pin mutation returned no result");
            return {
              kind: command.kind,
              artifactId: row.artifact_id,
              pinned: row.pinned,
              state: row.state,
              rowVersion: Number(row.row_version),
            };
          }
          case "request_artifact_deletion": {
            const [row] = await transaction<
              { artifact_id: string; state: string; row_version: number }[]
            >`
              select * from cloud_private.request_member_artifact_deletion_v2(
                ${command.artifactId}::uuid, ${command.expectedRowVersion},
                ${command.idempotencyKey}, ${command.requestSha256}
              )
            `;
            if (!row) throw new Error("Artifact deletion request returned no result");
            return {
              kind: command.kind,
              artifactId: row.artifact_id,
              state: row.state,
              rowVersion: Number(row.row_version),
            };
          }
          case "cleanup_retention": {
            const [row] = await transaction<{ affected: number }[]>`
              select cloud_private.cleanup_member_retention_v2(${command.limit ?? 50}) as affected
            `;
            return { kind: command.kind, affected: Number(row?.affected ?? 0) };
          }
          case "accept_policies": {
            const [row] = await transaction<{ row_version: number }[]>`
              select cloud_private.accept_member_policies_v2(
                ${command.privacyVersion}, ${command.termsVersion},
                ${command.idempotencyKey}, ${command.requestSha256}
              ) as row_version
            `;
            if (!row) throw new Error("Policy acceptance returned no result");
            return { kind: command.kind, rowVersion: Number(row.row_version) };
          }
          case "reserve_upload": {
            const [row] = await transaction<
              {
                upload_id: string;
                created: boolean;
                retention_expires_at: string;
                row_version: number;
                storage_object_key: string;
                declared_media_type: string;
                declared_bytes: number;
                expected_sha256: string;
                provider_capability_maximum_bytes: number;
                provider_write_capability_not_after: string;
              }[]
            >`
              select * from cloud_private.reserve_upload_v3(
                ${command.uploadId}::uuid, ${command.idempotencyKey}, ${command.requestSha256},
                ${command.storageObjectKey}, ${command.displayName}, ${command.declaredMediaType},
                ${command.declaredBytes}, ${command.expectedSha256},
                ${command.uploadRightsAffirmation},
                ${command.providerCapabilityLifetimeSeconds}
              )
            `;
            if (!row) throw new Error("Upload reservation returned no result");
            return {
              kind: command.kind,
              uploadId: row.upload_id,
              created: row.created,
              rowVersion: Number(row.row_version),
              retentionExpiresAt: new Date(row.retention_expires_at).toISOString(),
              storageObjectKey: row.storage_object_key,
              declaredMediaType: row.declared_media_type,
              declaredBytes: Number(row.declared_bytes),
              expectedSha256: row.expected_sha256,
              providerCapabilityMaximumBytes: Number(row.provider_capability_maximum_bytes),
              providerWriteCapabilityNotAfter: new Date(
                row.provider_write_capability_not_after,
              ).toISOString(),
            };
          }
          case "finalize_upload": {
            const [row] = await transaction<
              { upload_id: string; state: string; row_version: number }[]
            >`
              select * from cloud_private.complete_upload_validation_v2(
                ${command.uploadId}::uuid, ${command.idempotencyKey}, ${command.requestSha256},
                ${command.expectedRowVersion}, ${command.actualBytes}, ${command.actualSha256},
                ${command.detectedMediaType}, ${command.safeValidationCode}
              )
            `;
            if (!row) throw new Error("Upload validation returned no result");
            return {
              kind: command.kind,
              uploadId: row.upload_id,
              state: row.state,
              rowVersion: Number(row.row_version),
            };
          }
          case "submit_job": {
            const submission = JobSubmissionSchema.parse(command.submission);
            const [profile] = await transaction<
              { id: string; version: number; semantic_processing_allowed: boolean }[]
            >`
              select id, version, semantic_processing_allowed
              from cloud_control.public_processing_profiles
              where id = ${submission.frozenProfile.profileId}::uuid
                and version = ${submission.frozenProfile.profileVersion}
                and checksum = ${submission.frozenProfile.profileChecksum}
                and state = 'published'
            `;
            if (!profile) throw new Error("Frozen processing profile is unavailable");
            const releaseId = submission.frozenProfile.releaseId ?? null;
            const releaseVersion = submission.frozenProfile.releaseVersion ?? null;
            const aliases = submission.selectedPublicSourceAliases;
            const aliasRows =
              aliases.length === 0
                ? []
                : await transaction<{ id: string; opaque_alias: string }[]>`
                  select alias.id, alias.opaque_alias
                  from cloud_control.published_source_aliases alias
                  join cloud_control.published_source_releases release on release.id = alias.release_id
                  where alias.release_id = ${releaseId}::uuid
                    and release.version = ${releaseVersion} and release.state = 'published'
                    and alias.opaque_alias = any(${aliases})
                `;
            if (
              aliasRows.length !== aliases.length ||
              new Set(aliasRows.map((row) => row.opaque_alias)).size !== aliases.length
            ) {
              throw new Error("One or more selected public source aliases are unavailable");
            }
            const [row] = await transaction<{ job_id: string; created: boolean; status: string }[]>`
              select * from cloud_private.submit_job_v2(
                ${submission.idempotencyKey}, ${command.requestSha256},
                ${jobWorkKindForRequest(
                  submission.artifactType === undefined
                    ? { requestKind: submission.requestKind }
                    : {
                        requestKind: submission.requestKind,
                        artifactType: submission.artifactType,
                      },
                )}, ${profile.id}::uuid,
                ${profile.version}, ${releaseId}::uuid,
                ${releaseVersion}, ${profile.semantic_processing_allowed},
                ${submission.uploadIds}::uuid[], ${aliasRows.map((alias) => alias.id)}::uuid[],
                ${transaction.json(submission)}
              )
            `;
            if (!row) throw new Error("Job submission returned no result");
            return {
              kind: command.kind,
              jobId: row.job_id,
              created: row.created,
              status: row.status,
            };
          }
          case "cancel_job": {
            const [row] = await transaction<
              { job_id: string; status: string; row_version: number }[]
            >`
              select * from cloud_private.request_job_cancellation_v2(
                ${command.jobId}::uuid, ${command.expectedRowVersion},
                ${command.idempotencyKey}, ${command.requestSha256}
              )
            `;
            if (!row) throw new Error("Cancellation returned no result");
            return {
              kind: command.kind,
              jobId: row.job_id,
              status: row.status,
              rowVersion: Number(row.row_version),
            };
          }
          case "request_account_deletion": {
            const [row] = await transaction<
              { deletion_request_id: string; created: boolean; local_state: string }[]
            >`
              select * from cloud_private.request_account_deletion(
                ${command.idempotencyKey}, ${command.requestSha256}
              )
            `;
            if (!row) throw new Error("Deletion request returned no result");
            return {
              kind: command.kind,
              deletionRequestId: row.deletion_request_id,
              created: row.created,
              localState: row.local_state,
            };
          }
        }
      });
    },
  };
}

export function createCloudBridgeDatabase(
  options: CloudRuntimeConnectionOptions,
): CloudBridgeDatabase {
  const client = createRuntimeClient(options, "agng-cloud-bridge-gateway", "bridge");
  return {
    close: () => client.end({ timeout: 5 }),
    async dispatchSignedRequest(input) {
      const envelope = BridgeOperationEnvelopeSchema.parse(input.envelope);
      const canonicalQuery = [...(input.canonicalQuery ?? [])];
      const request = {
        protocolVersion: envelope.protocolVersion,
        keyVersion: input.keyVersion,
        method: "POST" as const,
        canonicalPath: bridgePathForEnvelope(envelope),
        canonicalQuery,
        bodySha256: sha256Hex(input.exactBodyBytes),
        timestamp: input.timestamp,
        nonce: input.nonce,
        deviceId: envelope.deviceId,
      };
      const signingPayload = canonicalBridgeSigningPayload(request);
      const signature = Buffer.from(input.signature, "base64url");
      const nonceSha256 = sha256Hex(Buffer.from(input.nonce, "base64url"));
      const requestSha256 = sha256Hex(signingPayload);
      const signatureSha256 = sha256Hex(signature);
      return client.begin(async (transaction) => {
        await transaction.unsafe("set local role cloud_bridge_gateway_runtime");
        const [material] = await transaction<
          { public_key: Uint8Array; public_key_sha256: string; protocol_major: number }[]
        >`
          select public_key, public_key_sha256, protocol_major
          from cloud_private.lock_active_device_key(${envelope.deviceId}::uuid, ${input.keyVersion})
        `;
        if (!material || !verifyRawEd25519(material.public_key, signingPayload, signature)) {
          throw new Error("Device signature verification failed");
        }
        await transaction`
          select cloud_private.consume_verified_device_request(
            ${envelope.deviceId}::uuid, ${input.keyVersion}, ${nonceSha256}, ${requestSha256},
            ${signatureSha256}, ${request.method}, ${request.canonicalPath},
            ${canonicalBridgeQueryString(request.canonicalQuery)}, ${request.bodySha256},
            ${request.timestamp}::timestamptz, ${CLOUD_PROTOCOL_MAJOR}
          )
        `;
        if (envelope.operation === "heartbeat") {
          await transaction`
            select cloud_private.record_station_heartbeat_v2(
              ${envelope.deviceId}::uuid, ${envelope.availability}, ${CLOUD_PROTOCOL_MAJOR}, 0,
              ${envelope.buildIdentity}, ${envelope.queueSummary.queued + envelope.queueSummary.leased + envelope.queueSummary.running},
              ${envelope.capacity === "available" ? 1 : 0}, ${requestSha256}
            )
          `;
          return { operation: "heartbeat" as const, accepted: true as const };
        }
        if (envelope.operation === "claim_job") {
          const leaseToken = randomBytes(32).toString("base64url");
          const [row] = await transaction<{ mailbox: unknown }[]>`
            select cloud_private.claim_mailbox_v2(
              ${envelope.deviceId}::uuid, ${sha256Hex(leaseToken)}, ${envelope.leaseSeconds}, ${CLOUD_PROTOCOL_MAJOR}
            ) as mailbox
          `;
          if (
            !row ||
            typeof row.mailbox !== "object" ||
            row.mailbox === null ||
            Array.isArray(row.mailbox)
          ) {
            throw new Error("Claim routine returned a malformed mailbox");
          }
          const mailboxObject = row.mailbox as Record<string, unknown>;
          const rawClaim = mailboxObject.claimedJob;
          let claimedJob: ClaimedJobPayload | null = null;
          if (rawClaim !== null) {
            if (typeof rawClaim !== "object" || Array.isArray(rawClaim)) {
              throw new Error("Claim routine returned a malformed payload");
            }
            const claimObject = rawClaim as Record<string, unknown>;
            const lease = claimObject.lease;
            if (typeof lease !== "object" || lease === null || Array.isArray(lease)) {
              throw new Error("Claim routine returned a malformed lease");
            }
            claimedJob = ClaimedJobPayloadSchema.parse({
              ...claimObject,
              lease: { ...(lease as Record<string, unknown>), leaseToken },
            });
          }
          const mailbox = ClaimMailboxResponseSchema.parse({
            ...mailboxObject,
            claimedJob,
          });
          return claimedJob === null
            ? { operation: "claim_job" as const, mailbox }
            : { operation: "claim_job" as const, leaseToken, row: claimedJob, mailbox };
        }
        if (envelope.operation === "authorize_ingress_download") {
          const [row] = await transaction<
            {
              authorization_id: string;
              device_id: string;
              job_id: string;
              upload_id: string;
              object_id: string;
              storage_object_key: string;
              expected_bytes: number;
              expected_sha256: string;
              expected_media_type: string;
              expires_at: string;
            }[]
          >`
            select * from cloud_private.authorize_ingress_download_v2(
              ${envelope.deviceId}::uuid, ${envelope.operationId}::uuid,
              ${envelope.idempotencyKey}, ${envelope.jobId}::uuid,
              ${envelope.leaseTokenSha256}, ${envelope.expectedRowVersion},
              ${envelope.uploadId}::uuid, ${envelope.objectId}::uuid,
              ${envelope.opaqueObjectKey}, ${envelope.expectedBytes},
              ${envelope.expectedSha256}, ${envelope.expectedMediaType},
              ${envelope.capabilityLifetimeSeconds}
            )
          `;
          if (!row) throw new Error("Ingress download authorization returned no result");
          return {
            operation: "authorize_ingress_download" as const,
            authorization: IngressDownloadAuthorizationSchema.parse({
              authorizationVersion: "agng-ingress-download-authorization-v1",
              authorizationId: row.authorization_id,
              deviceId: row.device_id,
              jobId: row.job_id,
              uploadId: row.upload_id,
              objectId: row.object_id,
              opaqueObjectKey: row.storage_object_key,
              expectedBytes: Number(row.expected_bytes),
              expectedSha256: row.expected_sha256,
              expectedMediaType: row.expected_media_type,
              expiresAt: new Date(row.expires_at).toISOString(),
            }),
          };
        }
        if (envelope.operation === "authorize_provider_execution") {
          const [row] = await transaction<
            {
              authorization_id: string;
              device_id: string;
              job_id: string;
              member_id: string;
              lease_token_sha256: string;
              authorized_job_row_version: number;
              claim_envelope_sha256: string;
              profile_id: string;
              profile_version: number;
              profile_checksum: string;
              release_id: string | null;
              release_version: number | null;
              release_checksum: string | null;
              request_kind: "source_bounded_question" | "artifact_generation";
              model_policy_id: string;
              model_policy_checksum: string;
              model_name: string;
              input_microusd_per_million_tokens: number;
              output_microusd_per_million_tokens: number;
              maximum_input_tokens: number;
              maximum_output_tokens: number;
              maximum_total_tokens: number;
              maximum_microusd: number;
              authorization_sha256: string;
              expires_at: string;
            }[]
          >`
            select * from cloud_private.authorize_provider_execution_v2(
              ${envelope.deviceId}::uuid, ${envelope.operationId}::uuid,
              ${envelope.idempotencyKey}, ${envelope.jobId}::uuid,
              ${envelope.leaseTokenSha256}, ${envelope.expectedRowVersion},
              ${envelope.claimEnvelopeSha256}, ${envelope.frozenProfile.profileId}::uuid,
              ${envelope.frozenProfile.profileVersion}, ${envelope.frozenProfile.profileChecksum},
              ${envelope.frozenProfile.releaseId ?? null}::uuid,
              ${envelope.frozenProfile.releaseVersion ?? null},
              ${envelope.frozenProfile.releaseChecksum ?? null}, ${envelope.requestKind},
              ${envelope.modelPolicyId}, ${envelope.modelPolicyChecksum},
              ${envelope.maximumInputTokens}, ${envelope.maximumOutputTokens},
              ${envelope.maximumTotalTokens}, ${envelope.maximumMicrousd},
              ${envelope.authorizationLifetimeSeconds}
            )
          `;
          if (!row) throw new Error("Provider execution authorization returned no result");
          const release =
            row.release_id === null
              ? {}
              : {
                  releaseId: row.release_id,
                  releaseVersion: Number(row.release_version),
                  releaseChecksum: row.release_checksum,
                };
          return {
            operation: "authorize_provider_execution" as const,
            authorization: ProviderExecutionAuthorizationSchema.parse({
              authorizationVersion: "agng-provider-execution-authorization-v1",
              authorizationId: row.authorization_id,
              deviceId: row.device_id,
              jobId: row.job_id,
              internalMemberId: row.member_id,
              leaseTokenSha256: row.lease_token_sha256,
              authorizedJobRowVersion: Number(row.authorized_job_row_version),
              claimEnvelopeSha256: row.claim_envelope_sha256,
              frozenProfile: {
                profileId: row.profile_id,
                profileVersion: Number(row.profile_version),
                profileChecksum: row.profile_checksum,
                ...release,
              },
              requestKind: row.request_kind,
              modelPolicy: {
                policyVersion: "agng-model-policy-v1",
                id: row.model_policy_id,
                model: row.model_name,
                inputMicrousdPerMillionTokens: Number(row.input_microusd_per_million_tokens),
                outputMicrousdPerMillionTokens: Number(row.output_microusd_per_million_tokens),
                checksum: row.model_policy_checksum,
              },
              maximumInputTokens: Number(row.maximum_input_tokens),
              maximumOutputTokens: Number(row.maximum_output_tokens),
              maximumTotalTokens: Number(row.maximum_total_tokens),
              maximumMicrousd: Number(row.maximum_microusd),
              authorizationSha256: row.authorization_sha256,
              expiresAt: new Date(row.expires_at).toISOString(),
            }),
          };
        }
        if (envelope.operation === "begin_provider_execution") {
          const [row] = await transaction<
            {
              authorization_id: string;
              job_id: string;
              outcome: "started" | "idempotent" | "expired_unused";
              provider_request_sha256: string;
              started_at: string | null;
              resolved_at: string | null;
            }[]
          >`
            select * from cloud_private.begin_provider_execution_v2(
              ${envelope.deviceId}::uuid, ${envelope.operationId}::uuid,
              ${envelope.idempotencyKey}, ${request.bodySha256},
              ${envelope.jobId}::uuid, ${envelope.leaseTokenSha256},
              ${envelope.expectedRowVersion}, ${envelope.providerAuthorizationId}::uuid,
              ${envelope.providerAuthorizationSha256}, ${envelope.providerRequestSha256}
            )
          `;
          if (!row) throw new Error("Provider execution start returned no result");
          const start =
            row.outcome === "expired_unused"
              ? ProviderExecutionStartResolutionSchema.parse({
                  startVersion: "agng-provider-execution-start-resolution-v1",
                  authorizationId: row.authorization_id,
                  jobId: row.job_id,
                  outcome: row.outcome,
                  providerRequestSha256: row.provider_request_sha256,
                  resolvedAt: new Date(
                    row.resolved_at ??
                      (() => {
                        throw new Error("Provider start resolution omitted resolved_at");
                      })(),
                  ).toISOString(),
                })
              : ProviderExecutionStartResolutionSchema.parse({
                  startVersion: "agng-provider-execution-start-v1",
                  authorizationId: row.authorization_id,
                  jobId: row.job_id,
                  outcome: row.outcome,
                  providerRequestSha256: row.provider_request_sha256,
                  startedAt: new Date(
                    row.started_at ??
                      (() => {
                        throw new Error("Provider start receipt omitted started_at");
                      })(),
                  ).toISOString(),
                });
          return {
            operation: "begin_provider_execution" as const,
            start,
          };
        }
        if (envelope.operation === "release_provider_authorization") {
          const [row] = await transaction<
            {
              authorization_id: string;
              job_id: string;
              outcome: "released" | "idempotent" | "already_released_unused";
              release_reason: "expired_unused";
              release_evidence_sha256: string;
              released_at: string;
            }[]
          >`
            select * from cloud_private.release_unused_provider_authorization_v2(
              ${envelope.deviceId}::uuid, ${envelope.operationId}::uuid,
              ${envelope.idempotencyKey}, ${request.bodySha256},
              ${envelope.jobId}::uuid, ${envelope.leaseTokenSha256},
              ${envelope.expectedRowVersion}, ${envelope.providerAuthorizationId}::uuid,
              ${envelope.providerAuthorizationSha256}, ${envelope.releaseEvidenceSha256}
            )
          `;
          if (!row) throw new Error("Provider authorization release returned no result");
          return {
            operation: "release_provider_authorization" as const,
            release: ProviderAuthorizationReleaseResolutionSchema.parse({
              releaseVersion: "agng-provider-authorization-release-v1",
              authorizationId: row.authorization_id,
              jobId: row.job_id,
              outcome: row.outcome,
              releaseReason: row.release_reason,
              releaseEvidenceSha256: row.release_evidence_sha256,
              releasedAt: new Date(row.released_at).toISOString(),
            }),
          };
        }
        if (envelope.operation === "report_provider_execution_uncertain") {
          const [row] = await transaction<
            {
              authorization_id: string;
              job_id: string;
              incident_id: string;
              outcome: "recorded" | "idempotent";
              uncertainty_reason: string;
              uncertainty_evidence_sha256: string;
              job_row_version: number;
              recorded_at: string;
            }[]
          >`
            select * from cloud_private.report_provider_execution_uncertain_v2(
              ${envelope.deviceId}::uuid, ${envelope.operationId}::uuid,
              ${envelope.idempotencyKey}, ${request.bodySha256},
              ${envelope.jobId}::uuid, ${envelope.leaseTokenSha256},
              ${envelope.expectedRowVersion}, ${envelope.authorizedJobRowVersion},
              ${envelope.providerAuthorizationId}::uuid,
              ${envelope.providerAuthorizationSha256}, ${envelope.providerRequestSha256},
              ${envelope.uncertaintyReason}, ${envelope.uncertaintyEvidenceSha256}
            )
          `;
          if (!row) throw new Error("Provider execution uncertainty returned no result");
          return {
            operation: "report_provider_execution_uncertain" as const,
            uncertainty: ProviderExecutionUncertaintySchema.parse({
              uncertaintyVersion: "agng-provider-execution-uncertainty-v1",
              authorizationId: row.authorization_id,
              jobId: row.job_id,
              incidentId: row.incident_id,
              jobRowVersion: Number(row.job_row_version),
              outcome: row.outcome,
              uncertaintyReason: row.uncertainty_reason,
              uncertaintyEvidenceSha256: row.uncertainty_evidence_sha256,
              providerSpendPaused: true,
              recordedAt: new Date(row.recorded_at).toISOString(),
            }),
          };
        }
        if (envelope.operation === "abort_provider_execution_before_call") {
          const [row] = await transaction<
            {
              authorization_id: string;
              job_id: string;
              outcome: "aborted" | "idempotent";
              abort_reason: "aborted_before_provider_call";
              abort_evidence_sha256: string;
              aborted_at: string;
            }[]
          >`
            select * from cloud_private.abort_provider_execution_before_call_v2(
              ${envelope.deviceId}::uuid, ${envelope.operationId}::uuid,
              ${envelope.idempotencyKey}, ${request.bodySha256},
              ${envelope.jobId}::uuid, ${envelope.leaseTokenSha256},
              ${envelope.authorizedJobRowVersion},
              ${envelope.providerAuthorizationId}::uuid,
              ${envelope.providerAuthorizationSha256}, ${envelope.providerRequestSha256},
              ${envelope.abortEvidenceSha256}
            )
          `;
          if (!row) throw new Error("Provider execution abort returned no result");
          return {
            operation: "abort_provider_execution_before_call" as const,
            abort: ProviderExecutionAbortSchema.parse({
              abortVersion: "agng-provider-execution-abort-v1",
              authorizationId: row.authorization_id,
              jobId: row.job_id,
              outcome: row.outcome,
              abortReason: row.abort_reason,
              abortEvidenceSha256: row.abort_evidence_sha256,
              abortedAt: new Date(row.aborted_at).toISOString(),
            }),
          };
        }
        if (envelope.operation === "settle_provider_execution") {
          const [row] = await transaction<
            {
              authorization_id: string;
              job_id: string;
              authorization_sha256: string;
              outcome: "settled" | "idempotent";
              authorized_job_row_version: number;
              settlement_job_row_version: number;
              authoritative_job_status: string;
              input_tokens: number;
              output_tokens: number;
              total_tokens: number;
              actual_microusd: number;
              provider_result_sha256: string;
              settled_at: string;
            }[]
          >`
            select * from cloud_private.settle_provider_execution_v2(
              ${envelope.deviceId}::uuid, ${envelope.operationId}::uuid,
              ${envelope.idempotencyKey}, ${request.bodySha256},
              ${envelope.jobId}::uuid,
              ${envelope.leaseTokenSha256}, ${envelope.expectedRowVersion},
              ${envelope.authorizedJobRowVersion},
              ${envelope.providerAuthorizationId}::uuid,
              ${envelope.providerAuthorizationSha256}, ${envelope.providerRequestSha256},
              ${envelope.modelPolicyChecksum}, ${envelope.inputTokens},
              ${envelope.outputTokens}, ${envelope.totalTokens},
              ${envelope.actualMicrousd}, ${envelope.providerResultSha256}
            )
          `;
          if (!row) throw new Error("Provider execution settlement returned no result");
          return {
            operation: "settle_provider_execution" as const,
            settlement: ProviderExecutionSettlementSchema.parse({
              settlementVersion: "agng-provider-execution-settlement-v1",
              authorizationId: row.authorization_id,
              jobId: row.job_id,
              authorizationSha256: row.authorization_sha256,
              authorizedJobRowVersion: Number(row.authorized_job_row_version),
              settlementJobRowVersion: Number(row.settlement_job_row_version),
              authoritativeJobState: row.authoritative_job_status,
              outcome: row.outcome,
              inputTokens: Number(row.input_tokens),
              outputTokens: Number(row.output_tokens),
              totalTokens: Number(row.total_tokens),
              actualMicrousd: Number(row.actual_microusd),
              providerResultSha256: row.provider_result_sha256,
              settledAt: new Date(row.settled_at).toISOString(),
            }),
          };
        }
        if (envelope.operation === "deliver_result") {
          const projection = SafeResultProjectionSchema.parse(envelope.safeProjection);
          if (
            sha256Hex(canonicalizeJson(projection as JsonValue)) !== envelope.safeProjectionSha256
          ) {
            throw new Error(
              "Egress delivery safe projection hash does not match its canonical body",
            );
          }
          if (projection.renderedText === undefined) {
            throw new Error("Egress delivery requires canonical renderedText bytes");
          }
          const canonicalResultBytes = Buffer.from(projection.renderedText, "utf8");
          if (
            canonicalResultBytes.byteLength !== envelope.resultBytes ||
            sha256Hex(canonicalResultBytes) !== envelope.resultSha256
          ) {
            throw new Error("Egress delivery byte evidence does not match renderedText");
          }
          const [row] = await transaction<
            {
              operation_id: string;
              request_sha256: string;
              delivery_id: string;
              artifact_id: string;
              job_id: string;
              state: "pending_write" | "finalized";
              storage_object_key: string;
              content_type: "text/markdown";
              result_bytes: number;
              result_sha256: string;
              prepared_at: string;
              write_not_after: string;
            }[]
          >`
            select * from cloud_private.prepare_job_delivery_v4(
              ${envelope.deviceId}::uuid, ${envelope.operationId}::uuid,
              ${envelope.idempotencyKey}, ${request.bodySha256},
              ${envelope.jobId}::uuid, ${envelope.leaseTokenSha256},
              ${envelope.expectedRowVersion}, ${envelope.deliveryId}::uuid,
              ${projection.artifactType ?? "chat"}, ${envelope.resultSha256},
              ${envelope.resultBytes},
              ${transaction.json({
                detailVersion: "agng-member-artifact-detail-v1",
                displayName: projection.displayName,
                citations: projection.citations,
                provenance: projection.provenance,
              })},
              ${envelope.acceptanceEvidenceSha256}, ${envelope.deliveryEvidenceSha256},
              ${projection.projectionVersion}, ${envelope.safeProjectionSha256}
            )
          `;
          if (!row) throw new Error("Job delivery preparation returned no result");
          return {
            operation: "deliver_result" as const,
            preparation: JobDeliveryPreparationSchema.parse({
              preparationVersion: "agng-egress-delivery-preparation-v1",
              operationId: row.operation_id,
              requestSha256: row.request_sha256,
              deliveryId: row.delivery_id,
              artifactId: row.artifact_id,
              jobId: row.job_id,
              state: row.state,
              opaqueObjectKey: row.storage_object_key,
              contentType: row.content_type,
              bytes: Number(row.result_bytes),
              sha256: row.result_sha256,
              preparedAt: new Date(row.prepared_at).toISOString(),
              writeNotAfter: new Date(row.write_not_after).toISOString(),
            }),
          };
        }
        if (envelope.operation === "fetch_control_snapshot") {
          const [row] = await transaction<{ snapshot: unknown }[]>`
            select cloud_private.fetch_control_snapshot_v2(
              ${envelope.deviceId}::uuid, ${envelope.cursor ?? "0"}::bigint,
              ${envelope.limit}
            ) as snapshot
          `;
          if (!row) throw new Error("Control snapshot returned no result");
          const snapshotBody = ControlSnapshotBodySchema.parse(row.snapshot);
          return {
            operation: "fetch_control_snapshot" as const,
            snapshot: ControlSnapshotProjectionSchema.parse({
              ...snapshotBody,
              snapshotChecksum: controlSnapshotChecksum(snapshotBody),
            }),
          };
        }
        if (envelope.operation === "renew_lease") {
          const [row] = await transaction<
            { job_id: string; lease_expires_at: string; row_version: number }[]
          >`
            select * from cloud_private.renew_job_lease_v2(
              ${envelope.deviceId}::uuid, ${envelope.operationId}::uuid,
              ${envelope.idempotencyKey}, ${request.bodySha256},
              ${envelope.jobId}::uuid, ${envelope.leaseTokenSha256},
              ${envelope.expectedRowVersion}, ${envelope.leaseSeconds}
            )
          `;
          if (!row) throw new Error("Lease renewal returned no result");
          return {
            operation: "renew_lease" as const,
            renewal: LeaseRenewalResultSchema.parse({
              resultVersion: "agng-lease-renewal-result-v1",
              deviceId: envelope.deviceId,
              jobId: row.job_id,
              leaseTokenSha256: envelope.leaseTokenSha256,
              rowVersion: Number(row.row_version),
              expiresAt: new Date(row.lease_expires_at).toISOString(),
            }),
          };
        }
        if (envelope.operation === "execute_owner_command") {
          return dispatchOwnerCommand(transaction, envelope);
        }
        const rows = await dispatchOtherDeviceOperation(transaction, envelope, request.bodySha256);
        if (
          envelope.operation === "acknowledge_local_acceptance" ||
          envelope.operation === "append_progress"
        ) {
          const row = rows[0];
          if (!row) throw new Error("Job advance returned no result");
          return {
            operation: envelope.operation,
            advance: JobAdvanceResultSchema.parse({
              resultVersion: "agng-job-advance-result-v1",
              operation: envelope.operation,
              jobId: row.job_id,
              state: row.status,
              rowVersion: Number(row.row_version),
            }),
          };
        }
        return { operation: envelope.operation, rows };
      });
    },
    async finalizePreparedDelivery(input) {
      return client.begin(async (transaction) => {
        await transaction.unsafe("set local role cloud_bridge_gateway_runtime");
        const [row] = await transaction<
          { job_id: string; artifact_id: string; row_version: number; created: boolean }[]
        >`
          select * from cloud_private.finalize_job_delivery_v4(
            ${input.deviceId}::uuid, ${input.operationId}::uuid,
            ${input.idempotencyKey}, ${input.requestSha256},
            ${input.deliveryId}::uuid, ${input.observedObjectKey},
            ${input.observedContentType}, ${input.observedBytes},
            ${input.observedSha256}
          )
        `;
        if (!row) throw new Error("Job delivery finalization returned no result");
        return JobDeliveryResultSchema.parse({
          resultVersion: "agng-job-delivery-result-v1",
          jobId: row.job_id,
          artifactId: row.artifact_id,
          rowVersion: Number(row.row_version),
          created: row.created,
        });
      });
    },
  };
}

export function createCloudOwnerExportDatabase(
  options: CloudRuntimeConnectionOptions,
): CloudOwnerExportDatabase {
  const client = createScheduledMaintenanceClient(
    options,
    "agng-cloud-owner-export",
    "ownerExport",
  );
  const exportTransaction = async <T>(
    action: (transaction: postgres.TransactionSql) => Promise<T>,
  ): Promise<T> =>
    (await client.begin(async (transaction) => {
      await transaction.unsafe("set local role cloud_owner_export_runtime");
      return action(transaction);
    })) as T;
  return {
    close: () => client.end({ timeout: 5 }),
    async claimExport(lifetimeSeconds = 120) {
      if (!Number.isInteger(lifetimeSeconds) || lifetimeSeconds < 30 || lifetimeSeconds > 300) {
        throw new Error("Owner export claim lifetime must be 30-300 seconds");
      }
      const claimToken = randomBytes(32).toString("base64url");
      const [row] = await exportTransaction(
        (transaction) => transaction<
          {
            claim_id: string;
            command_id: string;
            export_id: string;
            member_id: string;
            storage_object_key: string;
            content_type: "application/json";
            document_text: string;
            document_sha256: string;
            document_bytes: number;
            record_count: number;
            expected_action_row_version: number;
            expected_member_row_version: number;
            attempt: number;
            expires_at: string;
          }[]
        >`
        select * from cloud_private.claim_owner_member_export_v2(
          ${sha256Hex(Buffer.from(claimToken, "base64url"))}, ${lifetimeSeconds}
        )
      `,
      );
      if (!row) return null;
      return OwnerMemberExportClaimSchema.parse({
        claimVersion: "agng-owner-member-export-claim-v1",
        claimId: row.claim_id,
        commandId: row.command_id,
        exportId: row.export_id,
        internalMemberId: row.member_id,
        opaqueObjectKey: row.storage_object_key,
        mediaType: row.content_type,
        canonicalDocument: row.document_text,
        documentSha256: row.document_sha256,
        documentBytes: Number(row.document_bytes),
        recordCount: Number(row.record_count),
        expectedActionRowVersion: Number(row.expected_action_row_version),
        expectedMemberRowVersion: Number(row.expected_member_row_version),
        attempt: Number(row.attempt),
        claimToken,
        expiresAt: new Date(row.expires_at).toISOString(),
      });
    },
    async finalizeExport(input) {
      const [row] = await exportTransaction(
        (transaction) => transaction<{ result: unknown }[]>`
        select cloud_private.finalize_owner_member_export_claim_v2(
          ${input.claimId}::uuid,
          ${sha256Hex(Buffer.from(input.claimToken, "base64url"))},
          ${input.observedObjectKey}, ${input.observedMediaType},
          ${input.observedBytes}, ${input.observedSha256}
        ) as result
      `,
      );
      if (!row) throw new Error("Owner export finalization returned no result");
      return OwnerMemberExportFinalizeResultSchema.parse(row.result);
    },
    async failExport(input) {
      const [row] = await exportTransaction(
        (transaction) => transaction<{ result: unknown }[]>`
        select cloud_private.fail_owner_member_export_claim_v2(
          ${input.claimId}::uuid,
          ${sha256Hex(Buffer.from(input.claimToken, "base64url"))},
          ${input.safeCode}
        ) as result
      `,
      );
      if (!row) throw new Error("Owner export failure acknowledgement returned no result");
      return OwnerMemberExportFinalizeResultSchema.parse(row.result);
    },
  };
}

export function createCloudMaintenanceDatabase(
  options: CloudRuntimeConnectionOptions,
): CloudMaintenanceDatabase {
  const client = createScheduledMaintenanceClient(options, "agng-cloud-retention", "retention");
  return {
    close: () => client.end({ timeout: 5 }),
    async cleanupRetention(limit = 100) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
        throw new Error("Retention cleanup limit must be 1-500");
      }
      return client.begin(async (transaction) => {
        await transaction.unsafe("set local role cloud_retention_runtime");
        const [row] = await transaction<{ result: Record<string, number> }[]>`
          select cloud_private.run_cloud_maintenance_v2(${limit}) as result
        `;
        if (!row) throw new Error("Aggregate cloud maintenance returned no result");
        return {
          affected: Number(row.result.affected ?? 0),
          jobsExpiredOrCancellationRequested: Number(
            row.result.jobsExpiredOrCancellationRequested ?? 0,
          ),
          retentionTransitions: Number(row.result.retentionTransitions ?? 0),
          quotaReservationsExpired: Number(row.result.quotaReservationsExpired ?? 0),
          providerAuthorizationsReleased: Number(row.result.providerAuthorizationsReleased ?? 0),
          deviceNoncesDeleted: Number(row.result.deviceNoncesDeleted ?? 0),
          pairingRecordsDeleted: Number(row.result.pairingRecordsDeleted ?? 0),
          egressPreparationsQueuedForDeletion: Number(
            row.result.egressPreparationsQueuedForDeletion ?? 0,
          ),
          ownerExportsQueuedForDeletion: Number(row.result.ownerExportsQueuedForDeletion ?? 0),
        };
      });
    },
  };
}

export function createCloudDeletionMaintenanceDatabase(
  options: CloudRuntimeConnectionOptions,
): CloudDeletionMaintenanceDatabase {
  const client = createScheduledMaintenanceClient(
    options,
    "agng-cloud-deletion-maintenance",
    "deletion",
  );
  const deletionTransaction = async <T>(
    action: (transaction: postgres.TransactionSql) => Promise<T>,
  ): Promise<T> =>
    (await client.begin(async (transaction) => {
      await transaction.unsafe("set local role cloud_deletion_maintenance_runtime");
      return action(transaction);
    })) as T;
  return {
    close: () => client.end({ timeout: 5 }),
    async claimDeletionWork(lifetimeSeconds = 120) {
      if (!Number.isInteger(lifetimeSeconds) || lifetimeSeconds < 30 || lifetimeSeconds > 300) {
        throw new Error("Deletion claim lifetime must be 30-300 seconds");
      }
      const claimToken = randomBytes(32).toString("base64url");
      const [row] = await deletionTransaction(
        (transaction) =>
          transaction<
            {
              claim_id: string;
              deletion_id: string;
              member_id: string;
              phase: DeletionMaintenancePhase;
              opaque_object_key: string | null;
              immutable_identity_subject: string | null;
              expected_row_version: number;
              attempt: number;
              expires_at: string;
            }[]
          >`
          select * from cloud_private.claim_deletion_maintenance_v2(
            ${sha256Hex(claimToken)}, ${lifetimeSeconds}
          )
        `,
      );
      if (!row) return null;
      return DeletionMaintenanceClaimSchema.parse({
        claimVersion: "agng-deletion-maintenance-claim-v1",
        claimId: row.claim_id,
        deletionId: row.deletion_id,
        internalMemberId: row.member_id,
        phase: row.phase,
        ...(row.opaque_object_key === null ? {} : { opaqueObjectKey: row.opaque_object_key }),
        ...(row.immutable_identity_subject === null
          ? {}
          : { immutableIdentitySubject: row.immutable_identity_subject }),
        expectedRowVersion: Number(row.expected_row_version),
        attempt: Number(row.attempt),
        claimToken,
        expiresAt: new Date(row.expires_at).toISOString(),
      });
    },
    async acknowledgeDeletionWork(input) {
      const [row] = await deletionTransaction(
        (transaction) =>
          transaction<
            {
              claim_id: string;
              deletion_id: string;
              phase: DeletionMaintenancePhase;
              outcome: "applied" | "already_absent" | "idempotent";
              safe_code: string;
              row_version: number;
              completed_at: string | null;
            }[]
          >`
          select * from cloud_private.acknowledge_deletion_maintenance_v2(
            ${input.claimId}::uuid, ${sha256Hex(Buffer.from(input.claimToken, "base64url"))},
            ${input.outcome}, ${input.safeCode}
          )
        `,
      );
      if (!row) throw new Error("Deletion maintenance acknowledgement returned no result");
      return deletionMaintenanceResult(row);
    },
    async failDeletionWork(input) {
      const [row] = await deletionTransaction(
        (transaction) =>
          transaction<
            {
              claim_id: string;
              deletion_id: string;
              phase: DeletionMaintenancePhase;
              outcome: "retry_scheduled" | "idempotent";
              safe_code: string;
              row_version: number;
              completed_at: null;
            }[]
          >`
          select * from cloud_private.fail_deletion_maintenance_v2(
            ${input.claimId}::uuid, ${sha256Hex(Buffer.from(input.claimToken, "base64url"))},
            ${input.safeCode}
          )
        `,
      );
      if (!row) throw new Error("Deletion maintenance retry returned no result");
      return deletionMaintenanceResult(row);
    },
    async claimStorageCleanup(lifetimeSeconds = 120) {
      if (!Number.isInteger(lifetimeSeconds) || lifetimeSeconds < 60 || lifetimeSeconds > 300) {
        throw new Error("Storage cleanup claim lifetime must be 60-300 seconds");
      }
      const [row] = await deletionTransaction(
        (transaction) => transaction<
          {
            claim_id: string;
            cleanup_id: string;
            member_id: string;
            resource_id: string;
            storage_bucket: "ingress" | "egress";
            storage_object_type:
              | "member_upload"
              | "result_artifact"
              | "orphaned_delivery"
              | "member_export";
            cleanup_reason:
              | "import_completed"
              | "retention_expired"
              | "quarantined"
              | "owner_requested"
              | "orphaned_delivery";
            cleanup_pass: "prompt_delete" | "barrier_sweep";
            exact_object_key: string;
            write_barrier_not_before: string;
            expected_resource_row_version: number;
            expected_cleanup_row_version: number;
            attempt: number;
            claim_token: string;
            expires_at: string;
          }[]
        >`
        select * from cloud_private.claim_ordinary_storage_cleanup_v2(${lifetimeSeconds})
      `,
      );
      if (!row) return null;
      return OrdinaryStorageCleanupClaimSchema.parse({
        claimVersion: "agng-ordinary-storage-cleanup-claim-v1",
        claimId: row.claim_id,
        cleanupId: row.cleanup_id,
        internalMemberId: row.member_id,
        resourceId: row.resource_id,
        storageBucket: row.storage_bucket,
        objectType: row.storage_object_type,
        reason: row.cleanup_reason,
        pass: row.cleanup_pass,
        opaqueObjectKey: row.exact_object_key,
        writeBarrierNotBefore: new Date(row.write_barrier_not_before).toISOString(),
        expectedResourceRowVersion: Number(row.expected_resource_row_version),
        expectedCleanupRowVersion: Number(row.expected_cleanup_row_version),
        attempt: Number(row.attempt),
        claimToken: row.claim_token,
        expiresAt: new Date(row.expires_at).toISOString(),
      });
    },
    async acknowledgeStorageCleanup(input) {
      const [row] = await deletionTransaction(
        (transaction) => transaction<
          {
            cleanup_id: string;
            resource_id: string;
            storage_bucket: "ingress" | "egress";
            storage_object_type:
              | "member_upload"
              | "result_artifact"
              | "orphaned_delivery"
              | "member_export";
            outcome: "applied" | "already_absent" | "idempotent";
            safe_code: string;
            row_version: number;
            completed_at: string | null;
          }[]
        >`
        select * from cloud_private.complete_ordinary_storage_cleanup_v2(
          ${input.claimId}::uuid, ${input.claimToken}, ${input.outcome}, ${input.safeCode}
        )
      `,
      );
      if (!row) throw new Error("Storage cleanup acknowledgement returned no result");
      return ordinaryStorageCleanupResult(input.claimId, row);
    },
    async failStorageCleanup(input) {
      const [row] = await deletionTransaction(
        (transaction) => transaction<
          {
            cleanup_id: string;
            resource_id: string;
            storage_bucket: "ingress" | "egress";
            storage_object_type:
              | "member_upload"
              | "result_artifact"
              | "orphaned_delivery"
              | "member_export";
            outcome: "retry_scheduled" | "failed_terminal" | "idempotent";
            safe_code: string;
            row_version: number;
            completed_at: string | null;
          }[]
        >`
        select * from cloud_private.fail_ordinary_storage_cleanup_v2(
          ${input.claimId}::uuid, ${input.claimToken}, ${input.safeCode}
        )
      `,
      );
      if (!row) throw new Error("Storage cleanup retry returned no result");
      return ordinaryStorageCleanupResult(input.claimId, row);
    },
  };
}

function ordinaryStorageCleanupResult(
  claimId: string,
  row: {
    readonly cleanup_id: string;
    readonly resource_id: string;
    readonly storage_bucket: "ingress" | "egress";
    readonly storage_object_type:
      | "member_upload"
      | "result_artifact"
      | "orphaned_delivery"
      | "member_export";
    readonly outcome:
      | "applied"
      | "already_absent"
      | "retry_scheduled"
      | "failed_terminal"
      | "idempotent";
    readonly safe_code: string;
    readonly row_version: number;
    readonly completed_at: string | null;
  },
): OrdinaryStorageCleanupResult {
  return OrdinaryStorageCleanupResultSchema.parse({
    resultVersion: "agng-ordinary-storage-cleanup-result-v1",
    claimId,
    cleanupId: row.cleanup_id,
    resourceId: row.resource_id,
    storageBucket: row.storage_bucket,
    objectType: row.storage_object_type,
    outcome: row.outcome,
    safeCode: row.safe_code,
    rowVersion: Number(row.row_version),
    ...(row.completed_at === null ? {} : { completedAt: new Date(row.completed_at).toISOString() }),
  });
}

function deletionMaintenanceResult(row: {
  readonly claim_id: string;
  readonly deletion_id: string;
  readonly phase: DeletionMaintenancePhase;
  readonly outcome: "applied" | "already_absent" | "retry_scheduled" | "idempotent";
  readonly safe_code: string;
  readonly row_version: number;
  readonly completed_at: string | null;
}): DeletionMaintenanceResult {
  return DeletionMaintenanceResultSchema.parse({
    resultVersion: "agng-deletion-maintenance-result-v1",
    claimId: row.claim_id,
    deletionId: row.deletion_id,
    phase: row.phase,
    outcome: row.outcome,
    safeCode: row.safe_code,
    rowVersion: Number(row.row_version),
    ...(row.completed_at === null ? {} : { completedAt: new Date(row.completed_at).toISOString() }),
  });
}

function createScheduledMaintenanceClient(
  options: CloudRuntimeConnectionOptions,
  defaultApplicationName: string,
  kind: CloudRuntimeLoginKind,
): PostgresClient {
  return createRuntimeClient(options, defaultApplicationName, kind, {
    maximumConnectTimeoutSeconds: SCHEDULED_MAINTENANCE_CONNECT_TIMEOUT_SECONDS,
    statementTimeoutMilliseconds: SCHEDULED_MAINTENANCE_STATEMENT_TIMEOUT_MILLISECONDS,
  });
}

function createRuntimeClient(
  options: CloudRuntimeConnectionOptions,
  defaultApplicationName: string,
  kind: CloudRuntimeLoginKind,
  limits: {
    readonly maximumConnectTimeoutSeconds?: number;
    readonly statementTimeoutMilliseconds?: number;
  } = {},
): PostgresClient {
  const { projectRef } = parseSupabaseProjectOrigin(options.supabaseProjectUrl);
  parseSupabaseRuntimeDatabaseUrl({
    url: options.url,
    environment: options.environment,
    kind,
    expectedProjectRef: projectRef,
  });
  const max = options.maxConnections ?? 4;
  const idleTimeoutSeconds = options.idleTimeoutSeconds ?? 10;
  const requestedConnectTimeoutSeconds = options.connectTimeoutSeconds ?? 10;
  const connectTimeoutSeconds = Math.min(
    requestedConnectTimeoutSeconds,
    limits.maximumConnectTimeoutSeconds ?? requestedConnectTimeoutSeconds,
  );
  if (!Number.isInteger(max) || max < 1 || max > 10)
    throw new Error("Cloud DB max connections must be 1-10");
  if (!Number.isInteger(idleTimeoutSeconds) || idleTimeoutSeconds < 1 || idleTimeoutSeconds > 60)
    throw new Error("Cloud DB idle timeout must be 1-60 seconds");
  if (
    !Number.isInteger(requestedConnectTimeoutSeconds) ||
    requestedConnectTimeoutSeconds < 1 ||
    requestedConnectTimeoutSeconds > 30
  )
    throw new Error("Cloud DB connect timeout must be 1-30 seconds");
  const client = postgres(options.url, {
    max,
    ssl: { rejectUnauthorized: true },
    idle_timeout: idleTimeoutSeconds,
    connect_timeout: connectTimeoutSeconds,
    prepare: false,
    connection: {
      application_name: options.applicationName ?? defaultApplicationName,
      ...(limits.statementTimeoutMilliseconds === undefined
        ? {}
        : { statement_timeout: limits.statementTimeoutMilliseconds }),
    },
    onnotice: () => undefined,
  });
  return wrapEnvironmentSql(client, options.environment);
}

function wrapEnvironmentSql<T extends PostgresClient | postgres.TransactionSql>(
  sql: T,
  environment: CloudDeploymentEnvironment,
): T {
  return new Proxy(sql, {
    apply(target, thisArg, argumentsList: unknown[]) {
      const [first, ...rest] = argumentsList;
      if (Array.isArray(first) && Object.prototype.hasOwnProperty.call(first, "raw")) {
        const template = first as unknown as TemplateStringsArray;
        const cooked = template.map((part) => materializeCloudSql(part, environment));
        Object.defineProperty(cooked, "raw", {
          value: template.raw.map((part) => materializeCloudSql(part, environment)),
        });
        return Reflect.apply(target, thisArg, [cooked, ...rest]) as unknown;
      }
      return Reflect.apply(target, thisArg, argumentsList) as unknown;
    },
    get(target, property) {
      if (property === "unsafe") {
        return (query: string, parameters?: readonly unknown[]): unknown =>
          target.unsafe(materializeCloudSql(query, environment), parameters as never) as unknown;
      }
      if (property === "begin") {
        const begin = (
          target as unknown as {
            begin<R>(callback: (transaction: postgres.TransactionSql) => Promise<R>): Promise<R>;
          }
        ).begin.bind(target);
        return async <R>(
          callback: (transaction: postgres.TransactionSql) => Promise<R>,
        ): Promise<R> =>
          begin((transaction: postgres.TransactionSql) =>
            callback(wrapEnvironmentSql(transaction, environment)),
          );
      }
      const value = Reflect.get(target, property, target) as unknown;
      if (typeof value === "function") {
        return (...args: unknown[]): unknown => Reflect.apply(value, target, args) as unknown;
      }
      return value;
    },
  });
}

async function dispatchOtherDeviceOperation(
  transaction: postgres.TransactionSql,
  envelope: Exclude<
    BridgeOperationEnvelope,
    {
      operation:
        | "heartbeat"
        | "claim_job"
        | "authorize_ingress_download"
        | "authorize_provider_execution"
        | "begin_provider_execution"
        | "report_provider_execution_uncertain"
        | "abort_provider_execution_before_call"
        | "release_provider_authorization"
        | "settle_provider_execution"
        | "fetch_control_snapshot"
        | "renew_lease"
        | "deliver_result"
        | "execute_owner_command";
    }
  >,
  operationBodySha256: string,
): Promise<readonly Record<string, string | number | boolean | null>[]> {
  switch (envelope.operation) {
    case "acknowledge_local_acceptance":
      return transaction`
        select * from cloud_private.advance_job_v2(${envelope.deviceId}::uuid,
          ${envelope.operationId}::uuid, ${envelope.idempotencyKey}, ${operationBodySha256},
          ${envelope.operation}, ${null}, ${envelope.jobId}::uuid,
          ${envelope.leaseTokenSha256}, ${envelope.expectedRowVersion},
          'accepted_local', 'local_acceptance', ${transaction.json({ outcome: envelope.acceptance })},
          ${envelope.acceptanceEvidenceSha256}, ${envelope.localMappingKeySha256})
      `;
    case "append_progress":
      return transaction`
        select * from cloud_private.advance_job_v2(${envelope.deviceId}::uuid,
          ${envelope.operationId}::uuid, ${envelope.idempotencyKey}, ${operationBodySha256},
          ${envelope.operation}, ${envelope.eventSequence}, ${envelope.jobId}::uuid,
          ${envelope.leaseTokenSha256}, ${envelope.expectedRowVersion},
          ${envelope.state}, ${envelope.safeCode},
          ${transaction.json({ code: envelope.safeCode, progress_percent: envelope.progressPercent ?? null })},
          ${operationBodySha256}, ${null})
      `;
    case "acknowledge_deletion":
      return transaction`
        select * from cloud_private.acknowledge_local_deletion_v3(${envelope.deviceId}::uuid,
          ${envelope.operationId}::uuid, ${envelope.idempotencyKey}, ${operationBodySha256},
          ${envelope.deletionId}::uuid, ${envelope.commandSha256},
          ${envelope.acknowledgementSha256})
      `;
    case "acknowledge_owner_command":
      return transaction`
        select cloud_private.acknowledge_local_control_command_v2(
          ${envelope.deviceId}::uuid, ${envelope.commandId}::uuid,
          ${envelope.commandSha256}, ${envelope.outcome}, ${envelope.safeReasonCode}
        ) as applied
      `;
  }
}

async function dispatchOwnerCommand(
  transaction: postgres.TransactionSql,
  envelope: Extract<BridgeOperationEnvelope, { operation: "execute_owner_command" }>,
): Promise<Extract<DeviceDatabaseResult, { operation: "execute_owner_command" }>> {
  const command = envelope.command;
  if (ownerControlCommandChecksum(command) !== command.commandSha256) {
    throw new Error("Owner control command checksum mismatch");
  }
  let outcome: "applied" | "rejected" = "applied";
  let safeCode = "owner_command_applied";
  let rowVersion: number | undefined;
  let ownerAction: OwnerActionResult | undefined;
  let ownerExportDocument: OwnerMemberExportRetrieval | undefined;

  switch (command.commandKind) {
    case "set_member_status":
    case "reject_member":
    case "reactivate_member":
    case "revoke_member": {
      // Revocation removes access without starting destructive deletion.
      const targetStatus =
        command.commandKind === "set_member_status"
          ? command.targetStatus
          : command.commandKind === "reactivate_member"
            ? "active"
            : command.commandKind === "reject_member"
              ? "suspended"
              : "suspended";
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_set_member_status_v2(
          ${envelope.deviceId}::uuid, ${command.memberId}::uuid,
          ${command.expectedRowVersion}, ${targetStatus}, ${command.reasonCode},
          ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Owner member command returned no result");
      rowVersion = Number(row.row_version);
      break;
    }
    case "initiate_account_deletion": {
      const [row] = await transaction<
        {
          deletion_request_id: string;
          created: boolean;
          member_row_version: number;
          completed_at: string;
        }[]
      >`
        select * from cloud_private.admin_initiate_account_deletion_v2(
          ${envelope.deviceId}::uuid, ${command.memberId}::uuid,
          ${command.expectedRowVersion}, ${command.reasonCode},
          ${command.idempotencyKey}, ${command.commandSha256}
        )
      `;
      if (!row) throw new Error("Owner account deletion initiation returned no result");
      rowVersion = Number(row.member_row_version);
      safeCode = row.created ? "owner_account_deletion_started" : "owner_command_idempotent";
      const deletionBody = {
        resultVersion: "agng-owner-action-result-v1" as const,
        commandId: command.commandId,
        completedAt: new Date(row.completed_at).toISOString(),
        actionKind: "initiate_account_deletion" as const,
        memberId: command.memberId,
        deletionId: row.deletion_request_id,
        created: row.created,
        memberRowVersion: Number(row.member_row_version),
        status: "deletion_pending" as const,
      };
      ownerAction = OwnerActionResultSchema.parse({
        ...deletionBody,
        resultSha256: sha256Hex(canonicalizeJson(deletionBody)),
      });
      break;
    }
    case "assign_quota_profile": {
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_assign_quota_v2(
          ${envelope.deviceId}::uuid, ${command.memberId}::uuid,
          ${command.expectedRowVersion}, ${command.quotaProfileId}::uuid,
          ${command.reasonCode}, ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Owner quota command returned no result");
      rowVersion = Number(row.row_version);
      break;
    }
    case "publish_quota_definition": {
      const definition = command.definition;
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_publish_quota_definition_v2(
          ${envelope.deviceId}::uuid, ${definition.quotaProfileId}::uuid,
          ${command.expectedRowVersion}, ${definition.code}, ${definition.version},
          ${definition.definitionChecksum}, ${definition.targetState},
          ${definition.maxFileBytes}, ${definition.maxFilesPerJob},
          ${definition.maxPendingIngressBytes}, ${definition.maxRetainedSources},
          ${definition.maxActiveJobs}, ${definition.maxQueuedOrRunningJobs},
          ${definition.maxProviderJobsPerDay}, ${definition.maxResultBytes},
          ${definition.providerTokenLimit}, ${definition.providerBudgetMicrousd},
          ${command.reasonCode}, ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Quota definition publication returned no result");
      rowVersion = Number(row.row_version);
      break;
    }
    case "publish_profile_definition": {
      const definition = command.definition;
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_publish_processing_profile_definition_v2(
          ${envelope.deviceId}::uuid, ${definition.processingProfileId}::uuid,
          ${command.expectedRowVersion}, ${definition.familyId}::uuid,
          ${definition.version}, ${definition.displayName},
          ${definition.definitionChecksum}, ${definition.targetState},
          ${definition.allowedSourceModes}, ${definition.allowedRequestKinds},
          ${definition.retrievalLimit}, ${definition.outputCharacterLimit},
          ${definition.citationExcerptLimit}, ${definition.providerTokenLimit},
          ${definition.providerBudgetMicrousd}, ${definition.semanticProcessingAllowed},
          ${definition.ontologyChecksum}, ${definition.terminologyChecksum},
          ${definition.readingProtocolChecksum}, ${definition.systemPromptChecksum},
          ${definition.modelPolicy.id}, ${definition.modelPolicy.checksum},
          ${definition.modelPolicy.model},
          ${definition.modelPolicy.inputMicrousdPerMillionTokens},
          ${definition.modelPolicy.outputMicrousdPerMillionTokens},
          ${definition.maxInputTokens}, ${definition.maxOutputTokens},
          ${command.reasonCode}, ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Processing profile definition publication returned no result");
      rowVersion = Number(row.row_version);
      break;
    }
    case "publish_source_release_definition": {
      const definition = command.definition;
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_publish_source_release_definition_v2(
          ${envelope.deviceId}::uuid, ${definition.sourceReleaseId}::uuid,
          ${command.expectedRowVersion}, ${definition.familyId}::uuid,
          ${definition.processingProfileId}::uuid, ${definition.version},
          ${definition.definitionChecksum}, ${definition.targetState},
          ${transaction.json(definition.aliases)}, ${command.reasonCode},
          ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Source release definition publication returned no result");
      rowVersion = Number(row.row_version);
      break;
    }
    case "set_global_intake": {
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_set_global_intake_v2(
          ${envelope.deviceId}::uuid, ${command.expectedRowVersion}, ${command.intakeState},
          ${command.reasonCode}, ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Owner intake command returned no result");
      rowVersion = Number(row.row_version);
      break;
    }
    case "pause_provider_spend":
    case "resume_provider_spend": {
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_set_provider_spend_v2(
          ${envelope.deviceId}::uuid, ${command.expectedRowVersion},
          ${command.commandKind === "pause_provider_spend"}, ${command.reasonCode},
          ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Owner provider-spend command returned no result");
      rowVersion = Number(row.row_version);
      break;
    }
    case "resolve_provider_uncertainty": {
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_resolve_provider_uncertainty_v2(
          ${envelope.deviceId}::uuid, ${command.commandId}::uuid,
          ${command.providerAuthorizationId}::uuid, ${command.jobId}::uuid,
          ${command.expectedRowVersion},
          ${command.resolutionBasis}, ${command.inputTokens}, ${command.outputTokens},
          ${command.totalTokens}, ${command.accountedMicrousd},
          ${command.resolutionEvidenceSha256}, ${command.reasonCode},
          ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Provider uncertainty owner command returned no result");
      rowVersion = Number(row.row_version);
      safeCode = "provider_uncertainty_resolved";
      break;
    }
    case "revoke_device":
    case "unpair_device": {
      // A device can revoke only the currently authenticated station.
      if (command.targetDeviceId !== envelope.deviceId) {
        outcome = "rejected";
        safeCode = "owner_device_target_mismatch";
        break;
      }
      const [row] = await transaction<{ applied: boolean; row_version: number }[]>`
        select * from cloud_private.revoke_current_device_v2(
          ${envelope.deviceId}::uuid, ${command.expectedRowVersion},
          ${command.expectedKeyVersion}, ${command.reasonCode}, ${command.idempotencyKey},
          ${command.commandSha256}
        )
      `;
      if (!row) throw new Error("Owner device revocation returned no result");
      rowVersion = Number(row.row_version);
      if (!row.applied) safeCode = "owner_command_idempotent";
      break;
    }
    case "reconcile_job":
    case "retry_delivery":
    case "reconcile_delivery": {
      const targetId = "jobId" in command ? command.jobId : command.targetId;
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_schedule_local_job_command_v2(
          ${envelope.deviceId}::uuid, ${command.commandId}::uuid, ${targetId}::uuid,
          ${command.expectedRowVersion}, ${command.commandKind}, ${command.reasonCode},
          ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Local job command scheduling returned no result");
      rowVersion = Number(row.row_version);
      safeCode = "owner_command_queued_local";
      break;
    }
    case "publish_profile":
    case "revoke_profile": {
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_publish_resource_v2(
          ${envelope.deviceId}::uuid, 'processing_profile',
          ${command.processingProfileId}::uuid, ${command.expectedRowVersion},
          ${command.commandKind === "publish_profile" ? "published" : "revoked"},
          ${command.reasonCode}, ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Processing-profile command returned no result");
      rowVersion = Number(row.row_version);
      break;
    }
    case "publish_source_release":
    case "revoke_source_release": {
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_publish_resource_v2(
          ${envelope.deviceId}::uuid, 'source_release',
          ${command.sourceReleaseId}::uuid, ${command.expectedRowVersion},
          ${command.commandKind === "publish_source_release" ? "published" : "revoked"},
          ${command.reasonCode}, ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Source-release command returned no result");
      rowVersion = Number(row.row_version);
      break;
    }
    case "quarantine_upload":
    case "release_upload":
    case "delete_upload": {
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_mutate_upload_v2(
          ${envelope.deviceId}::uuid, ${command.uploadId}::uuid,
          ${command.expectedRowVersion}, ${command.commandKind}, ${command.reasonCode},
          ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Upload owner command returned no result");
      rowVersion = Number(row.row_version);
      break;
    }
    case "cancel_job":
    case "retry_job": {
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_mutate_job_v2(
          ${envelope.deviceId}::uuid, ${command.jobId}::uuid,
          ${command.expectedRowVersion}, ${command.commandKind}, ${command.reasonCode},
          ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Job owner command returned no result");
      rowVersion = Number(row.row_version);
      break;
    }
    case "retry_deletion":
    case "reconcile_deletion": {
      const deletionId = "deletionId" in command ? command.deletionId : command.targetId;
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_reconcile_deletion_v2(
          ${envelope.deviceId}::uuid, ${deletionId}::uuid,
          ${command.expectedRowVersion}, ${command.reasonCode},
          ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!row) throw new Error("Deletion reconciliation returned no result");
      rowVersion = Number(row.row_version);
      break;
    }
    case "inspect_bounded_audit": {
      const [row] = await transaction<{ result: unknown }[]>`
        select cloud_private.admin_inspect_bounded_audit_v2(
          ${envelope.deviceId}::uuid, ${command.commandId}::uuid,
          ${command.targetKind}, ${command.targetId}::uuid,
          ${command.expectedRowVersion}, ${command.reasonCode},
          ${command.idempotencyKey}, ${command.commandSha256}
        ) as result
      `;
      if (!row) throw new Error("Bounded audit command returned no result");
      const auditResult = OwnerActionResultSchema.parse(row.result);
      if (auditResult.actionKind !== "inspect_bounded_audit") {
        throw new Error("Bounded audit returned the wrong owner action kind");
      }
      ownerAction = auditResult;
      rowVersion = auditResult.targetRowVersion;
      break;
    }
    case "export_member_data": {
      const [queued] = await transaction<{ row_version: number }[]>`
        select cloud_private.admin_queue_owner_action_v2(
          ${envelope.deviceId}::uuid, ${command.commandId}::uuid,
          'export_member_data', 'member', ${command.memberId}::uuid,
          ${command.expectedRowVersion}, ${command.reasonCode},
          ${command.idempotencyKey}, ${command.commandSha256}
        ) as row_version
      `;
      if (!queued) throw new Error("Member export command queueing returned no result");
      rowVersion = Number(queued.row_version);
      const [replay] = await transaction<{ result: unknown }[]>`
        select cloud_private.read_owner_action_result_v2(
          ${envelope.deviceId}::uuid, ${command.commandId}::uuid,
          ${command.idempotencyKey}, ${command.commandSha256}
        ) as result
      `;
      if (replay?.result != null) {
        const result = OwnerActionResultSchema.parse(replay.result);
        if (result.actionKind !== "export_member_data") {
          throw new Error("Member export replay returned the wrong owner action kind");
        }
        ownerAction = result;
        rowVersion = result.rowVersion;
        const [documentRow] = await transaction<
          {
            command_id: string;
            export_id: string;
            member_id: string;
            document_text: string;
            document_sha256: string;
            document_bytes: number;
            record_count: number;
            row_version: number;
            finalized_at: string;
            retention_expires_at: string;
          }[]
        >`
          select * from cloud_private.read_owner_member_export_document_v2(
            ${envelope.deviceId}::uuid, ${command.commandId}::uuid,
            ${command.idempotencyKey}, ${command.commandSha256}
          )
        `;
        if (!documentRow) throw new Error("Finalized member export document is unavailable");
        ownerExportDocument = OwnerMemberExportRetrievalSchema.parse({
          resultVersion: "agng-owner-member-export-retrieval-v1",
          commandId: documentRow.command_id,
          exportId: documentRow.export_id,
          internalMemberId: documentRow.member_id,
          state: "finalized",
          canonicalDocument: documentRow.document_text,
          documentSha256: documentRow.document_sha256,
          documentBytes: Number(documentRow.document_bytes),
          recordCount: Number(documentRow.record_count),
          rowVersion: Number(documentRow.row_version),
          finalizedAt: new Date(documentRow.finalized_at).toISOString(),
          retentionExpiresAt: new Date(documentRow.retention_expires_at).toISOString(),
        });
        safeCode = "owner_export_finalized";
      } else {
        safeCode = "owner_export_queued";
      }
      break;
    }
    case "reconcile_cleanup": {
      const [row] = await transaction<{ result: unknown }[]>`
        select cloud_private.admin_reconcile_cleanup_action_v2(
          ${envelope.deviceId}::uuid, ${command.commandId}::uuid,
          ${command.targetId}::uuid,
          ${command.expectedRowVersion}, ${command.reasonCode},
          ${command.idempotencyKey}, ${command.commandSha256}
        ) as result
      `;
      if (!row) throw new Error("Cleanup reconciliation returned no result");
      const cleanupResult = OwnerActionResultSchema.parse(row.result);
      if (cleanupResult.actionKind !== "reconcile_cleanup") {
        throw new Error("Cleanup reconciliation returned the wrong owner action kind");
      }
      ownerAction = cleanupResult;
      rowVersion = cleanupResult.rowVersion;
      safeCode = cleanupResult.safeCode;
      break;
    }
    case "begin_device_rotation": {
      if (command.targetDeviceId !== envelope.deviceId) {
        outcome = "rejected";
        safeCode = "owner_device_target_mismatch";
        break;
      }
      const [row] = await transaction<{ row_version: number }[]>`
        select cloud_private.stage_signed_device_rotation_authority_v2(
          ${envelope.deviceId}::uuid,${command.commandId}::uuid,${command.ceremonyId}::uuid,
          ${command.expectedRowVersion},${command.expectedKeyVersion},
          ${command.ownerConfirmationSha256},${command.idempotencyKey},
          ${command.commandSha256},${command.reasonCode}
        ) as row_version
      `;
      if (!row) throw new Error("Signed device rotation authority returned no result");
      rowVersion = Number(row.row_version);
      safeCode = "device_rotation_authorized";
      break;
    }
    case "pair_station":
      outcome = "rejected";
      safeCode = "pairing_proof_flow_required";
      break;
    case "re_pair_station":
      outcome = "rejected";
      safeCode = "provider_dashboard_breakglass_required";
      break;
  }

  const [receipt] = await transaction<{ created: boolean }[]>`
    select cloud_private.record_owner_command_evidence_v2(
      ${envelope.deviceId}::uuid, ${command.commandId}::uuid, ${command.commandKind},
      ${command.idempotencyKey}, ${command.commandSha256}, ${command.actorEvidenceSha256},
      ${command.expectedBeforeSha256}, ${command.intendedAfterSha256}, ${command.reasonCode},
      ${outcome}, ${rowVersion ?? null}
    ) as created
  `;
  if (!receipt) throw new Error("Owner command evidence returned no result");
  const result = DeviceMutationResultSchema.parse({
    resultVersion: "agng-device-mutation-result-v1",
    operationId: envelope.operationId,
    outcome: receipt.created ? outcome : "idempotent",
    safeCode: receipt.created ? safeCode : "owner_command_idempotent",
    ...(rowVersion === undefined ? {} : { rowVersion }),
  });
  return {
    operation: "execute_owner_command",
    mutation: result,
    ...(ownerAction === undefined ? {} : { ownerAction }),
    ...(ownerExportDocument === undefined ? {} : { ownerExportDocument }),
  };
}

function verifyRawEd25519(
  rawPublicKey: Uint8Array,
  payload: Uint8Array,
  signature: Uint8Array,
): boolean {
  if (rawPublicKey.byteLength !== 32 || signature.byteLength !== 64) return false;
  const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
  const key = createPublicKey({
    key: Buffer.concat([spkiPrefix, Buffer.from(rawPublicKey)]),
    format: "der",
    type: "spki",
  });
  return verifyEd25519(null, payload, key, signature);
}

function stationStatusProjection(row: StationStatusRow): StationStatusProjection {
  return StationStatusProjectionSchema.parse({
    projectionVersion: "agng-station-status-v1",
    protocolVersion: CLOUD_PROTOCOL_VERSION,
    availability: row.state,
    publicMessage:
      row.state === "offline"
        ? "Owner station offline · processing will resume when available"
        : "Owner station status is available",
    ...(row.last_heartbeat_at === null
      ? {}
      : { lastHeartbeatAt: new Date(row.last_heartbeat_at).toISOString() }),
    buildIdentity: row.safe_build_identity ?? "station-unpaired",
    queueSummary: {
      queued: Number(row.bounded_queue_depth),
      leased: 0,
      running: 0,
      deliveryPending: 0,
    },
    capacity: Number(row.bounded_capacity) > 0 ? "available" : "paused",
    updatedAt: new Date(row.updated_at).toISOString(),
  });
}
