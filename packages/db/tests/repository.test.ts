import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { BUILT_IN_SYNTHESIS_TEMPLATES, normalizeWorkspaceSlug } from "../src/bootstrap.js";
import { TenantAccessError } from "../src/errors.js";
import {
  assertTenantId,
  buildApprovedSynthesisPredicate,
  buildCloudDeletionIdentityPredicate,
  buildCloudExtensionSettingsPredicate,
  buildCloudJobMappingPredicate,
  buildCloudOwnerMemberExportIdentityPredicate,
  buildDocumentSearchPredicate,
  buildDueCloudCommandPredicate,
  buildDueCloudDeliveryPredicate,
} from "../src/repository.js";

const tenantId = "11111111-1111-4111-8111-111111111111";
const corpusRootId = "22222222-2222-4222-8222-222222222222";

describe("tenant-scoped repository primitives", () => {
  it("rejects a client-shaped or malformed workspace identifier", () => {
    expect(() => assertTenantId("another-users-workspace")).toThrow(TenantAccessError);
    expect(assertTenantId(tenantId)).toBe(tenantId);
  });

  it("always compiles tenant, corpus-root, active, and search filters", () => {
    const predicate = buildDocumentSearchPredicate(tenantId, corpusRootId, {
      query: "Topologic_100%",
      pathPrefix: "/Corpus//Theory/",
      extension: ".md",
      modifiedAfter: "2026-01-01T00:00:00.000Z",
      dropboxFileId: "id:dbx-123",
    });
    const compiled = new PgDialect().sqlToQuery(sql`select 1 where ${predicate}`);

    expect(compiled.sql).toContain('"documents"."tenant_id" = $1');
    expect(compiled.sql).toContain('"documents"."corpus_root_id" = $2');
    expect(compiled.sql).toContain('"documents"."tombstoned_at" is null');
    expect(compiled.sql).toContain('"document_versions"."ingestion_status" =');
    expect(compiled.params).toContain(tenantId);
    expect(compiled.params).toContain(corpusRootId);
    expect(compiled.params).toContain("%Topologic\\_100\\%%");
    expect(compiled.params).toContain("/corpus/theory/%");
  });

  it("normalizes safe workspace slugs deterministically", () => {
    expect(normalizeWorkspaceSlug("  AG:NG Private Corpus  ")).toBe("ag-ng-private-corpus");
    expect(normalizeWorkspaceSlug("Phénoménology")).toBe("phenomenology");
    expect(() => normalizeWorkspaceSlug("•")).toThrow(/at least two/u);
  });

  it("requires tenant, run, approval state, and output root before write registration", () => {
    const predicate = buildApprovedSynthesisPredicate(
      tenantId,
      "33333333-3333-4333-8333-333333333333",
      "44444444-4444-4444-8444-444444444444",
    );
    const compiled = new PgDialect().sqlToQuery(sql`select 1 where ${predicate}`);
    expect(compiled.sql).toContain('"synthesis_runs"."tenant_id" = $1');
    expect(compiled.sql).toContain('"synthesis_runs"."status" =');
    expect(compiled.sql).toContain('"synthesis_runs"."output_root_id" =');
    expect(compiled.params).toContain("approved");
  });

  it("ships all seven evidence-preserving synthesis recipes", () => {
    expect(BUILT_IN_SYNTHESIS_TEMPLATES).toHaveLength(7);
    expect(new Set(BUILT_IN_SYNTHESIS_TEMPLATES.map((template) => template.recipe))).toEqual(
      new Set([
        "synthetic_architecture",
        "comprehensive_synthesis",
        "glossary",
        "cross_document_comparison",
        "chronology",
        "contradiction_variant_map",
        "custom_synthesis",
      ]),
    );
    expect(
      BUILT_IN_SYNTHESIS_TEMPLATES.find(
        (template) => template.recipe === "contradiction_variant_map",
      )?.templateConfiguration,
    ).toMatchObject({ forceConsensus: false });
  });

  it("always tenant-scopes cloud acceptance, delivery, and command reconciliation", () => {
    const cloudJobId = "55555555-5555-4555-8555-555555555555";
    const cloudJob = new PgDialect().sqlToQuery(
      sql`select 1 where ${buildCloudJobMappingPredicate(
        tenantId,
        cloudJobId,
        "member-job-idempotency-0001",
      )}`,
    );
    expect(cloudJob.sql).toContain('"cloud_job_mappings"."tenant_id" = $1');
    expect(cloudJob.sql).toContain('"cloud_job_mappings"."cloud_job_id" = $2');
    expect(cloudJob.sql).toContain('"cloud_job_mappings"."cloud_idempotency_key" = $3');
    expect(cloudJob.params).toEqual([tenantId, cloudJobId, "member-job-idempotency-0001"]);

    const cutoff = new Date("2026-07-16T18:00:00.000Z");
    const deliveries = new PgDialect().sqlToQuery(
      sql`select 1 where ${buildDueCloudDeliveryPredicate(tenantId, cutoff)}`,
    );
    expect(deliveries.sql).toContain('"cloud_delivery_outbox"."tenant_id" = $1');
    expect(deliveries.sql).toContain('"cloud_delivery_outbox"."next_attempt_at" <=');
    expect(deliveries.params).toContain(tenantId);

    const commands = new PgDialect().sqlToQuery(
      sql`select 1 where ${buildDueCloudCommandPredicate(tenantId, cutoff)}`,
    );
    expect(commands.sql).toContain('"cloud_admin_commands"."tenant_id" = $1');
    expect(commands.sql).toContain('"cloud_admin_commands"."next_attempt_at" <=');
    expect(commands.params).toContain(tenantId);

    const exportCommandId = "77777777-7777-4777-8777-777777777777";
    const ownerExport = new PgDialect().sqlToQuery(
      sql`select 1 where ${buildCloudOwnerMemberExportIdentityPredicate(
        tenantId,
        exportCommandId,
      )}`,
    );
    expect(ownerExport.sql).toContain('"cloud_owner_member_exports"."tenant_id" = $1');
    expect(ownerExport.sql).toContain('"cloud_owner_member_exports"."command_id" = $2');
    expect(ownerExport.params).toEqual([tenantId, exportCommandId]);

    const deletionId = "66666666-6666-4666-8666-666666666666";
    const deletion = new PgDialect().sqlToQuery(
      sql`select 1 where ${buildCloudDeletionIdentityPredicate(tenantId, deletionId)}`,
    );
    expect(deletion.sql).toContain('"cloud_deletion_reconciliations"."tenant_id" = $1');
    expect(deletion.params).toContain(tenantId);

    const settings = new PgDialect().sqlToQuery(
      sql`select 1 where ${buildCloudExtensionSettingsPredicate(tenantId)}`,
    );
    expect(settings.sql).toContain('"cloud_extension_settings"."tenant_id" = $1');
    expect(settings.params).toEqual([tenantId]);
  });

  it("rejects malformed cloud identities before constructing a query", () => {
    expect(() =>
      buildCloudJobMappingPredicate(tenantId, "not-a-cloud-job", "member-job-idempotency-0001"),
    ).toThrow(/cloud job ID/u);
    expect(() =>
      buildCloudJobMappingPredicate(tenantId, "55555555-5555-4555-8555-555555555555", "too-short"),
    ).toThrow(/idempotency/u);
  });
});
