import { createHash } from "node:crypto";

import { and, eq, inArray } from "drizzle-orm";

import type { Database } from "./client.js";
import type { cloudImportedUploads, normalizedDocuments } from "./schema.js";
import {
  cloudDeletionReconciliations,
  cloudDeliveryOutbox,
  cloudJobMappings,
  cloudLocalResults,
  cloudMemberMappings,
  cloudOwnerMemberExports,
  cloudProviderExecutionAuthorizations,
  workspaces,
} from "./schema.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SHA256 = /^[a-f0-9]{64}$/u;
const SAFE_CODE = /^[a-z][a-z0-9_]{0,79}$/u;
const TOMBSTONE_NAME = "Deleted cloud member tombstone";

export interface PseudonymousLocalDeletionIdentity {
  ownerTenantId: string;
  internalMemberId: string;
  deletionId: string;
  idempotencyKey: string;
  commandSha256: string;
}

export interface PseudonymousLocalDeletionPreparation {
  status: "pending" | "completed";
  memberTenantId?: string;
  queueJobIds?: readonly string[];
  acknowledgementSha256?: string;
}

export interface PseudonymousProviderFileInventory {
  mappingId: string;
  openaiFileId: string;
  openaiVectorStoreId: string;
  status: string;
}

export interface PseudonymousProviderStoreInventory {
  mappingId: string;
  openaiVectorStoreId: string;
  status: string;
}

/**
 * Exact, body-free inventory of the mapped member tenant and the owner's rows that are keyed to
 * that mapping. Raw subjects, prompts, result bodies, filenames, and locator contents are never
 * projected into an acknowledgement; the adapter hashes these identities before acknowledgement.
 */
export interface PseudonymousLocalDeletionInventory {
  ownerTenantId: string;
  memberTenantId: string;
  cloudMemberMappingId: string;
  databaseInventorySha256: string;
  sourceIds: readonly string[];
  documentVersionIds: readonly string[];
  normalizedObjectIds: readonly string[];
  conversationIds: readonly string[];
  conversationMessageIds: readonly string[];
  artifactIds: readonly string[];
  cacheIds: readonly string[];
  providerFiles: readonly PseudonymousProviderFileInventory[];
  providerStores: readonly PseudonymousProviderStoreInventory[];
  privateStorageLocators: readonly string[];
  normalizedStorageLocators: readonly string[];
  ownerExportIds: readonly string[];
  queueJobIds: readonly string[];
  cloudJobIds: readonly string[];
  databaseRowIds: readonly string[];
}

export interface PseudonymousLocalDeletionRepository {
  prepare(
    input: PseudonymousLocalDeletionIdentity & {
      requestedAt: Date;
      tombstoneIdentitySha256: string;
    },
  ): Promise<PseudonymousLocalDeletionPreparation>;
  inventory(input: PseudonymousLocalDeletionIdentity): Promise<PseudonymousLocalDeletionInventory>;
  finalize(
    input: PseudonymousLocalDeletionIdentity & {
      expectedMemberTenantId: string;
      expectedDatabaseInventorySha256: string;
      acknowledgementSha256: string;
      tombstoneIdentitySha256: string;
      tombstoneWorkspaceId: string;
      tombstoneWorkspaceSlug: string;
    },
  ): Promise<{ acknowledgementSha256: string }>;
  recordFailure(
    input: PseudonymousLocalDeletionIdentity & {
      phase: "local" | "storage" | "identity" | "tombstone";
      safeCode: string;
    },
  ): Promise<void>;
}

export interface PseudonymousProviderAuthorizationDeletionState {
  status: string;
  providerAuthorizationId: string | null;
  providerStartReceiptSha256: string | null;
  abortReceiptSha256: string | null;
  releaseReceiptSha256: string | null;
  uncertaintyReceiptSha256: string | null;
}

/**
 * A provider-bearing job is deletable only after its local row proves there is no callable or
 * unreported execution left. This decision deliberately returns one bit and never exposes provider
 * identifiers, usage, or member data through the deletion error path.
 */
export function isProviderAuthorizationDeletionSafe(
  authorization: PseudonymousProviderAuthorizationDeletionState,
): boolean {
  switch (authorization.status) {
    case "requested":
      return (
        authorization.providerAuthorizationId === null &&
        authorization.providerStartReceiptSha256 === null
      );
    case "denied":
    case "expired":
    case "released":
    case "aborted":
    case "settled":
    case "resolved_uncertain":
      return true;
    case "authorized":
    case "release_requested":
      return authorization.releaseReceiptSha256 !== null;
    case "abort_requested":
      return authorization.abortReceiptSha256 !== null;
    case "uncertain":
      return authorization.uncertaintyReceiptSha256 !== null;
    case "start_requested":
    case "start_authorized":
    case "started":
    case "settlement_pending":
    default:
      return false;
  }
}

export function createPseudonymousLocalDeletionRepository(
  db: Database,
  options: { now?: () => Date } = {},
): PseudonymousLocalDeletionRepository {
  const now = options.now ?? (() => new Date());
  return {
    async prepare(input) {
      assertIdentity(input);
      assertDate(input.requestedAt, "deletion requested-at time");
      assertSha256(input.tombstoneIdentitySha256, "tombstone identity checksum");
      return db.transaction(async (transaction) => {
        const member = await lockMember(transaction, input.ownerTenantId, input.internalMemberId);
        await assertIsolatedMemberTarget(
          transaction,
          input.ownerTenantId,
          member.id,
          member.memberTenantId,
        );

        const byRequest = await lockReconciliation(
          transaction,
          input.ownerTenantId,
          input.deletionId,
        );
        const byKey = await transaction.query.cloudDeletionReconciliations.findFirst({
          where: (table, operators) =>
            operators.and(
              operators.eq(table.tenantId, input.ownerTenantId),
              operators.eq(table.idempotencyKey, input.idempotencyKey),
            ),
        });
        if (byRequest && byKey && byRequest.id !== byKey.id) {
          throw deletionError("local_deletion_idempotency_conflict");
        }
        const existing = byRequest ?? byKey;
        if (existing) assertMatchingReconciliation(existing, input, member.id);
        if (existing?.completedAt && existing.acknowledgementSha256) {
          return {
            status: "completed",
            acknowledgementSha256: existing.acknowledgementSha256,
          };
        }
        if (member.accountStatus === "deleted") {
          throw deletionError("local_deletion_incomplete_tombstone");
        }

        const concurrent = await transaction.query.cloudDeletionReconciliations.findMany({
          where: (table, operators) =>
            operators.and(
              operators.eq(table.tenantId, input.ownerTenantId),
              operators.eq(table.cloudMemberMappingId, member.id),
              operators.isNull(table.completedAt),
            ),
        });
        if (concurrent.some((row) => row.cloudRequestId !== input.deletionId)) {
          throw deletionError("local_deletion_concurrent_request");
        }

        await lockAndAssertProviderDeletionSafe(
          transaction,
          input.ownerTenantId,
          member.memberTenantId,
        );

        const at = now();
        await transaction
          .update(workspaces)
          .set({ deletedAt: at, updatedAt: at })
          .where(eq(workspaces.id, member.memberTenantId));
        await transaction
          .update(cloudMemberMappings)
          .set({
            identitySubjectSha256: input.tombstoneIdentitySha256,
            accountStatus: "deletion_pending",
            acceptedPrivacyVersion: null,
            acceptedTermsVersion: null,
            quotaProfileVersion: null,
            providerAllowanceMicrousd: 0,
            approvedByUserId: null,
            approvedAt: null,
            suspendedAt: null,
            deletedAt: null,
            rowVersion: member.rowVersion + 1,
            updatedAt: at,
          })
          .where(
            and(
              eq(cloudMemberMappings.tenantId, input.ownerTenantId),
              eq(cloudMemberMappings.id, member.id),
              eq(cloudMemberMappings.memberTenantId, member.memberTenantId),
            ),
          );
        await transaction
          .update(cloudJobMappings)
          .set({ status: "deleting", cancellationRequestedAt: at, updatedAt: at })
          .where(
            and(
              eq(cloudJobMappings.tenantId, input.ownerTenantId),
              eq(cloudJobMappings.cloudMemberMappingId, member.id),
            ),
          );

        if (!existing) {
          await transaction.insert(cloudDeletionReconciliations).values({
            tenantId: input.ownerTenantId,
            cloudMemberMappingId: member.id,
            cloudRequestId: input.deletionId,
            commandSha256: input.commandSha256,
            idempotencyKey: input.idempotencyKey,
            localPhase: "in_progress",
            storagePhase: "in_progress",
            identityPhase: "in_progress",
            tombstonePhase: "in_progress",
            requestedAt: input.requestedAt,
            nextAttemptAt: at,
          });
        } else {
          await transaction
            .update(cloudDeletionReconciliations)
            .set({
              localPhase: "in_progress",
              storagePhase: "in_progress",
              identityPhase: "in_progress",
              tombstonePhase: "in_progress",
              lastSafeErrorCode: null,
              attemptCount: Math.min(existing.attemptCount + 1, 20),
              nextAttemptAt: at,
              rowVersion: existing.rowVersion + 1,
              updatedAt: at,
            })
            .where(
              and(
                eq(cloudDeletionReconciliations.tenantId, input.ownerTenantId),
                eq(cloudDeletionReconciliations.id, existing.id),
              ),
            );
        }
        const jobs = await transaction.query.cloudJobMappings.findMany({
          where: (table, operators) =>
            operators.and(
              operators.eq(table.tenantId, input.ownerTenantId),
              operators.eq(table.cloudMemberMappingId, member.id),
            ),
        });
        return {
          status: "pending",
          memberTenantId: member.memberTenantId,
          queueJobIds: jobs.flatMap((job) => (job.queueJobId ? [job.queueJobId] : [])),
        };
      });
    },

    async inventory(input) {
      assertIdentity(input);
      return db.transaction(async (transaction) => {
        const member = await lockMember(transaction, input.ownerTenantId, input.internalMemberId);
        const reconciliation = await lockReconciliation(
          transaction,
          input.ownerTenantId,
          input.deletionId,
        );
        assertMatchingReconciliation(reconciliation, input, member.id);
        if (reconciliation.completedAt) {
          throw deletionError("local_deletion_inventory_already_finalized");
        }
        if (member.accountStatus !== "deletion_pending") {
          throw deletionError("local_deletion_not_blocked");
        }
        await assertIsolatedMemberTarget(
          transaction,
          input.ownerTenantId,
          member.id,
          member.memberTenantId,
        );
        await lockAndAssertProviderDeletionSafe(
          transaction,
          input.ownerTenantId,
          member.memberTenantId,
        );
        return loadInventory(
          transaction,
          input.ownerTenantId,
          member.id,
          member.memberTenantId,
          input.internalMemberId,
        );
      });
    },

    async finalize(input) {
      assertIdentity(input);
      assertUuid(input.expectedMemberTenantId, "expected member tenant ID");
      assertSha256(input.expectedDatabaseInventorySha256, "database inventory checksum");
      assertSha256(input.acknowledgementSha256, "deletion acknowledgement checksum");
      assertSha256(input.tombstoneIdentitySha256, "tombstone identity checksum");
      assertUuid(input.tombstoneWorkspaceId, "tombstone workspace ID");
      assertTombstoneSlug(input.tombstoneWorkspaceSlug);
      return db.transaction(async (transaction) => {
        const member = await lockMember(transaction, input.ownerTenantId, input.internalMemberId);
        const reconciliation = await lockReconciliation(
          transaction,
          input.ownerTenantId,
          input.deletionId,
        );
        assertMatchingReconciliation(reconciliation, input, member.id);
        if (reconciliation.completedAt && reconciliation.acknowledgementSha256) {
          return { acknowledgementSha256: reconciliation.acknowledgementSha256 };
        }
        if (
          member.accountStatus !== "deletion_pending" ||
          member.memberTenantId !== input.expectedMemberTenantId ||
          member.memberTenantId === input.ownerTenantId
        ) {
          throw deletionError("local_deletion_target_changed");
        }
        await assertIsolatedMemberTarget(
          transaction,
          input.ownerTenantId,
          member.id,
          member.memberTenantId,
        );
        await lockAndAssertProviderDeletionSafe(
          transaction,
          input.ownerTenantId,
          member.memberTenantId,
        );
        const currentInventory = await loadInventory(
          transaction,
          input.ownerTenantId,
          member.id,
          member.memberTenantId,
          input.internalMemberId,
        );
        if (currentInventory.databaseInventorySha256 !== input.expectedDatabaseInventorySha256) {
          throw deletionError("local_deletion_inventory_changed");
        }

        const existingTombstone = await transaction.query.workspaces.findFirst({
          where: (table, operators) =>
            operators.or(
              operators.eq(table.id, input.tombstoneWorkspaceId),
              operators.eq(table.slug, input.tombstoneWorkspaceSlug),
            ),
        });
        if (
          existingTombstone &&
          (existingTombstone.id !== input.tombstoneWorkspaceId ||
            existingTombstone.slug !== input.tombstoneWorkspaceSlug ||
            existingTombstone.name !== TOMBSTONE_NAME ||
            !existingTombstone.deletedAt)
        ) {
          throw deletionError("local_deletion_tombstone_collision");
        }
        const at = now();
        if (!existingTombstone) {
          await transaction.insert(workspaces).values({
            id: input.tombstoneWorkspaceId,
            slug: input.tombstoneWorkspaceSlug,
            name: TOMBSTONE_NAME,
            deletedAt: at,
            createdAt: at,
            updatedAt: at,
          });
        }

        await deleteCloudJobGraph(
          transaction,
          input.ownerTenantId,
          currentInventory.databaseRowIds
            .filter((entry) => entry.startsWith("cloud_job_mapping:"))
            .map((entry) => entry.slice("cloud_job_mapping:".length)),
        );
        const targetOwnedJobs = await transaction.query.cloudJobMappings.findMany({
          where: (table, operators) => operators.eq(table.tenantId, member.memberTenantId),
          columns: { id: true },
        });
        await deleteCloudJobGraph(
          transaction,
          member.memberTenantId,
          targetOwnedJobs.map((job) => job.id),
        );
        if (currentInventory.ownerExportIds.length > 0) {
          const deletedExports = await transaction
            .delete(cloudOwnerMemberExports)
            .where(
              and(
                eq(cloudOwnerMemberExports.tenantId, input.ownerTenantId),
                eq(cloudOwnerMemberExports.internalMemberId, input.internalMemberId),
                inArray(cloudOwnerMemberExports.exportId, [...currentInventory.ownerExportIds]),
              ),
            )
            .returning({ exportId: cloudOwnerMemberExports.exportId });
          if (
            JSON.stringify(sorted(deletedExports.map((row) => row.exportId))) !==
            JSON.stringify(currentInventory.ownerExportIds)
          ) {
            throw deletionError("local_deletion_owner_export_delete_mismatch");
          }
        }

        const moved = await transaction
          .update(cloudMemberMappings)
          .set({
            memberTenantId: input.tombstoneWorkspaceId,
            identitySubjectSha256: input.tombstoneIdentitySha256,
            accountStatus: "deleted",
            acceptedPrivacyVersion: null,
            acceptedTermsVersion: null,
            quotaProfileVersion: null,
            providerAllowanceMicrousd: 0,
            approvedByUserId: null,
            approvedAt: null,
            suspendedAt: null,
            deletedAt: at,
            rowVersion: member.rowVersion + 1,
            updatedAt: at,
          })
          .where(
            and(
              eq(cloudMemberMappings.tenantId, input.ownerTenantId),
              eq(cloudMemberMappings.id, member.id),
              eq(cloudMemberMappings.memberTenantId, member.memberTenantId),
            ),
          )
          .returning({ id: cloudMemberMappings.id });
        if (moved.length !== 1) throw deletionError("local_deletion_target_changed");

        const deletedWorkspace = await transaction
          .delete(workspaces)
          .where(eq(workspaces.id, member.memberTenantId))
          .returning({ id: workspaces.id });
        if (deletedWorkspace.length !== 1) {
          throw deletionError("local_deletion_workspace_missing");
        }
        const completed = await transaction
          .update(cloudDeletionReconciliations)
          .set({
            acknowledgementSha256: input.acknowledgementSha256,
            localPhase: "complete",
            storagePhase: "complete",
            identityPhase: "complete",
            tombstonePhase: "complete",
            lastSafeErrorCode: null,
            completedAt: at,
            nextAttemptAt: at,
            rowVersion: reconciliation.rowVersion + 1,
            updatedAt: at,
          })
          .where(
            and(
              eq(cloudDeletionReconciliations.tenantId, input.ownerTenantId),
              eq(cloudDeletionReconciliations.id, reconciliation.id),
              eq(cloudDeletionReconciliations.commandSha256, input.commandSha256),
            ),
          )
          .returning({ id: cloudDeletionReconciliations.id });
        if (completed.length !== 1) throw deletionError("local_deletion_receipt_changed");
        return { acknowledgementSha256: input.acknowledgementSha256 };
      });
    },

    async recordFailure(input) {
      assertIdentity(input);
      if (!SAFE_CODE.test(input.safeCode)) throw new TypeError("Deletion safe code is invalid.");
      const existing = await findReconciliation(db, input.ownerTenantId, input.deletionId);
      if (existing.commandSha256 !== input.commandSha256 || existing.completedAt) return;
      const at = now();
      const nextAttemptAt = new Date(at.getTime() + 30_000);
      const phaseColumn = {
        local: { localPhase: "failed" as const },
        storage: { storagePhase: "failed" as const },
        identity: { identityPhase: "failed" as const },
        tombstone: { tombstonePhase: "failed" as const },
      }[input.phase];
      await db
        .update(cloudDeletionReconciliations)
        .set({
          ...phaseColumn,
          lastSafeErrorCode: input.safeCode,
          nextAttemptAt,
          rowVersion: existing.rowVersion + 1,
          updatedAt: at,
        })
        .where(
          and(
            eq(cloudDeletionReconciliations.tenantId, input.ownerTenantId),
            eq(cloudDeletionReconciliations.id, existing.id),
            eq(cloudDeletionReconciliations.commandSha256, input.commandSha256),
          ),
        );
    },
  };
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type QueryReader = Pick<Database, "query">;
type MemberRow = typeof cloudMemberMappings.$inferSelect;
type ReconciliationRow = typeof cloudDeletionReconciliations.$inferSelect;

async function lockAndAssertProviderDeletionSafe(
  transaction: Transaction,
  ownerTenantId: string,
  memberTenantId: string,
): Promise<void> {
  const authorizations = await transaction
    .select({
      status: cloudProviderExecutionAuthorizations.status,
      providerAuthorizationId: cloudProviderExecutionAuthorizations.providerAuthorizationId,
      providerStartReceiptSha256: cloudProviderExecutionAuthorizations.providerStartReceiptSha256,
      abortReceiptSha256: cloudProviderExecutionAuthorizations.abortReceiptSha256,
      releaseReceiptSha256: cloudProviderExecutionAuthorizations.releaseReceiptSha256,
      uncertaintyReceiptSha256: cloudProviderExecutionAuthorizations.uncertaintyReceiptSha256,
    })
    .from(cloudProviderExecutionAuthorizations)
    .where(
      and(
        eq(cloudProviderExecutionAuthorizations.tenantId, ownerTenantId),
        eq(cloudProviderExecutionAuthorizations.memberTenantId, memberTenantId),
      ),
    )
    .orderBy(cloudProviderExecutionAuthorizations.id)
    .for("update");
  if (authorizations.some((authorization) => !isProviderAuthorizationDeletionSafe(authorization))) {
    throw deletionError("local_deletion_provider_execution_unreconciled");
  }
}

async function lockMember(
  transaction: Transaction,
  ownerTenantId: string,
  internalMemberId: string,
): Promise<MemberRow> {
  const [member] = await transaction
    .select()
    .from(cloudMemberMappings)
    .where(
      and(
        eq(cloudMemberMappings.tenantId, ownerTenantId),
        eq(cloudMemberMappings.cloudMemberId, internalMemberId),
      ),
    )
    .limit(1)
    .for("update");
  if (!member) throw deletionError("local_deletion_member_mapping_missing");
  if (member.memberTenantId === ownerTenantId) {
    throw deletionError("local_deletion_owner_tenant_forbidden");
  }
  return member;
}

async function lockReconciliation(
  transaction: Transaction,
  ownerTenantId: string,
  deletionId: string,
): Promise<ReconciliationRow | undefined> {
  const [row] = await transaction
    .select()
    .from(cloudDeletionReconciliations)
    .where(
      and(
        eq(cloudDeletionReconciliations.tenantId, ownerTenantId),
        eq(cloudDeletionReconciliations.cloudRequestId, deletionId),
      ),
    )
    .limit(1)
    .for("update");
  return row;
}

async function findReconciliation(
  reader: QueryReader,
  ownerTenantId: string,
  deletionId: string,
): Promise<ReconciliationRow> {
  const row = await reader.query.cloudDeletionReconciliations.findFirst({
    where: (table, operators) =>
      operators.and(
        operators.eq(table.tenantId, ownerTenantId),
        operators.eq(table.cloudRequestId, deletionId),
      ),
  });
  if (!row) throw deletionError("local_deletion_receipt_missing");
  return row;
}

async function assertIsolatedMemberTarget(
  reader: QueryReader,
  ownerTenantId: string,
  mappingId: string,
  memberTenantId: string,
): Promise<void> {
  if (ownerTenantId === memberTenantId) {
    throw deletionError("local_deletion_owner_tenant_forbidden");
  }
  const [workspace, references, nestedMappings] = await Promise.all([
    reader.query.workspaces.findFirst({
      where: (table, operators) => operators.eq(table.id, memberTenantId),
    }),
    reader.query.cloudMemberMappings.findMany({
      where: (table, operators) => operators.eq(table.memberTenantId, memberTenantId),
      columns: { id: true, tenantId: true },
    }),
    reader.query.cloudMemberMappings.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true },
    }),
  ]);
  if (!workspace) throw deletionError("local_deletion_workspace_missing");
  if (
    references.length !== 1 ||
    references[0]?.id !== mappingId ||
    references[0]?.tenantId !== ownerTenantId
  ) {
    throw deletionError("local_deletion_workspace_shared");
  }
  if (nestedMappings.length > 0) {
    throw deletionError("local_deletion_workspace_not_isolated");
  }
}

async function loadInventory(
  reader: QueryReader,
  ownerTenantId: string,
  mappingId: string,
  memberTenantId: string,
  internalMemberId: string,
): Promise<PseudonymousLocalDeletionInventory> {
  const [
    jobs,
    crossIngressOperations,
    crossUploads,
    crossAuthorizations,
    ownerExportRows,
    sourceRows,
    versionRows,
    normalizedRows,
    conversationRows,
    messageRows,
    artifactRows,
    vectorStoreRows,
    fileMappingRows,
    retrievalRows,
    passageRows,
    annotationRows,
    regexHitRows,
    overlayIndexRows,
  ] = await Promise.all([
    reader.query.cloudJobMappings.findMany({
      where: (table, operators) =>
        operators.and(
          operators.eq(table.tenantId, ownerTenantId),
          operators.eq(table.cloudMemberMappingId, mappingId),
        ),
    }),
    reader.query.cloudIngressDownloadOperations.findMany({
      where: (table, operators) => operators.eq(table.memberTenantId, memberTenantId),
    }),
    reader.query.cloudImportedUploads.findMany({
      where: (table, operators) => operators.eq(table.memberTenantId, memberTenantId),
    }),
    reader.query.cloudProviderExecutionAuthorizations.findMany({
      where: (table, operators) => operators.eq(table.memberTenantId, memberTenantId),
    }),
    reader.query.cloudOwnerMemberExports.findMany({
      where: (table, operators) =>
        operators.and(
          operators.eq(table.tenantId, ownerTenantId),
          operators.eq(table.internalMemberId, internalMemberId),
        ),
    }),
    reader.query.documents.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true },
    }),
    reader.query.documentVersions.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true },
    }),
    reader.query.normalizedDocuments.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true, documentVersionId: true, storageLocator: true },
    }),
    reader.query.chatThreads.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true },
    }),
    reader.query.chatMessages.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true },
    }),
    reader.query.outputArtifacts.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true },
    }),
    reader.query.openaiVectorStores.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true, openaiVectorStoreId: true, status: true },
    }),
    reader.query.openaiFileMappings.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true, vectorStoreId: true, openaiFileId: true, status: true },
    }),
    reader.query.retrievalRuns.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true },
    }),
    reader.query.retrievedPassages.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true },
    }),
    reader.query.passageContextAnnotations.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true },
    }),
    reader.query.regexTermHits.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true },
    }),
    reader.query.documentRegexOverlayIndexes.findMany({
      where: (table, operators) => operators.eq(table.tenantId, memberTenantId),
      columns: { id: true },
    }),
  ]);
  const jobIds = new Set(jobs.map((job) => job.id));
  for (const row of [...crossIngressOperations, ...crossUploads, ...crossAuthorizations]) {
    if (row.tenantId !== ownerTenantId || !jobIds.has(row.cloudJobMappingId)) {
      throw deletionError("local_deletion_cross_tenant_reference");
    }
  }
  for (const ownerExport of ownerExportRows) {
    if (
      ownerExport.tenantId !== ownerTenantId ||
      ownerExport.internalMemberId !== internalMemberId ||
      ownerExport.localRelativePath !== `owner-exports/${ownerExport.exportId}.json`
    ) {
      throw deletionError("local_deletion_owner_export_scope_mismatch");
    }
  }
  const localResults =
    jobs.length === 0
      ? []
      : await reader.query.cloudLocalResults.findMany({
          where: (table, operators) =>
            operators.and(
              operators.eq(table.tenantId, ownerTenantId),
              operators.inArray(
                table.cloudJobMappingId,
                jobs.map((job) => job.id),
              ),
            ),
        });
  if (localResults.some((result) => result.localArtifactId !== null)) {
    throw deletionError("local_deletion_owner_artifact_ambiguous");
  }

  const storeById = new Map(vectorStoreRows.map((store) => [store.id, store]));
  const providerFiles = fileMappingRows.map((mapping) => {
    const store = storeById.get(mapping.vectorStoreId);
    if (!store) throw deletionError("local_deletion_provider_mapping_incomplete");
    return {
      mappingId: mapping.id,
      openaiFileId: mapping.openaiFileId,
      openaiVectorStoreId: store.openaiVectorStoreId,
      status: mapping.status,
    };
  });
  const providerStores = vectorStoreRows.map((store) => ({
    mappingId: store.id,
    openaiVectorStoreId: store.openaiVectorStoreId,
    status: store.status,
  }));

  const privateStorageLocators = [
    ...crossUploads.map((upload) => upload.storageLocator),
    ...localResults.flatMap((result) => [
      result.resultStorageLocator,
      result.provenanceStorageLocator,
    ]),
  ];
  const normalizedStorageLocators = [
    ...crossUploads.flatMap((upload) =>
      upload.normalizedStorageLocator ? [upload.normalizedStorageLocator] : [],
    ),
    ...normalizedRows.map((row) => row.storageLocator),
  ];
  assertStorageScope({
    memberTenantId,
    jobs,
    uploads: crossUploads,
    localResults,
    normalizedRows,
  });

  const sourceIds = [
    ...sourceRows.map((row) => `document:${row.id}`),
    ...crossUploads.map((row) => `cloud_upload:${row.id}`),
  ];
  const normalizedObjectIds = [
    ...normalizedRows.map((row) => `normalized_document:${row.id}`),
    ...crossUploads.flatMap((row) =>
      row.normalizedStorageLocator ? [`cloud_upload_normalized:${row.id}`] : [],
    ),
  ];
  const artifactIds = [
    ...artifactRows.map((row) => `output_artifact:${row.id}`),
    ...localResults.map((row) => `cloud_local_result:${row.id}`),
  ];
  const cacheIds = [
    ...retrievalRows.map((row) => `retrieval_run:${row.id}`),
    ...passageRows.map((row) => `retrieved_passage:${row.id}`),
    ...annotationRows.map((row) => `passage_annotation:${row.id}`),
    ...regexHitRows.map((row) => `regex_hit:${row.id}`),
    ...overlayIndexRows.map((row) => `overlay_index:${row.id}`),
  ];
  const databaseRowIds = [
    ...jobs.map((row) => `cloud_job_mapping:${row.id}`),
    ...crossIngressOperations.map((row) => `cloud_ingress_operation:${row.operationId}`),
    ...crossUploads.map((row) => `cloud_imported_upload:${row.id}`),
    ...crossAuthorizations.map((row) => `cloud_provider_authorization:${row.id}`),
    ...ownerExportRows.map((row) => `cloud_owner_export:${row.id}`),
    ...localResults.map((row) => `cloud_local_result:${row.id}`),
    ...sourceIds,
    ...versionRows.map((row) => `document_version:${row.id}`),
    ...normalizedObjectIds,
    ...conversationRows.map((row) => `chat_thread:${row.id}`),
    ...messageRows.map((row) => `chat_message:${row.id}`),
    ...artifactIds,
    ...cacheIds,
    ...providerFiles.map((row) => `provider_file_mapping:${row.mappingId}`),
    ...providerStores.map((row) => `provider_store_mapping:${row.mappingId}`),
  ];
  const inventoryWithoutChecksum = {
    ownerTenantId,
    memberTenantId,
    cloudMemberMappingId: mappingId,
    sourceIds: sorted(sourceIds),
    documentVersionIds: sorted([
      ...versionRows.map((row) => row.id),
      ...crossUploads.flatMap((row) => (row.normalizedStorageLocator ? [row.id] : [])),
    ]),
    normalizedObjectIds: sorted(normalizedObjectIds),
    conversationIds: sorted(conversationRows.map((row) => row.id)),
    conversationMessageIds: sorted(messageRows.map((row) => row.id)),
    artifactIds: sorted(artifactIds),
    cacheIds: sorted(cacheIds),
    providerFiles: [...providerFiles].sort(compareProviderFile),
    providerStores: [...providerStores].sort(compareProviderStore),
    privateStorageLocators: sorted(privateStorageLocators),
    normalizedStorageLocators: sorted(normalizedStorageLocators),
    ownerExportIds: sorted(ownerExportRows.map((row) => row.exportId)),
    queueJobIds: sorted(jobs.flatMap((job) => (job.queueJobId ? [job.queueJobId] : []))),
    cloudJobIds: sorted(jobs.map((job) => job.cloudJobId)),
    databaseRowIds: sorted(databaseRowIds),
  } satisfies Omit<PseudonymousLocalDeletionInventory, "databaseInventorySha256">;
  return {
    ...inventoryWithoutChecksum,
    databaseInventorySha256: sha256(JSON.stringify(inventoryWithoutChecksum)),
  };
}

async function deleteCloudJobGraph(
  transaction: Transaction,
  tenantId: string,
  jobMappingIds: readonly string[],
): Promise<void> {
  const ids = [...new Set(jobMappingIds)];
  if (ids.length === 0) return;
  await transaction
    .delete(cloudDeliveryOutbox)
    .where(
      and(
        eq(cloudDeliveryOutbox.tenantId, tenantId),
        inArray(cloudDeliveryOutbox.cloudJobMappingId, ids),
      ),
    );
  await transaction
    .delete(cloudLocalResults)
    .where(
      and(
        eq(cloudLocalResults.tenantId, tenantId),
        inArray(cloudLocalResults.cloudJobMappingId, ids),
      ),
    );
  await transaction
    .delete(cloudJobMappings)
    .where(and(eq(cloudJobMappings.tenantId, tenantId), inArray(cloudJobMappings.id, ids)));
}

function assertStorageScope(input: {
  memberTenantId: string;
  jobs: readonly (typeof cloudJobMappings.$inferSelect)[];
  uploads: readonly (typeof cloudImportedUploads.$inferSelect)[];
  localResults: readonly (typeof cloudLocalResults.$inferSelect)[];
  normalizedRows: readonly Pick<
    typeof normalizedDocuments.$inferSelect,
    "id" | "documentVersionId" | "storageLocator"
  >[];
}): void {
  const cloudJobByMapping = new Map(input.jobs.map((job) => [job.id, job.cloudJobId]));
  for (const upload of input.uploads) {
    const ingressPrefix = `local-cloud-private:v1/ingress/${input.memberTenantId}/${upload.cloudUploadId}/`;
    if (!upload.storageLocator.startsWith(ingressPrefix)) {
      throw deletionError("local_deletion_storage_scope_mismatch");
    }
    if (
      upload.normalizedStorageLocator &&
      !upload.normalizedStorageLocator.startsWith(
        `local-normalized:v1/${input.memberTenantId}/${upload.id}/`,
      )
    ) {
      throw deletionError("local_deletion_storage_scope_mismatch");
    }
  }
  for (const result of input.localResults) {
    const cloudJobId = cloudJobByMapping.get(result.cloudJobMappingId);
    if (
      !cloudJobId ||
      !result.resultStorageLocator.startsWith(
        `local-cloud-private:v1/artifacts/${input.memberTenantId}/${cloudJobId}/result-`,
      ) ||
      !result.provenanceStorageLocator.startsWith(
        `local-cloud-private:v1/artifacts/${input.memberTenantId}/${cloudJobId}/provenance-`,
      )
    ) {
      throw deletionError("local_deletion_storage_scope_mismatch");
    }
  }
  for (const normalized of input.normalizedRows) {
    if (
      !normalized.storageLocator.startsWith(
        `local-normalized:v1/${input.memberTenantId}/${normalized.documentVersionId}/`,
      )
    ) {
      throw deletionError("local_deletion_storage_scope_mismatch");
    }
  }
}

function assertMatchingReconciliation(
  row: ReconciliationRow | undefined,
  input: PseudonymousLocalDeletionIdentity,
  mappingId: string,
): asserts row is ReconciliationRow {
  if (!row) throw deletionError("local_deletion_receipt_missing");
  if (
    row.cloudMemberMappingId !== mappingId ||
    row.cloudRequestId !== input.deletionId ||
    row.idempotencyKey !== input.idempotencyKey ||
    row.commandSha256 !== input.commandSha256
  ) {
    throw deletionError("local_deletion_command_conflict");
  }
}

function assertIdentity(input: PseudonymousLocalDeletionIdentity): void {
  assertUuid(input.ownerTenantId, "owner tenant ID");
  assertUuid(input.internalMemberId, "internal member ID");
  assertUuid(input.deletionId, "deletion ID");
  assertSha256(input.commandSha256, "deletion command checksum");
  if (input.idempotencyKey.length < 8 || input.idempotencyKey.length > 128) {
    throw new TypeError("Deletion idempotency key is invalid.");
  }
}

function assertUuid(value: string, label: string): void {
  if (!UUID.test(value)) throw new TypeError(`${label} must be a UUID.`);
}

function assertSha256(value: string, label: string): void {
  if (!SHA256.test(value)) throw new TypeError(`${label} must be a SHA-256 checksum.`);
}

function assertDate(value: Date, label: string): void {
  if (!Number.isFinite(value.getTime())) throw new TypeError(`${label} must be finite.`);
}

function assertTombstoneSlug(value: string): void {
  if (!/^deleted-cloud-member-[a-f0-9]{32}$/u.test(value)) {
    throw new TypeError("Tombstone workspace slug is invalid.");
  }
}

function compareProviderFile(
  left: PseudonymousProviderFileInventory,
  right: PseudonymousProviderFileInventory,
): number {
  return `${left.mappingId}:${left.openaiFileId}:${left.openaiVectorStoreId}:${left.status}`.localeCompare(
    `${right.mappingId}:${right.openaiFileId}:${right.openaiVectorStoreId}:${right.status}`,
  );
}

function compareProviderStore(
  left: PseudonymousProviderStoreInventory,
  right: PseudonymousProviderStoreInventory,
): number {
  return `${left.mappingId}:${left.openaiVectorStoreId}:${left.status}`.localeCompare(
    `${right.mappingId}:${right.openaiVectorStoreId}:${right.status}`,
  );
}

function sorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function deletionError(safeCode: string): PseudonymousLocalDeletionRepositoryError {
  return new PseudonymousLocalDeletionRepositoryError(safeCode);
}

export class PseudonymousLocalDeletionRepositoryError extends Error {
  constructor(readonly safeCode: string) {
    super(`Pseudonymous local deletion failed (${safeCode}).`);
    this.name = "PseudonymousLocalDeletionRepositoryError";
  }
}
