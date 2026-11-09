import {
  and,
  asc,
  desc,
  eq,
  gte,
  gt,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import type { ExactSearch } from "@agng/shared";

import type { Database } from "./client.js";
import { AmbiguousSourceError, ResourceNotFoundError, TenantAccessError } from "./errors.js";
import {
  activeDocumentVersions,
  auditEvents,
  cloudAdminCommands,
  cloudDeletionReconciliations,
  cloudDeliveryOutbox,
  cloudBridgeDevices,
  cloudControlTombstones,
  cloudExtensionSettings,
  cloudIngressDownloadOperations,
  cloudImportedUploads,
  cloudJobMappings,
  cloudLocalResults,
  cloudMemberMappings,
  cloudOwnerMemberExports,
  cloudPairingCeremonies,
  cloudProcessingProfiles,
  cloudQuotaDefinitions,
  cloudProviderExecutionAuthorizations,
  cloudSourceReleases,
  documents,
  documentVersions,
  normalizedDocuments,
  outputArtifacts,
  retrievalRuns,
  retrievalRunSources,
  retrievedPassages,
  synthesisRuns,
  synthesisSources,
  syncRuns,
  workspaceMembers,
} from "./schema.js";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export interface DocumentSearchOptions {
  corpusRootId: string;
  search: ExactSearch;
  limit?: number;
}

export interface AuditEventInput {
  actorUserId?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  requestId?: string;
  details?: Record<string, unknown>;
}

export interface OutputArtifactInput {
  synthesisRunId: string;
  outputRootId: string;
  format: "markdown" | "text";
  writeIdempotencyKey: string;
  outputPath: string;
  outputSha256: string;
  manifestPath: string;
  manifestSha256: string;
  byteSize: number;
}

export function assertTenantId(tenantId: string): string {
  if (!uuidPattern.test(tenantId)) {
    throw new TenantAccessError("A valid server-derived workspace ID is required.");
  }
  return tenantId;
}

export function buildDocumentSearchPredicate(
  tenantId: string,
  corpusRootId: string,
  search: ExactSearch,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(corpusRootId, "corpus root ID");

  const predicates: SQL<unknown>[] = [
    eq(documents.tenantId, tenantId),
    eq(documents.corpusRootId, corpusRootId),
    isNull(documents.tombstonedAt),
    eq(documentVersions.ingestionStatus, "searchable"),
  ];

  if (search.exactName) {
    predicates.push(sql`lower(${documents.filename}) = lower(${search.exactName})`);
  }
  if (search.query) {
    const pattern = `%${escapeLikePattern(search.query)}%`;
    predicates.push(
      or(ilike(documents.filename, pattern), ilike(documents.displayPath, pattern)) ?? sql`false`,
    );
  }
  if (search.pathPrefix) {
    const prefix = normalizePathPrefix(search.pathPrefix);
    const descendantPattern = prefix === "/" ? "/%" : `${escapeLikePattern(prefix)}/%`;
    predicates.push(
      or(
        eq(documents.normalizedPath, prefix),
        ilike(documents.normalizedPath, descendantPattern),
      ) ?? sql`false`,
    );
  }
  if (search.extension) {
    predicates.push(sql`lower(${documents.extension}) = lower(${search.extension})`);
  }
  if (search.modifiedAfter) {
    predicates.push(gte(documentVersions.serverModifiedAt, new Date(search.modifiedAfter)));
  }
  if (search.modifiedBefore) {
    predicates.push(lte(documentVersions.serverModifiedAt, new Date(search.modifiedBefore)));
  }
  if (search.dropboxFileId) {
    predicates.push(eq(documents.dropboxFileId, search.dropboxFileId));
  }

  return and(...predicates) ?? sql`false`;
}

export function buildDocumentSearchQuery(
  db: Database,
  tenantId: string,
  options: DocumentSearchOptions,
) {
  const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
  const predicate = buildDocumentSearchPredicate(tenantId, options.corpusRootId, options.search);
  const query = options.search.query.trim();
  const relevanceOrder = query
    ? sql<number>`CASE
        WHEN lower(${documents.filename}) = lower(${query}) THEN 0
        WHEN lower(${documents.filename}) LIKE lower(${`${escapeLikePattern(query)}%`}) THEN 1
        ELSE 2
      END`
    : sql<number>`0`;
  const similarityOrder = query
    ? sql<number>`similarity(lower(${documents.filename}), lower(${query}))`
    : sql<number>`0`;

  return db
    .select({
      documentId: documents.id,
      documentVersionId: documentVersions.id,
      corpusRootId: documents.corpusRootId,
      dropboxFileId: documents.dropboxFileId,
      dropboxRevision: documentVersions.dropboxRevision,
      filename: documents.filename,
      displayPath: documents.displayPath,
      extension: documents.extension,
      mimeType: documents.mimeType,
      byteSize: documentVersions.byteSize,
      serverModifiedAt: documentVersions.serverModifiedAt,
      sourceSha256: documentVersions.sourceSha256,
      status: documents.status,
    })
    .from(documents)
    .innerJoin(
      activeDocumentVersions,
      and(
        eq(activeDocumentVersions.tenantId, documents.tenantId),
        eq(activeDocumentVersions.documentId, documents.id),
      ),
    )
    .innerJoin(
      documentVersions,
      and(
        eq(documentVersions.tenantId, activeDocumentVersions.tenantId),
        eq(documentVersions.id, activeDocumentVersions.documentVersionId),
      ),
    )
    .where(predicate)
    .orderBy(
      asc(relevanceOrder),
      desc(similarityOrder),
      asc(documents.normalizedPath),
      asc(documents.id),
    )
    .limit(limit);
}

export function buildApprovedSynthesisPredicate(
  tenantId: string,
  synthesisRunId: string,
  outputRootId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(synthesisRunId, "synthesis run ID");
  assertUuid(outputRootId, "output root ID");
  return (
    and(
      eq(synthesisRuns.tenantId, tenantId),
      eq(synthesisRuns.id, synthesisRunId),
      eq(synthesisRuns.status, "approved"),
      eq(synthesisRuns.outputRootId, outputRootId),
    ) ?? sql`false`
  );
}

/** Tenant and cloud identity are inseparable at every local relay lookup. */
export function buildCloudJobMappingPredicate(
  tenantId: string,
  cloudJobId: string,
  cloudIdempotencyKey?: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(cloudJobId, "cloud job ID");
  if (cloudIdempotencyKey !== undefined) {
    assertOpaqueIdempotencyKey(cloudIdempotencyKey);
  }
  return (
    and(
      eq(cloudJobMappings.tenantId, tenantId),
      eq(cloudJobMappings.cloudJobId, cloudJobId),
      ...(cloudIdempotencyKey === undefined
        ? []
        : [eq(cloudJobMappings.cloudIdempotencyKey, cloudIdempotencyKey)]),
    ) ?? sql`false`
  );
}

export function buildCloudTenantJobPredicate(tenantId: string): SQL<unknown> {
  assertTenantId(tenantId);
  return eq(cloudJobMappings.tenantId, tenantId);
}

export function buildCloudExtensionSettingsPredicate(tenantId: string): SQL<unknown> {
  assertTenantId(tenantId);
  return eq(cloudExtensionSettings.tenantId, tenantId);
}

export function buildCloudIngressOperationIdentityPredicate(
  tenantId: string,
  operationId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(operationId, "cloud ingress operation ID");
  return (
    and(
      eq(cloudIngressDownloadOperations.tenantId, tenantId),
      eq(cloudIngressDownloadOperations.operationId, operationId),
    ) ?? sql`false`
  );
}

export function buildCloudPairingCeremonyPredicate(
  tenantId: string,
  enrollmentId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(enrollmentId, "pairing enrollment ID");
  return (
    and(
      eq(cloudPairingCeremonies.tenantId, tenantId),
      eq(cloudPairingCeremonies.enrollmentId, enrollmentId),
    ) ?? sql`false`
  );
}

export function buildCloudBridgeDevicePredicate(tenantId: string, deviceId: string): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(deviceId, "cloud bridge device ID");
  return (
    and(eq(cloudBridgeDevices.tenantId, tenantId), eq(cloudBridgeDevices.deviceId, deviceId)) ??
    sql`false`
  );
}

export function buildCloudMemberMappingIdentityPredicate(
  tenantId: string,
  mappingId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(mappingId, "cloud member mapping ID");
  return (
    and(eq(cloudMemberMappings.tenantId, tenantId), eq(cloudMemberMappings.id, mappingId)) ??
    sql`false`
  );
}

export function buildCloudMemberMappingCloudIdentityPredicate(
  tenantId: string,
  cloudMemberId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(cloudMemberId, "cloud member ID");
  return (
    and(
      eq(cloudMemberMappings.tenantId, tenantId),
      eq(cloudMemberMappings.cloudMemberId, cloudMemberId),
    ) ?? sql`false`
  );
}

export function buildCloudProcessingProfileIdentityPredicate(
  tenantId: string,
  profileId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(profileId, "cloud processing profile ID");
  return (
    and(
      eq(cloudProcessingProfiles.tenantId, tenantId),
      eq(cloudProcessingProfiles.id, profileId),
    ) ?? sql`false`
  );
}

export function buildCloudQuotaDefinitionIdentityPredicate(
  tenantId: string,
  quotaDefinitionId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(quotaDefinitionId, "cloud quota definition ID");
  return (
    and(
      eq(cloudQuotaDefinitions.tenantId, tenantId),
      eq(cloudQuotaDefinitions.id, quotaDefinitionId),
    ) ?? sql`false`
  );
}

export function buildCloudControlTombstoneIdentityPredicate(
  tenantId: string,
  tombstoneId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(tombstoneId, "cloud control tombstone ID");
  return (
    and(
      eq(cloudControlTombstones.tenantId, tenantId),
      eq(cloudControlTombstones.id, tombstoneId),
    ) ?? sql`false`
  );
}

export function buildCloudImportedUploadIdentityPredicate(
  tenantId: string,
  importedUploadId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(importedUploadId, "cloud imported upload ID");
  return (
    and(
      eq(cloudImportedUploads.tenantId, tenantId),
      eq(cloudImportedUploads.id, importedUploadId),
    ) ?? sql`false`
  );
}

export function buildCloudSourceReleaseIdentityPredicate(
  tenantId: string,
  releaseId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(releaseId, "cloud source release ID");
  return (
    and(eq(cloudSourceReleases.tenantId, tenantId), eq(cloudSourceReleases.id, releaseId)) ??
    sql`false`
  );
}

export function buildDueCloudDeliveryPredicate(tenantId: string, now: Date): SQL<unknown> {
  assertTenantId(tenantId);
  assertFiniteDate(now, "delivery cutoff");
  return (
    and(
      eq(cloudDeliveryOutbox.tenantId, tenantId),
      inArray(cloudDeliveryOutbox.status, ["pending", "retryable"]),
      isNull(cloudDeliveryOutbox.deliveredAt),
      lte(cloudDeliveryOutbox.nextAttemptAt, now),
    ) ?? sql`false`
  );
}

export function buildCloudDeliveryIdentityPredicate(
  tenantId: string,
  deliveryId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(deliveryId, "cloud delivery ID");
  return (
    and(eq(cloudDeliveryOutbox.tenantId, tenantId), eq(cloudDeliveryOutbox.id, deliveryId)) ??
    sql`false`
  );
}

export function buildCloudLocalResultIdentityPredicate(
  tenantId: string,
  resultId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(resultId, "cloud local result ID");
  return (
    and(eq(cloudLocalResults.tenantId, tenantId), eq(cloudLocalResults.id, resultId)) ?? sql`false`
  );
}

export function buildDueCloudCommandPredicate(tenantId: string, now: Date): SQL<unknown> {
  assertTenantId(tenantId);
  assertFiniteDate(now, "command cutoff");
  return (
    and(
      eq(cloudAdminCommands.tenantId, tenantId),
      inArray(cloudAdminCommands.status, ["pending", "sent"]),
      lte(cloudAdminCommands.nextAttemptAt, now),
    ) ?? sql`false`
  );
}

export function buildCloudCommandIdentityPredicate(
  tenantId: string,
  commandId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(commandId, "cloud command ID");
  return (
    and(eq(cloudAdminCommands.tenantId, tenantId), eq(cloudAdminCommands.id, commandId)) ??
    sql`false`
  );
}

export function buildCloudOwnerMemberExportIdentityPredicate(
  tenantId: string,
  commandId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(commandId, "cloud owner export command ID");
  return (
    and(
      eq(cloudOwnerMemberExports.tenantId, tenantId),
      eq(cloudOwnerMemberExports.commandId, commandId),
    ) ?? sql`false`
  );
}

/**
 * The only read path for locally persisted owner exports: one authenticated tenant and one exact
 * command identity. Expired, non-export, or non-acknowledged commands intentionally look absent.
 */
export async function loadUnexpiredCloudOwnerMemberExport(
  db: Database,
  tenantId: string,
  commandId: string,
  observedAt: Date,
): Promise<typeof cloudOwnerMemberExports.$inferSelect | undefined> {
  assertFiniteDate(observedAt, "owner export observation time");
  const [row] = await db
    .select({
      id: cloudOwnerMemberExports.id,
      commandId: cloudOwnerMemberExports.commandId,
      tenantId: cloudOwnerMemberExports.tenantId,
      exportId: cloudOwnerMemberExports.exportId,
      internalMemberId: cloudOwnerMemberExports.internalMemberId,
      documentSha256: cloudOwnerMemberExports.documentSha256,
      documentBytes: cloudOwnerMemberExports.documentBytes,
      recordCount: cloudOwnerMemberExports.recordCount,
      exportRowVersion: cloudOwnerMemberExports.exportRowVersion,
      localRelativePath: cloudOwnerMemberExports.localRelativePath,
      finalizedAt: cloudOwnerMemberExports.finalizedAt,
      retentionExpiresAt: cloudOwnerMemberExports.retentionExpiresAt,
      retrievedAt: cloudOwnerMemberExports.retrievedAt,
      createdAt: cloudOwnerMemberExports.createdAt,
      updatedAt: cloudOwnerMemberExports.updatedAt,
    })
    .from(cloudOwnerMemberExports)
    .innerJoin(
      cloudAdminCommands,
      and(
        eq(cloudAdminCommands.tenantId, cloudOwnerMemberExports.tenantId),
        eq(cloudAdminCommands.id, cloudOwnerMemberExports.commandId),
      ),
    )
    .where(
      and(
        buildCloudOwnerMemberExportIdentityPredicate(tenantId, commandId),
        eq(cloudAdminCommands.commandKind, "export_member_data"),
        eq(cloudAdminCommands.status, "acknowledged"),
        gt(cloudOwnerMemberExports.retentionExpiresAt, observedAt),
      ),
    )
    .limit(1);
  return row;
}

/** Bounded local-retention inventory used only by the owner-station export eraser. */
export async function listExpiredCloudOwnerMemberExports(
  db: Database,
  tenantId: string,
  observedAt: Date,
  limit: number,
): Promise<(typeof cloudOwnerMemberExports.$inferSelect)[]> {
  assertTenantId(tenantId);
  assertFiniteDate(observedAt, "owner export cleanup observation time");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    throw new TypeError("Owner export cleanup limit must be between 1 and 500.");
  }
  return db.query.cloudOwnerMemberExports.findMany({
    where: (table, operators) =>
      operators.and(
        operators.eq(table.tenantId, tenantId),
        operators.lte(table.retentionExpiresAt, observedAt),
      ),
    orderBy: (table, operators) => [operators.asc(table.retentionExpiresAt)],
    limit,
  });
}

/** Exact tenant/export lookup for reconciling a deterministic owner-only file. */
export async function loadCloudOwnerMemberExportByExportId(
  db: Database,
  tenantId: string,
  exportId: string,
): Promise<typeof cloudOwnerMemberExports.$inferSelect | undefined> {
  assertTenantId(tenantId);
  assertUuid(exportId, "owner export ID");
  return db.query.cloudOwnerMemberExports.findFirst({
    where: (table, operators) =>
      operators.and(operators.eq(table.tenantId, tenantId), operators.eq(table.exportId, exportId)),
  });
}

/** Deletes one expired registry row only when its tenant, row ID, and retention fence still match. */
export async function deleteExpiredCloudOwnerMemberExport(
  db: Database,
  tenantId: string,
  rowId: string,
  observedAt: Date,
): Promise<boolean> {
  assertTenantId(tenantId);
  assertUuid(rowId, "owner export row ID");
  assertFiniteDate(observedAt, "owner export cleanup observation time");
  const deleted = await db
    .delete(cloudOwnerMemberExports)
    .where(
      and(
        eq(cloudOwnerMemberExports.tenantId, tenantId),
        eq(cloudOwnerMemberExports.id, rowId),
        lte(cloudOwnerMemberExports.retentionExpiresAt, observedAt),
      ),
    )
    .returning({ id: cloudOwnerMemberExports.id });
  return deleted.length === 1;
}

export function buildCloudDeletionIdentityPredicate(
  tenantId: string,
  deletionId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(deletionId, "cloud deletion reconciliation ID");
  return (
    and(
      eq(cloudDeletionReconciliations.tenantId, tenantId),
      eq(cloudDeletionReconciliations.id, deletionId),
    ) ?? sql`false`
  );
}

export function buildProviderAuthorizationIdentityPredicate(
  tenantId: string,
  authorizationId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(authorizationId, "local provider authorization ID");
  return (
    and(
      eq(cloudProviderExecutionAuthorizations.tenantId, tenantId),
      eq(cloudProviderExecutionAuthorizations.id, authorizationId),
    ) ?? sql`false`
  );
}

/** Binds one remote authorization incident to its exact tenant-owned local job mapping. */
export function buildProviderAuthorizationIncidentPredicate(
  tenantId: string,
  cloudJobMappingId: string,
  providerAuthorizationId: string,
): SQL<unknown> {
  assertTenantId(tenantId);
  assertUuid(cloudJobMappingId, "local cloud job mapping ID");
  assertUuid(providerAuthorizationId, "provider authorization ID");
  return (
    and(
      eq(cloudProviderExecutionAuthorizations.tenantId, tenantId),
      eq(cloudProviderExecutionAuthorizations.cloudJobMappingId, cloudJobMappingId),
      eq(cloudProviderExecutionAuthorizations.providerAuthorizationId, providerAuthorizationId),
    ) ?? sql`false`
  );
}

export async function loadCloudRelayQueueSummary(
  db: Database,
  tenantId: string,
): Promise<{ queued: number; leased: number; running: number; deliveryPending: number }> {
  assertTenantId(tenantId);
  const [jobGroups, deliveryRows] = await Promise.all([
    db
      .select({ status: cloudJobMappings.status, count: sql<number>`count(*)::int` })
      .from(cloudJobMappings)
      .where(eq(cloudJobMappings.tenantId, tenantId))
      .groupBy(cloudJobMappings.status),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(cloudDeliveryOutbox)
      .where(
        and(
          eq(cloudDeliveryOutbox.tenantId, tenantId),
          inArray(cloudDeliveryOutbox.status, ["pending", "retryable", "delivering"]),
          isNull(cloudDeliveryOutbox.deliveredAt),
        ),
      ),
  ]);
  const counts = new Map(jobGroups.map((row) => [row.status, row.count]));
  return {
    queued: (counts.get("received") ?? 0) + (counts.get("queued_local") ?? 0),
    leased: counts.get("accepted_local") ?? 0,
    running: counts.get("running_local") ?? 0,
    deliveryPending: deliveryRows[0]?.count ?? 0,
  };
}

export class TenantRepository {
  public readonly tenantId: string;

  public constructor(
    private readonly db: Database,
    tenantId: string,
  ) {
    this.tenantId = assertTenantId(tenantId);
  }

  public async requireMembership(userId: string): Promise<"owner" | "member"> {
    assertUserId(userId);
    const [membership] = await this.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.tenantId, this.tenantId), eq(workspaceMembers.userId, userId)))
      .limit(1);
    if (!membership) throw new TenantAccessError();
    return membership.role;
  }

  public async searchDocuments(options: DocumentSearchOptions) {
    return buildDocumentSearchQuery(this.db, this.tenantId, options);
  }

  public async resolveSingleDocument(options: DocumentSearchOptions) {
    const candidates = await buildDocumentSearchQuery(this.db, this.tenantId, {
      ...options,
      limit: Math.max(2, options.limit ?? 2),
    });
    if (candidates.length === 0) throw new ResourceNotFoundError("Document");
    if (candidates.length > 1) {
      throw new AmbiguousSourceError(candidates.map((candidate) => candidate.documentId));
    }
    return candidates[0];
  }

  public async freezeRetrievalSources(
    retrievalRunId: string,
    orderedDocumentVersionIds: readonly string[],
  ): Promise<void> {
    assertUuid(retrievalRunId, "retrieval run ID");
    const versionIds = uniqueUuidList(orderedDocumentVersionIds, "document version ID");
    if (versionIds.length === 0) throw new ResourceNotFoundError("Authorized source set");

    await this.db.transaction(async (transaction) => {
      const [run] = await transaction
        .select({ status: retrievalRuns.status })
        .from(retrievalRuns)
        .where(and(eq(retrievalRuns.tenantId, this.tenantId), eq(retrievalRuns.id, retrievalRunId)))
        .limit(1)
        .for("update");
      if (!run) throw new ResourceNotFoundError("Retrieval run");

      const existingSources = await transaction
        .select({ documentVersionId: retrievalRunSources.documentVersionId })
        .from(retrievalRunSources)
        .where(
          and(
            eq(retrievalRunSources.tenantId, this.tenantId),
            eq(retrievalRunSources.retrievalRunId, retrievalRunId),
          ),
        )
        .orderBy(asc(retrievalRunSources.ordinal));
      if (existingSources.length > 0) {
        const existingIds = existingSources.map((source) => source.documentVersionId);
        if (
          existingIds.length === versionIds.length &&
          existingIds.every((versionId, index) => versionId === versionIds[index])
        ) {
          return;
        }
        throw new TenantAccessError(
          "This retrieval run already has a different frozen source revision set.",
        );
      }
      if (run.status !== "running") {
        throw new TenantAccessError("Sources can only be frozen while a retrieval run is active.");
      }

      const snapshots = await transaction
        .select({
          corpusRootId: documents.corpusRootId,
          documentId: documents.id,
          documentVersionId: documentVersions.id,
          dropboxFileId: documents.dropboxFileId,
          dropboxRevision: documentVersions.dropboxRevision,
          displayPath: documents.displayPath,
          sourceSha256: normalizedDocuments.sourceSha256,
          normalizedSha256: normalizedDocuments.normalizedSha256,
        })
        .from(documentVersions)
        .innerJoin(
          documents,
          and(
            eq(documents.tenantId, documentVersions.tenantId),
            eq(documents.id, documentVersions.documentId),
          ),
        )
        .innerJoin(
          activeDocumentVersions,
          and(
            eq(activeDocumentVersions.tenantId, documentVersions.tenantId),
            eq(activeDocumentVersions.documentVersionId, documentVersions.id),
          ),
        )
        .innerJoin(
          normalizedDocuments,
          and(
            eq(normalizedDocuments.tenantId, documentVersions.tenantId),
            eq(normalizedDocuments.documentVersionId, documentVersions.id),
          ),
        )
        .where(
          and(
            eq(documentVersions.tenantId, this.tenantId),
            eq(documentVersions.ingestionStatus, "searchable"),
            isNull(documents.tombstonedAt),
            inArray(documentVersions.id, versionIds),
          ),
        )
        .orderBy(desc(normalizedDocuments.createdAt));

      const newestByVersion = new Map<string, (typeof snapshots)[number]>();
      for (const snapshot of snapshots) {
        if (!newestByVersion.has(snapshot.documentVersionId)) {
          newestByVersion.set(snapshot.documentVersionId, snapshot);
        }
      }
      if (newestByVersion.size !== versionIds.length) {
        throw new TenantAccessError(
          "One or more selected revisions are stale, unsearchable, or outside the tenant's authorized roots.",
        );
      }

      const sourceHashCounts = new Map<string, number>();
      for (const snapshot of newestByVersion.values()) {
        sourceHashCounts.set(
          snapshot.sourceSha256,
          (sourceHashCounts.get(snapshot.sourceSha256) ?? 0) + 1,
        );
      }

      await transaction.insert(retrievalRunSources).values(
        versionIds.map((versionId, ordinal) => {
          const snapshot = newestByVersion.get(versionId);
          if (!snapshot) throw new TenantAccessError();
          const equivalentSourceCount = sourceHashCounts.get(snapshot.sourceSha256) ?? 1;
          return {
            tenantId: this.tenantId,
            retrievalRunId,
            ordinal,
            ...snapshot,
            ...(equivalentSourceCount > 1
              ? { contentEquivalenceGroupKey: `sha256:${snapshot.sourceSha256}` }
              : {}),
            independentEvidenceWeight: 1 / equivalentSourceCount,
          };
        }),
      );
    });
  }

  public async listRetrievedPassages(retrievalRunId: string) {
    assertUuid(retrievalRunId, "retrieval run ID");
    return this.db
      .select()
      .from(retrievedPassages)
      .where(
        and(
          eq(retrievedPassages.tenantId, this.tenantId),
          eq(retrievedPassages.retrievalRunId, retrievalRunId),
        ),
      )
      .orderBy(asc(retrievedPassages.fusedRank));
  }

  public async freezeSynthesisSources(
    synthesisRunId: string,
    orderedDocumentVersionIds: readonly string[],
  ): Promise<void> {
    assertUuid(synthesisRunId, "synthesis run ID");
    const versionIds = uniqueUuidList(orderedDocumentVersionIds, "document version ID");
    if (versionIds.length === 0) throw new ResourceNotFoundError("Synthesis source set");

    await this.db.transaction(async (transaction) => {
      const [run] = await transaction
        .select({
          retrievalRunId: synthesisRuns.retrievalRunId,
          status: synthesisRuns.status,
        })
        .from(synthesisRuns)
        .where(and(eq(synthesisRuns.tenantId, this.tenantId), eq(synthesisRuns.id, synthesisRunId)))
        .limit(1)
        .for("update");
      if (!run) throw new ResourceNotFoundError("Synthesis run");

      const existingSources = await transaction
        .select({ documentVersionId: synthesisSources.documentVersionId })
        .from(synthesisSources)
        .where(
          and(
            eq(synthesisSources.tenantId, this.tenantId),
            eq(synthesisSources.synthesisRunId, synthesisRunId),
          ),
        )
        .orderBy(asc(synthesisSources.ordinal));
      if (existingSources.length > 0) {
        const existingIds = existingSources.map((source) => source.documentVersionId);
        if (
          existingIds.length === versionIds.length &&
          existingIds.every((versionId, index) => versionId === versionIds[index])
        ) {
          return;
        }
        throw new TenantAccessError(
          "This synthesis run already has a different frozen source revision set.",
        );
      }
      if (!run.retrievalRunId || (run.status !== "queued" && run.status !== "running")) {
        throw new TenantAccessError(
          "Synthesis sources can only be frozen for an active run with a retrieval manifest.",
        );
      }

      const authorizedSources = await transaction
        .select({
          corpusRootId: retrievalRunSources.corpusRootId,
          documentId: retrievalRunSources.documentId,
          documentVersionId: retrievalRunSources.documentVersionId,
          dropboxFileId: retrievalRunSources.dropboxFileId,
          dropboxRevision: retrievalRunSources.dropboxRevision,
          displayPath: retrievalRunSources.displayPath,
          sourceSha256: retrievalRunSources.sourceSha256,
          normalizedSha256: retrievalRunSources.normalizedSha256,
        })
        .from(retrievalRunSources)
        .where(
          and(
            eq(retrievalRunSources.tenantId, this.tenantId),
            eq(retrievalRunSources.retrievalRunId, run.retrievalRunId),
          ),
        )
        .orderBy(asc(retrievalRunSources.ordinal));
      const byVersion = new Map(
        authorizedSources.map((source) => [source.documentVersionId, source] as const),
      );
      if (
        authorizedSources.length !== versionIds.length ||
        byVersion.size !== versionIds.length ||
        versionIds.some((versionId) => !byVersion.has(versionId))
      ) {
        throw new TenantAccessError(
          "The synthesis source set must exactly match the run's frozen retrieval source set.",
        );
      }

      await transaction.insert(synthesisSources).values(
        versionIds.map((versionId, ordinal) => {
          const source = byVersion.get(versionId);
          if (!source) throw new TenantAccessError();
          return {
            tenantId: this.tenantId,
            synthesisRunId,
            ordinal,
            ...source,
          };
        }),
      );
    });
  }

  public async requestSyncCancellation(syncRunId: string): Promise<boolean> {
    assertUuid(syncRunId, "sync run ID");
    const rows = await this.db
      .update(syncRuns)
      .set({ cancelRequestedAt: new Date() })
      .where(
        and(
          eq(syncRuns.tenantId, this.tenantId),
          eq(syncRuns.id, syncRunId),
          inArray(syncRuns.status, ["queued", "running"]),
        ),
      )
      .returning({ id: syncRuns.id });
    return rows.length === 1;
  }

  public async approveSynthesis(runId: string, approverUserId: string): Promise<boolean> {
    assertUuid(runId, "synthesis run ID");
    await this.requireMembership(approverUserId);
    const now = new Date();
    const rows = await this.db
      .update(synthesisRuns)
      .set({ status: "approved", approvedAt: now, approvedByUserId: approverUserId })
      .where(
        and(
          eq(synthesisRuns.tenantId, this.tenantId),
          eq(synthesisRuns.id, runId),
          eq(synthesisRuns.status, "awaiting_approval"),
        ),
      )
      .returning({ id: synthesisRuns.id });
    return rows.length === 1;
  }

  public async registerApprovedOutput(input: OutputArtifactInput) {
    assertUuid(input.synthesisRunId, "synthesis run ID");
    assertUuid(input.outputRootId, "output root ID");

    return this.db.transaction(async (transaction) => {
      const [approved] = await transaction
        .select({ id: synthesisRuns.id, outputRootId: synthesisRuns.outputRootId })
        .from(synthesisRuns)
        .where(
          buildApprovedSynthesisPredicate(this.tenantId, input.synthesisRunId, input.outputRootId),
        )
        .limit(1);
      if (!approved) {
        throw new TenantAccessError(
          "The synthesis must be explicitly approved for this output root before write-back.",
        );
      }

      const [artifact] = await transaction
        .insert(outputArtifacts)
        .values({ tenantId: this.tenantId, status: "pending", ...input })
        .onConflictDoUpdate({
          target: [outputArtifacts.tenantId, outputArtifacts.writeIdempotencyKey],
          set: { errorCode: null, errorMessage: null },
        })
        .returning();
      if (!artifact) throw new ResourceNotFoundError("Output artifact");
      if (
        artifact.synthesisRunId !== input.synthesisRunId ||
        artifact.outputRootId !== input.outputRootId ||
        artifact.format !== input.format ||
        artifact.outputPath !== input.outputPath ||
        artifact.manifestPath !== input.manifestPath ||
        artifact.outputSha256 !== input.outputSha256 ||
        artifact.manifestSha256 !== input.manifestSha256
      ) {
        throw new TenantAccessError(
          "The output idempotency key is already bound to a different approved artifact.",
        );
      }
      return artifact;
    });
  }

  public async recordAuditEvent(input: AuditEventInput): Promise<string> {
    if (input.actorUserId) await this.requireMembership(input.actorUserId);
    const [event] = await this.db
      .insert(auditEvents)
      .values({
        tenantId: this.tenantId,
        action: requireNonempty(input.action, "audit action"),
        resourceType: requireNonempty(input.resourceType, "resource type"),
        details: input.details ?? {},
        ...(input.actorUserId ? { actorUserId: input.actorUserId } : {}),
        ...(input.resourceId ? { resourceId: input.resourceId } : {}),
        ...(input.requestId ? { requestId: input.requestId } : {}),
      })
      .returning({ id: auditEvents.id });
    if (!event) throw new ResourceNotFoundError("Audit event");
    return event.id;
  }
}

export function createTenantRepository(db: Database, tenantId: string): TenantRepository {
  return new TenantRepository(db, tenantId);
}

function assertUuid(value: string, label: string): void {
  if (!uuidPattern.test(value)) throw new TypeError(`${label} must be a UUID.`);
}

function assertUserId(value: string): void {
  if (value.length < 3 || value.length > 160 || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new TypeError("user ID must be a valid server-derived opaque identifier.");
  }
}

function assertOpaqueIdempotencyKey(value: string): void {
  if (value.length < 16 || value.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value)) {
    throw new TypeError("cloud idempotency key must be a bounded opaque identifier.");
  }
}

function assertFiniteDate(value: Date, label: string): void {
  if (!Number.isFinite(value.getTime())) throw new TypeError(`${label} must be a valid date.`);
}

function uniqueUuidList(values: readonly string[], label: string): string[] {
  const unique = [...new Set(values)];
  for (const value of unique) assertUuid(value, label);
  if (unique.length !== values.length) throw new TypeError(`${label} values must be unique.`);
  return unique;
}

function escapeLikePattern(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

function normalizePathPrefix(value: string): string {
  if (!value.startsWith("/")) throw new TypeError("path prefix must be Dropbox-rooted.");
  const collapsed = value.normalize("NFC").replaceAll(/\/{2,}/gu, "/");
  const withoutTrailingSlash = collapsed.length > 1 ? collapsed.replace(/\/+$/u, "") : collapsed;
  return withoutTrailingSlash.toLocaleLowerCase("en-US");
}

function requireNonempty(value: string, label: string): string {
  const normalized = value.trim();
  if (normalized.length === 0) throw new TypeError(`${label} must not be empty.`);
  return normalized;
}
