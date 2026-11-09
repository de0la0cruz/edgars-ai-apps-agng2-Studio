import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { getTableColumns, getTableName } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import {
  accounts,
  activeDocumentVersions,
  auditEvents,
  betterAuthSchema,
  chatMessageCitations,
  chatMessages,
  chatThreads,
  cleanupRuns,
  cloudAdminCommands,
  cloudBridgeDevices,
  cloudControlTombstones,
  cloudDeletionReconciliations,
  cloudDeliveryOutbox,
  cloudExtensionSettings,
  cloudImportedUploads,
  cloudIngressDownloadOperations,
  cloudJobMappings,
  cloudLocalJobProgress,
  cloudLocalResults,
  cloudMailboxCommandReceipts,
  cloudMemberMappings,
  cloudOwnerMemberExports,
  cloudPairingCeremonies,
  cloudProcessingProfiles,
  cloudProviderExecutionAuthorizations,
  cloudQuotaDefinitions,
  cloudSourceReleases,
  corpus17BindingSets,
  corpus17SourceBindings,
  corpusRoots,
  documentRegexOverlayIndexes,
  documents,
  documentVersions,
  dropboxConnections,
  dropboxOauthStates,
  normalizedDocuments,
  ontologyComponents,
  ontologyConcepts,
  ontologyContentEquivalenceGroups,
  ontologyCorrectionRecords,
  ontologyHyperedges,
  ontologyRecursionArchitectures,
  ontologyRelationEvidence,
  ontologyRelations,
  ontologySenses,
  ontologySurfaces,
  openaiFileMappings,
  openaiVectorStores,
  outputArtifacts,
  outputRoots,
  privacyConsents,
  passageContextAnnotations,
  regexAliases,
  regexCalibrationOverlays,
  regexCategories,
  regexDatabaseVersions,
  regexTermHits,
  regexTerms,
  retrievalRunSources,
  retrievalRuns,
  retrievedPassages,
  sessions,
  synthesisRuns,
  synthesisCitations,
  synthesisSources,
  synthesisTemplates,
  syncCursors,
  syncRuns,
  tenantOwnedTables,
  users,
  verifications,
  workspaceMembers,
  workspaces,
  workspaceRuntimeProfiles,
} from "../src/schema.js";

const allTables = [
  users,
  workspaces,
  workspaceMembers,
  workspaceRuntimeProfiles,
  sessions,
  accounts,
  verifications,
  privacyConsents,
  dropboxConnections,
  dropboxOauthStates,
  corpusRoots,
  outputRoots,
  syncCursors,
  syncRuns,
  cleanupRuns,
  corpus17BindingSets,
  corpus17SourceBindings,
  documents,
  documentVersions,
  activeDocumentVersions,
  normalizedDocuments,
  ontologyComponents,
  ontologyConcepts,
  ontologySenses,
  ontologySurfaces,
  ontologyRelations,
  ontologyHyperedges,
  ontologyRecursionArchitectures,
  ontologyCorrectionRecords,
  ontologyContentEquivalenceGroups,
  ontologyRelationEvidence,
  regexDatabaseVersions,
  regexCalibrationOverlays,
  regexCategories,
  regexTerms,
  regexAliases,
  regexTermHits,
  documentRegexOverlayIndexes,
  openaiVectorStores,
  openaiFileMappings,
  retrievalRuns,
  retrievalRunSources,
  retrievedPassages,
  passageContextAnnotations,
  chatThreads,
  chatMessages,
  chatMessageCitations,
  synthesisTemplates,
  synthesisRuns,
  synthesisSources,
  synthesisCitations,
  outputArtifacts,
  auditEvents,
  cloudExtensionSettings,
  cloudBridgeDevices,
  cloudPairingCeremonies,
  cloudMemberMappings,
  cloudQuotaDefinitions,
  cloudControlTombstones,
  cloudProcessingProfiles,
  cloudSourceReleases,
  cloudJobMappings,
  cloudIngressDownloadOperations,
  cloudImportedUploads,
  cloudLocalJobProgress,
  cloudProviderExecutionAuthorizations,
  cloudLocalResults,
  cloudDeliveryOutbox,
  cloudDeletionReconciliations,
  cloudAdminCommands,
  cloudOwnerMemberExports,
  cloudMailboxCommandReceipts,
] as const;

describe("database schema", () => {
  it("gives every tenant-owned table a non-null tenant_id", () => {
    for (const table of tenantOwnedTables) {
      const columns = getTableColumns(table);
      const tenantId = columns.tenantId;
      expect(tenantId, `${getTableName(table)} must carry tenant_id`).toBeDefined();
      expect(tenantId?.notNull, `${getTableName(table)}.tenant_id must be required`).toBe(true);
    }
  });

  it("uses composite ownership foreign keys on sensitive revision joins", () => {
    for (const table of [
      activeDocumentVersions,
      normalizedDocuments,
      regexTermHits,
      documentRegexOverlayIndexes,
      openaiFileMappings,
      retrievalRunSources,
      retrievedPassages,
      passageContextAnnotations,
      synthesisSources,
      synthesisCitations,
    ]) {
      const config = getTableConfig(table);
      expect(
        config.foreignKeys.some((foreignKey) => {
          const reference = foreignKey.reference();
          return (
            reference.columns.some((column) => column.name === "tenant_id") &&
            reference.columns.length >= 2
          );
        }),
        `${getTableName(table)} must bind its parent through tenant_id`,
      ).toBe(true);
    }
  });

  it("binds calibration and contextual records to their exact immutable identities", () => {
    const termForeignKeys = getTableConfig(regexTerms).foreignKeys.map((foreignKey) =>
      foreignKey.reference(),
    );
    expect(
      termForeignKeys.some(
        (reference) =>
          reference.columns.map((column) => column.name).join(",") ===
          "regex_database_version_id,calibration_overlay_id",
      ),
    ).toBe(true);

    const overlayIndexForeignKeys = getTableConfig(documentRegexOverlayIndexes).foreignKeys.map(
      (foreignKey) => foreignKey.reference(),
    );
    expect(
      overlayIndexForeignKeys.some(
        (reference) =>
          reference.columns.map((column) => column.name).join(",") ===
          "calibration_overlay_id,overlay_sha256",
      ),
    ).toBe(true);

    const annotationForeignKeys = getTableConfig(passageContextAnnotations).foreignKeys.map(
      (foreignKey) => foreignKey.reference(),
    );
    expect(
      annotationForeignKeys.some(
        (reference) =>
          reference.columns.map((column) => column.name).join(",") ===
          "tenant_id,retrieval_run_id,retrieved_passage_id,document_id,document_version_id,normalized_document_id",
      ),
    ).toBe(true);
  });

  it("exposes the canonical Better Auth Drizzle model mapping", () => {
    expect(betterAuthSchema).toEqual({
      user: users,
      session: sessions,
      account: accounts,
      verification: verifications,
    });
    expect(Object.keys(getTableColumns(users))).toEqual(
      expect.arrayContaining(["id", "name", "email", "emailVerified", "createdAt", "updatedAt"]),
    );
    expect(Object.keys(getTableColumns(sessions))).toEqual(
      expect.arrayContaining(["id", "userId", "token", "expiresAt", "ipAddress", "userAgent"]),
    );
  });

  it("keeps the explicit migration in parity with every schema table", async () => {
    const migrationPaths = [
      "../migrations/0001_agng_corpus_architect.sql",
      "../migrations/0002_multi_root_source_sets.sql",
      "../migrations/0003_cleanup_runs.sql",
      "../migrations/0004_field_modulation_calibration.sql",
      "../migrations/0005_seed_corpus_terminology.sql",
      "../migrations/0006_corpus17_critical_correction.sql",
      "../migrations/0007_phase7_agentic_artifact_studio.sql",
      "../migrations/0008_corpus18_source_boundary_extension.sql",
      "../migrations/0009_phase6b_hybrid_control_plane.sql",
      "../migrations/0010_local_cloud_bridge_runtime.sql",
      "../migrations/0011_strict_cloud_control_mirrors.sql",
      "../migrations/0012_provider_uncertainty_reconciliation.sql",
      "../migrations/0013_reconcile_corpus17_migration_provenance.sql",
      "../migrations/0014_initial_pairing_state_machine.sql",
      "../migrations/0015_pairing_local_cleanup_marker.sql",
    ].map((path) => fileURLToPath(new URL(path, import.meta.url)));
    const migration = (
      await Promise.all(migrationPaths.map((path) => readFile(path, "utf8")))
    ).join("\n");
    const migratedTables = new Set(
      [...migration.matchAll(/CREATE TABLE "([a-z0-9_]+)"/gu)]
        .map((match) => match[1])
        .filter((value): value is string => value !== undefined),
    );
    expect(migratedTables).toEqual(new Set(allTables.map((table) => getTableName(table))));
    expect(migration).toContain('CREATE EXTENSION IF NOT EXISTS "pg_trgm"');
    expect(migration).toContain('CREATE UNIQUE INDEX "documents_active_path_uq"');
    expect(migration).toContain('CONSTRAINT "retrieved_passages_authorized_source_fk"');
    expect(migration).toContain('CONSTRAINT "synthesis_runs_approval_ck"');
    expect(migration).toContain('CONSTRAINT "output_artifacts_write_key_uq"');
    expect(migration).toContain("DEFAULT 'corpus17-context.v2'");
    expect(migration).toContain('CREATE TABLE "workspace_runtime_profiles"');
    expect(migration).toContain('CREATE TABLE "corpus17_binding_sets"');
    expect(migration).toContain('CREATE TABLE "corpus17_source_bindings"');
    expect(migration).toContain("\"boundary_profile\" text DEFAULT 'folder' NOT NULL");
    expect(migration).toContain("'audited_corpus18_v1'");
    expect(migration).toContain("DEFAULT 'agng-corpus18-binding-v1'");
    expect(migration).toContain("'agng-corpus18-reading-protocol-v2'");
    expect(migration).toContain('CREATE TABLE "cloud_extension_settings"');
    expect(migration).toContain('CREATE TABLE "cloud_member_mappings"');
    expect(migration).toContain('CREATE TABLE "cloud_delivery_outbox"');
    expect(migration).toContain('CREATE TABLE "cloud_bridge_devices"');
    expect(migration).toContain('CREATE TABLE "cloud_pairing_ceremonies"');
    expect(migration).toContain('ADD COLUMN "proof_sha256" text');
    expect(migration).toContain('CREATE TABLE "cloud_local_job_progress"');
    expect(migration).toContain('CREATE TABLE "cloud_local_results"');
    expect(migration).toContain('CREATE TABLE "cloud_mailbox_command_receipts"');
    expect(migration).toContain('CREATE TABLE "cloud_owner_member_exports"');
    expect(migration).toContain('ADD COLUMN "uncertainty_operation_id" uuid');
    expect(migration).toContain('"uncertainty_receipt_sha256" IS NOT NULL');
    expect(migration).toContain("\"status\" = 'uncertain'");
    expect(migration).toContain("DEFAULT false NOT NULL");
    expect(migration).toContain("DEFAULT true NOT NULL");
    expect(migration).not.toContain("DEFAULT 'field-context-v1'");
  });

  it("admits only the explicit provider-uncertainty owner command after the forward migration", async () => {
    const [schema, migration] = await Promise.all([
      readFile(fileURLToPath(new URL("../src/schema.ts", import.meta.url)), "utf8"),
      readFile(
        fileURLToPath(
          new URL("../migrations/0012_provider_uncertainty_reconciliation.sql", import.meta.url),
        ),
        "utf8",
      ),
    ]);
    expect(schema).toContain("'resolve_provider_uncertainty'");
    expect(migration).toMatch(
      /ALTER TABLE "cloud_admin_commands"\s+DROP CONSTRAINT "cloud_admin_commands_kind_ck";/u,
    );
    expect(migration).toMatch(
      /ADD CONSTRAINT "cloud_admin_commands_kind_ck"[\s\S]*?'resolve_provider_uncertainty'/u,
    );
    expect(migration.match(/'resolve_provider_uncertainty'/gu)).toHaveLength(1);
  });

  it("keeps private bridge material out of the local database model", () => {
    expect(Object.keys(getTableColumns(cloudBridgeDevices))).toEqual(
      expect.arrayContaining([
        "deviceId",
        "keyVersion",
        "publicKeyFingerprint",
        "protocolVersion",
        "buildIdentity",
        "rowVersion",
      ]),
    );
    expect(Object.keys(getTableColumns(cloudBridgeDevices))).not.toEqual(
      expect.arrayContaining(["privateKey", "secretKey", "keyMaterial"]),
    );
    expect(Object.keys(getTableColumns(cloudPairingCeremonies))).toEqual(
      expect.arrayContaining([
        "enrollmentCodeSha256",
        "proofSha256",
        "localCleanupCompletedAt",
        "terminalResolutionReceipt",
        "terminalResolutionReceiptSha256",
      ]),
    );
    expect(Object.keys(getTableColumns(cloudPairingCeremonies))).not.toEqual(
      expect.arrayContaining(["enrollmentCode", "oneTimeCode", "proof", "signature"]),
    );
    expect(
      getTableConfig(cloudPairingCeremonies).checks.map((constraint) => constraint.name),
    ).toEqual(
      expect.arrayContaining([
        "cloud_pairing_ceremonies_kind_ck",
        "cloud_pairing_ceremonies_authorization_ck",
        "cloud_pairing_ceremonies_challenge_ck",
        "cloud_pairing_ceremonies_confirmed_row_ck",
        "cloud_pairing_ceremonies_consumption_ck",
        "cloud_pairing_ceremonies_cleanup_ck",
      ]),
    );
  });

  it("makes local acceptance, progress, immutable result, and retry state durable", () => {
    expect(Object.keys(getTableColumns(cloudJobMappings))).toEqual(
      expect.arrayContaining([
        "cloudJobId",
        "cloudIdempotencyKey",
        "claimEnvelopeSha256",
        "localMappingKeySha256",
        "acceptanceEvidenceSha256",
        "leaseTokenSha256",
        "leaseRowVersion",
        "queueJobId",
        "lastEventSequence",
      ]),
    );
    expect(Object.keys(getTableColumns(cloudLocalResults))).toEqual(
      expect.arrayContaining([
        "resultSha256",
        "provenanceSha256",
        "acceptanceEvidenceSha256",
        "deliveryEvidenceSha256",
        "projectionSha256",
        "safeProjection",
      ]),
    );
    expect(Object.keys(getTableColumns(cloudDeliveryOutbox))).toEqual(
      expect.arrayContaining(["cloudLocalResultId", "attemptCount", "nextAttemptAt", "rowVersion"]),
    );
    expect(Object.keys(getTableColumns(cloudAdminCommands))).toEqual(
      expect.arrayContaining([
        "expectedVersion",
        "commandPayload",
        "idempotencyKey",
        "attemptCount",
        "nextAttemptAt",
        "rowVersion",
      ]),
    );
    expect(Object.keys(getTableColumns(cloudOwnerMemberExports))).toEqual(
      expect.arrayContaining([
        "id",
        "commandId",
        "tenantId",
        "exportId",
        "internalMemberId",
        "documentSha256",
        "documentBytes",
        "recordCount",
        "exportRowVersion",
        "localRelativePath",
        "finalizedAt",
        "retentionExpiresAt",
        "retrievedAt",
      ]),
    );
    const ownerExportForeignKeys = getTableConfig(cloudOwnerMemberExports).foreignKeys.map(
      (foreignKey) => foreignKey.reference(),
    );
    expect(
      ownerExportForeignKeys.some(
        (reference) =>
          reference.columns.map((column) => column.name).join(",") === "tenant_id,command_id",
      ),
    ).toBe(true);
    expect(Object.keys(getTableColumns(cloudMailboxCommandReceipts))).toEqual(
      expect.arrayContaining(["commandId", "commandSha256", "outcome", "acknowledgementSha256"]),
    );
  });

  it("keeps historical contextual rows immutable while accepting legacy and current labels", async () => {
    const path = fileURLToPath(
      new URL("../migrations/0006_corpus17_critical_correction.sql", import.meta.url),
    );
    const migration = await readFile(path, "utf8");
    expect(migration).not.toMatch(/\bUPDATE\b/iu);
    expect(migration).toContain("'conditional/subjunctive'");
    expect(migration).toContain("'conditional_or_subjunctive'");
    expect(migration).toContain("'quoted/attributed'");
    expect(migration).toContain("'quoted_or_attributed'");
  });
});
