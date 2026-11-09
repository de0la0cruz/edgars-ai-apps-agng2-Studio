import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CLOUD_MIGRATION_DIRECTORY,
  loadCloudMigrationManifest,
  verifyCloudMigrationManifest,
} from "../src/migrations.js";

const readMigration = async (filename: string): Promise<string> =>
  readFile(resolve(CLOUD_MIGRATION_DIRECTORY, filename), "utf8");

describe("cloud migration track", () => {
  it("is ordered, complete, and checksum-pinned", async () => {
    await expect(verifyCloudMigrationManifest()).resolves.toEqual([]);
    const manifest = await loadCloudMigrationManifest();
    const files = (await readdir(CLOUD_MIGRATION_DIRECTORY))
      .filter((filename) => filename.endsWith(".sql"))
      .sort();

    expect(manifest.track).toBe("agng-cloud-control");
    expect(manifest.entries.map((entry) => entry.filename)).toEqual(files);
    expect(manifest.entries.map((entry) => entry.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("keeps every application table outside public and away from Supabase Auth", async () => {
    const manifest = await loadCloudMigrationManifest();
    const sql = (
      await Promise.all(manifest.entries.map((entry) => readMigration(entry.filename)))
    ).join("\n");

    expect(sql).not.toMatch(/create\s+table\s+public[.]/i);
    expect(sql).not.toMatch(/auth[.](?:users|uid|jwt)/i);
    expect(sql).not.toMatch(/grant\s+[^;]+\s+to\s+(?:anon|authenticated|service_role)/i);
    expect(sql).not.toContain("storage.objects");
    expect(sql).not.toContain("storage.buckets");
    expect(sql).not.toContain("DATABASE_URL");
  });

  it("removes default PUBLIC type authority additively and keeps future types owner-private", async () => {
    const manifest = await loadCloudMigrationManifest();
    expect(manifest.entries.map((entry) => entry.sha256)).toEqual([
      "6a8aab37a272a2995961b8338324643f1c43a8547492684f75f82ca404fc29b1",
      "d53c0d36a2cef009ef09e84cf66140e45e0402ed0f468201636644ad9b74e2ec",
      "9630e5b1c25ab61d3399fc3f9304f437cc07f4776d04c1bbf8582a4ba1d2b34f",
      "7466074eeb7db7867b6f14ca2ed11ce9192aa80101c4d75a2b1a2797db0a962d",
      "305fcf12b5baa088bd54c6bc9360e70fe5b49b3d1fa76f9f540db59e8c661ead",
      "e0edb69b5030ab4a59281f5c040460d756d0b24eb1519e0f4c599f72c2e7845d",
      "99bf7ba014b96a116172fddca1f903198220b625f69a22bdda614041ac606a39",
      "a47cee6f1f0e0ade911bc10b86f48452f7f95ecb6b73990219f031147fabbcd8",
    ]);

    const sql = await readMigration("0005_revoke_public_type_usage.sql");
    expect(sql).toContain("from pg_catalog.pg_type as type");
    expect(sql).toContain("join pg_catalog.pg_namespace as namespace");
    expect(sql).toContain("namespace.nspname in ('cloud_control', 'cloud_private')");
    expect(sql).toContain("and type.typelem = 0");
    expect(sql).toContain("'revoke usage on type %I.%I from public'");
    expect(sql).toContain("array['anon', 'authenticated', 'service_role']");
    expect(sql).toContain("'revoke usage on type %I.%I from %I'");
    expect(sql).toMatch(
      /alter default privileges for role cloud_schema_owner\s+revoke usage on types from public;/i,
    );
    expect(sql).toMatch(
      /alter default privileges for role cloud_schema_owner in schema cloud_control\s+revoke usage on types from public;/i,
    );
    expect(sql).toMatch(
      /alter default privileges for role cloud_schema_owner in schema cloud_private\s+revoke usage on types from public;/i,
    );
    expect(sql).not.toMatch(/^\s*(?:drop|grant)\b/im);
  });

  it("repairs PUBLIC authority on only the five late recovery row types", async () => {
    const sql = await readMigration("0008_revoke_recovery_composite_type_usage.sql");
    const recoveredTypes = [
      "cloud_private.initial_pairing_cancellation_tombstones",
      "cloud_private.device_key_ceremony_terminal_events",
      "cloud_private.device_key_ceremony_terminal_recovery_receipts",
      "cloud_private.device_key_ceremony_pre_proof_terminal_events",
      "cloud_private.device_key_ceremony_pre_proof_resolution_receipts",
    ];

    for (const type of recoveredTypes) {
      expect(sql).toContain(`revoke usage on type ${type} from public;`);
    }
    expect(sql.match(/revoke usage on type/gu)).toHaveLength(recoveredTypes.length);
    expect(sql).toContain("Array-type authority is derived from the");
    expect(sql).not.toMatch(/^\s*(?:create|alter|drop|grant)\b/im);
    expect(sql).not.toMatch(/\b(?:anon|authenticated|service_role)\b/iu);
  });

  it("defines all required control and private records", async () => {
    const sql = `${await readMigration("0001_cloud_control_foundation.sql")}\n${await readMigration(
      "0002_cloud_mailbox_records.sql",
    )}\n${await readMigration("0004_pairing_replay_quota_projections.sql")}\n${await readMigration(
      "0006_initial_pairing_resolution.sql",
    )}\n${await readMigration("0007_device_key_ceremony_recovery.sql")}`;
    const requiredTables = [
      "cloud_control.members",
      "cloud_control.member_profiles",
      "cloud_control.member_settings",
      "cloud_control.public_processing_profiles",
      "cloud_control.published_source_releases",
      "cloud_control.uploads",
      "cloud_control.upload_manifests",
      "cloud_control.jobs",
      "cloud_control.job_sources",
      "cloud_control.job_events",
      "cloud_control.artifacts",
      "cloud_control.memory_index",
      "cloud_control.station_status",
      "cloud_control.deletion_requests",
      "cloud_private.identity_mappings",
      "cloud_private.job_payloads",
      "cloud_private.job_leases",
      "cloud_private.job_attempts",
      "cloud_private.quota_reservations",
      "cloud_private.idempotency_records",
      "cloud_private.bridge_devices",
      "cloud_private.enrollment_codes",
      "cloud_private.device_nonces",
      "cloud_private.device_rotation_history",
      "cloud_private.local_mapping_events",
      "cloud_private.moderation_cases",
      "cloud_private.owner_admin_commands",
      "cloud_private.revocation_records",
      "cloud_private.audit_events",
      "cloud_private.cleanup_queue",
      "cloud_private.retention_tombstones",
      "cloud_private.incident_records",
      "cloud_private.device_key_versions",
      "cloud_private.pairing_sessions",
      "cloud_private.pairing_challenges",
      "cloud_private.pairing_attempts",
      "cloud_private.member_quota_counters",
      "cloud_private.global_quota_counters",
      "cloud_private.quota_ledger",
      "cloud_private.provider_call_guards",
      "cloud_private.delivery_records",
      "cloud_private.local_control_commands",
      "cloud_private.owner_command_evidence_v2",
      "cloud_private.device_operation_receipts",
      "cloud_private.member_operation_receipts",
      "cloud_private.owner_member_operation_receipts_v2",
      "cloud_private.owner_export_preparations",
      "cloud_private.owner_export_claim_receipts",
      "cloud_private.device_key_ceremony_owner_authorities",
      "cloud_private.device_key_ceremony_authorizations",
      "cloud_private.device_key_ceremony_sessions",
      "cloud_private.device_key_ceremony_challenges",
      "cloud_private.initial_pairing_cancellation_tombstones",
      "cloud_private.device_key_ceremony_terminal_events",
      "cloud_private.device_key_ceremony_terminal_recovery_receipts",
      "cloud_private.device_key_ceremony_pre_proof_terminal_events",
      "cloud_private.device_key_ceremony_pre_proof_resolution_receipts",
    ];

    for (const table of requiredTables) {
      expect(sql, `missing ${table}`).toMatch(
        new RegExp(`create\\s+table\\s+${table.replace(".", "[.]")}\\s*[(]`, "i"),
      );
    }
  });

  it("makes device-key recovery exact, typed, durable, and server-terminalized", async () => {
    const sql = await readMigration("0007_device_key_ceremony_recovery.sql");
    expect(sql).toContain("resolve_device_key_ceremony_recovery_v1");
    expect(sql).toContain("device_key_ceremony_terminal_events");
    expect(sql).toContain("device_key_ceremony_terminal_recovery_receipts");
    expect(sql).toContain("resolve_device_key_ceremony_pre_proof_v1");
    expect(sql).toContain("device_key_ceremony_pre_proof_terminal_events");
    expect(sql).toContain("device_key_ceremony_pre_proof_resolution_receipts");
    expect(sql).toContain("operator_subject_sha256");
    expect(sql).toContain("protocol_version");
    expect(sql).toContain("device.protocol_major, device.protocol_minor");
    expect(sql).toContain(
      "references cloud_private.pairing_operator_bindings(id) on delete restrict",
    );
    expect(sql).toContain("canonical_json_text_v2(v_query)");
    expect(sql).toContain("p_query_sha256");
    expect(sql).toContain("pg_advisory_xact_lock");
    expect(sql).toContain("for update of session, binding");
    expect(sql).toContain("device-key pre-proof cancellation denied after consumption");
    expect(sql).toContain("challenge.proof_request_sha256 is not null");
    expect(sql).toContain("cleanup_expired_pairing_material_v2(500)");
    expect(sql).toContain("'confirmed'::text");
    expect(sql).toContain("'pending'::text");
    expect(sql).toContain("'terminal_unconsumed'::text");
    expect(sql).toContain("Challenge expiry alone is non-terminal");
    expect(sql).toMatch(
      /grant execute on function cloud_private[.]resolve_device_key_ceremony_recovery_v1[\s\S]*to cloud_portal_runtime;/i,
    );
    expect(sql).not.toMatch(
      /grant\s+(?:select|insert|update|delete|all)[^;]*device_key_ceremony_terminal/i,
    );
  });

  it("adds fail-closed pairing, replay, quota, and typed-delivery seams", async () => {
    const sql = await readMigration("0004_pairing_replay_quota_projections.sql");
    expect(sql).toContain("device_key_versions_one_active_idx");
    expect(sql).toContain("pairing_challenges_one_open_idx");
    expect(sql).toContain("lock_pairing_proof_material");
    expect(sql).toContain("consume_verified_pairing_proof");
    expect(sql).toContain("device_nonces_hash_once_idx");
    expect(sql).toContain("consume_verified_device_request");
    expect(sql).toContain("for update of device, key");
    expect(sql).toContain("transactional upload quota exceeded");
    expect(sql).toContain("transactional job quota exceeded");
    expect(sql).toContain("provider pre-call guard denied");
    expect(sql).toContain("expire_quota_reservations_v2");
    expect(sql).toContain("when v_percent >= 50 then 'informational'");
    expect(sql).toContain("when v_percent >= 75 then 'warning'");
    expect(sql).toContain("when v_percent >= 90 then 'intake_paused'");
    expect(sql).toContain("complete_job_delivery_v2");
    expect(sql).toContain("claim_next_job_v2");
    expect(sql).toContain("reserve_upload_v2");
    expect(sql).toContain("cleanup_global_retention_v2");
    expect(sql).toContain("record_owner_command_evidence_v2");
    expect(sql).toContain("begin_device_operation_receipt_v2");
    expect(sql).toContain("complete_job_delivery_v3");
    expect(sql).toContain("acknowledge_local_deletion_v3");
    expect(sql).toContain("complete_upload_validation_v2");
    expect(sql).toContain("provider_write_capability_not_after");
    expect(sql).toContain("provider_write_barrier_deleted_at");
    expect(sql).toContain("begin_provider_execution_v2");
    expect(sql).toContain("release_unused_provider_authorization_v2");
    expect(sql).toContain("abort_provider_execution_before_call_v2");
    expect(sql).toContain("provider_start_reconciled_at");
    expect(sql).toContain("settlement_body_sha256");
    expect(sql).toContain("settlement_job_status = v_job.status");
    expect(sql).toContain("v_authorization.settlement_job_status");
    expect(sql).toContain("safe_projection_version = 'agng-result-v1'");
    expect(sql).toContain("revoke select on cloud_control.artifacts, cloud_control.job_events");
    expect(sql).toContain("claim_owner_member_export_v2");
    expect(sql).toContain("finalize_owner_member_export_claim_v2");
    expect(sql).toContain("fail_owner_member_export_claim_v2");
    expect(sql).toContain("read_owner_member_export_document_v2");
    expect(sql).toContain("owner_export_claim_receipts");
    expect(sql).not.toContain("authorize_owner_export_download_v2");
    expect(sql).toContain("assert_device_key_ceremony_operator_v2");
    expect(sql).toContain("stage_identity_device_repair_authority_v2");
    expect(sql).toContain("identity_station_pairer_recovery");
    expect(sql).toContain("proof_request_sha256");
    expect(sql).toContain("lookup_device_key_ceremony_confirmation_v2");
    expect(sql).toContain("admin_set_member_status_v2");
    expect(sql).toContain("admin_assign_quota_v2");
    expect(sql).toContain("record_station_heartbeat_v2");
    expect(sql).toContain("issue_pairing_challenge_v2");
    expect(sql).toContain("owner_member_operation_receipts_v2");
    expect(sql).toContain("retention_tombstones_account_subject_idx");
    expect(sql).toContain("global quota counters are inconsistent with member reservations");
    expect(sql).toContain("egress provider write barrier has not elapsed");
    expect(sql).toContain("owner_canonical_response");
    expect(sql).toContain("idempotency_owner_response_binding");
    expect(sql).toContain("owner_expected_row_version is distinct from p_expected_row_version");
    expect(sql).toContain("owner_reason_code is distinct from p_reason_code");
    expect(sql).toContain("device_repair_authority_expired_rolled_back");
    expect(sql).toContain("expired repair authority rollback state conflict");
    expect(sql).toContain("canonical_response = jsonb_build_object(");
    expect(sql).toContain("v_expected_final_row_version");
    expect(sql).toContain("device-key ceremony final replay state changed");
  });

  it("serializes initial-pair creation, proof consumption, and authoritative cancellation", async () => {
    const sql = await readMigration("0006_initial_pairing_resolution.sql");
    expect(sql).toContain("initial_pairing_cancellation_tombstones");
    expect(sql).toContain("resolve_initial_pairing_v1");
    expect(sql.match(/pg_advisory_xact_lock/gu)).toHaveLength(3);
    expect(sql).toContain("p_request_id <> p_enrollment_id");
    expect(sql).toContain("v_session.state = 'consumed'");
    expect(sql).toContain("if not p_cancel then");
    expect(sql).toContain("set state = 'cancelled'");
    expect(sql).toContain("pairing enrollment is terminally cancelled");
    expect(sql).toContain("v_session.state <> 'challenged'");
    expect(sql).toContain("for all to cloud_schema_owner using (true) with check (true)");
    expect(sql).toContain("to cloud_portal_runtime");
    expect(sql).not.toMatch(/grant\s+(?:select|insert|update|delete)\s+on\s+table/iu);
  });

  it("reserves the full provider upload bearer ceiling and settles only ledger amounts", async () => {
    const sql = await readMigration("0004_pairing_replay_quota_projections.sql");
    expect(sql).toContain("v_provider_capability_bytes constant bigint := 10485760");
    expect(sql).toContain(
      "pending_ingress_bytes = pending_ingress_bytes + v_provider_capability_bytes",
    );
    expect(sql).toContain(
      "storage_bytes_reserved = storage_bytes_reserved + v_provider_capability_bytes",
    );
    expect(sql).toContain("returning ledger.dimension, ledger.reserved_amount");
    expect(sql).toContain("pending_ingress_bytes - v_pending_reserved");
    expect(sql).toContain("storage_bytes_reserved - v_storage_reserved");
    expect(sql).toContain("storage_bytes_stored = storage_bytes_stored + v_actual");
    expect(sql).not.toContain(
      "pending_ingress_bytes = greatest(pending_ingress_bytes - old.declared_bytes, 0)",
    );
    expect(sql).not.toContain(
      "storage_bytes_reserved = greatest(storage_bytes_reserved - old.declared_bytes, 0)",
    );
  });

  it("terminalizes and reconciles post-start provider uncertainty without guessed usage", async () => {
    const sql = await readMigration("0004_pairing_replay_quota_projections.sql");
    expect(sql).toContain("report_provider_execution_uncertain_v2");
    expect(sql).toContain("resolve_provider_uncertainty_accounting_v2");
    expect(sql).toContain("admin_resolve_provider_uncertainty_v2");
    expect(sql).toContain("uncertainty_idempotency_key <> p_idempotency_key");
    expect(sql).toContain("uncertainty_body_sha256 <> p_operation_body_sha256");
    expect(sql).toContain("state = 'uncertain', finalized_at = v_recorded_at");
    expect(sql).toContain(
      "status = 'failed_terminal', safe_error_code = 'provider_execution_uncertain'",
    );
    expect(sql).toContain("provider_spend_paused = true");
    expect(sql).toContain("provider uncertainty must be reconciled before spend resumes");
    expect(sql).toContain("p_resolution_basis = 'exact_provider_dashboard'");
    expect(sql).toContain("conservative provider resolution cannot claim observed usage");
    expect(sql).toContain("v_input := v_authorization.maximum_input_tokens");
    expect(sql).toContain("'conservative_deletion_maximum'");
    expect(sql).toContain(
      "started provider execution must report uncertainty before local deletion",
    );
    expect(sql).toContain("v_authorization.job_id <> p_job_id");
    expect(sql).toContain("guard.member_id = p_member_id and guard.state = 'uncertain'");
    expect(sql).not.toMatch(
      /grant execute on function cloud_private[.]resolve_provider_uncertainty_accounting_v2/i,
    );
  });

  it("registers new identities with zero implicit quota and keeps admission quota-gated", async () => {
    const sql = await readMigration("0003_cloud_security_and_routines.sql");
    const registration = sql.slice(
      sql.indexOf("create function cloud_private.register_identity_subject"),
      sql.indexOf("create function cloud_private.accept_member_policies"),
    );
    expect(registration).toMatch(
      /insert into cloud_control[.]members\s*[(]id, quota_profile_id[)]\s*values\s*[(]v_member_id, null[)]/i,
    );
    expect(registration).not.toContain("00000000-0000-4000-8000-000000000001");
    expect(sql.match(/v_member[.]quota_profile_id is null/g)?.length ?? 0).toBeGreaterThanOrEqual(
      2,
    );
    expect(sql).toContain("member is not admitted for uploads");
    expect(sql).toContain("member is not admitted for processing");
  });

  it("caps published quotas at the hard provider ingress and egress boundaries", async () => {
    const foundation = await readMigration("0001_cloud_control_foundation.sql");
    const completion = await readMigration("0004_pairing_replay_quota_projections.sql");
    expect(foundation).toContain("check (max_file_bytes between 1 and 10485760)");
    expect(foundation).toContain("check (max_result_bytes between 1024 and 2097152)");
    expect(completion).toContain("p_max_file_bytes not between 1 and 10485760");
    expect(completion).toContain("p_max_result_bytes not between 1024 and 2097152");
    expect(completion).not.toContain("p_max_file_bytes not between 1 and 52428800");
    expect(completion).not.toContain("p_max_result_bytes not between 1024 and 10485760");
  });

  it("creates fail-closed group roles without privileged ALTER remediation", async () => {
    const foundation = await readMigration("0001_cloud_control_foundation.sql");
    const completion = await readMigration("0004_pairing_replay_quota_projections.sql");
    const sql = `${foundation}\n${completion}`;
    const groupRoles = [
      "cloud_schema_owner",
      "cloud_migration",
      "cloud_portal_runtime",
      "cloud_bridge_gateway_runtime",
      "cloud_retention_runtime",
      "cloud_deletion_maintenance_runtime",
      "cloud_owner_export_runtime",
    ];
    for (const role of groupRoles) {
      expect(sql).toMatch(
        new RegExp(
          `create\\s+role\\s+${role}\\s+[\\s\\S]*?nologin\\s+nosuperuser\\s+nocreatedb\\s+nocreaterole\\s+noreplication\\s+nobypassrls`,
          "i",
        ),
      );
      expect(sql).not.toMatch(
        new RegExp(
          `alter\\s+role\\s+${role}\\s+[^;]*(?:nosuperuser|nocreatedb|nocreaterole|noreplication|nobypassrls)`,
          "i",
        ),
      );
    }
    expect(foundation).toContain("set local createrole_self_grant = 'set'");
    expect(completion).toContain("set local createrole_self_grant = 'set'");
    expect(foundation).toContain("set local createrole_self_grant = ''");
    expect(completion).toContain("set local createrole_self_grant = ''");
    expect(sql).not.toContain("do $roles$");
    expect(sql).toContain("do $role_attribute_contract$");
    for (const attribute of [
      "not rolcanlogin",
      "not rolsuper",
      "not rolcreatedb",
      "not rolcreaterole",
      "not rolreplication",
      "not rolbypassrls",
    ]) {
      expect(sql).toContain(attribute);
    }
    expect(completion).toContain(
      "rolconfig is not distinct from array['search_path=pg_catalog']::text[]",
    );
    expect(sql).toContain("and grantor.oid = 10");
    expect(sql).toContain("and membership.grantor = recipient.oid");
    expect(sql).toContain("and membership.admin_option");
    expect(sql).toContain("and not membership.set_option");
    expect(sql).toContain("and membership.set_option");
    expect(foundation).toContain("grant cloud_schema_owner to cloud_migration");
    expect(foundation).not.toMatch(
      /grant\s+cloud_schema_owner\s+to\s+(?:cloud_portal_runtime|cloud_bridge_gateway_runtime)/i,
    );
    expect(completion).not.toMatch(/grant\s+cloud_schema_owner\s+to\s+cloud_retention_runtime/i);
    expect(completion).not.toMatch(/grant\s+cloud_schema_owner\s+to\s+cloud_owner_export_runtime/i);
  });

  it("forces RLS and reads a transaction-local, fail-closed member context", async () => {
    const sql = await readMigration("0003_cloud_security_and_routines.sql");
    expect(sql).toContain("alter table %I.%I enable row level security");
    expect(sql).toContain("alter table %I.%I force row level security");
    expect(sql).toContain("pg_catalog.current_setting('app.current_member_id', true)");
    expect(sql).toContain(
      "pg_catalog.set_config('app.current_member_id', p_member_id::text, true)",
    );
    expect(sql).toContain("using (member_id = (select cloud_private.current_member_id()))");
    expect(sql).toContain("with check (member_id = (select cloud_private.current_member_id()))");

    const updatePolicies = [
      ...sql.matchAll(/create policy\s+\S+\s+on\s+\S+\s+for update[\s\S]*?;/gi),
    ];
    expect(updatePolicies.length).toBeGreaterThan(0);
    for (const [policy] of updatePolicies) {
      expect(policy).toMatch(/using\s*[(]/i);
      expect(policy).toMatch(/with check\s*[(]/i);
    }
  });

  it("locks privileged routines into the private schema with a fixed search path", async () => {
    const sql = await readMigration("0003_cloud_security_and_routines.sql");
    const blocks = [...sql.matchAll(/create function\s+([^\s(]+)[\s\S]*?\$function\$;/gi)];
    const definers = blocks.filter((match) => match[0].toLowerCase().includes("security definer"));
    expect(definers.length).toBeGreaterThan(10);
    for (const match of definers) {
      const block = match[0];
      const name = match[1];
      expect(name).toMatch(/^cloud_private[.]/);
      expect(block).toMatch(/set search_path\s*=\s*''/i);
    }
    expect(sql).toContain("revoke execute on all functions in schema cloud_private from public");
    expect(sql).not.toMatch(
      /grant\s+execute\s+on\s+all\s+functions[\s\S]+to\s+(?:cloud_portal_runtime|cloud_bridge_gateway_runtime)/i,
    );
  });

  it("implements non-blocking claims, bounded leases, and reconciled reclaim", async () => {
    const sql = `${await readMigration("0002_cloud_mailbox_records.sql")}\n${await readMigration(
      "0003_cloud_security_and_routines.sql",
    )}`;
    expect(sql).toMatch(/for update of job skip locked/i);
    expect(sql).toContain("job_leases_one_active_per_job_idx");
    expect(sql).toContain("lease_reclaim_authorized");
    expect(sql).toContain("expired_reconciled");
    expect(sql).toContain("attempt_count < job.max_attempts");
    expect(sql).toContain("lease.lease_token_sha256 = p_lease_token_sha256");
    expect(sql).toContain("job.row_version <> p_expected_row_version");
  });

  it("rejects unsafe Storage object-key paths at relation and routine boundaries", async () => {
    const records = await readMigration("0002_cloud_mailbox_records.sql");
    const routines = await readMigration("0003_cloud_security_and_routines.sql");
    const shapePattern = "^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$";
    const dotSegmentPattern = "(^|/)[.]{1,2}(/|$)";
    const occurrences = (source: string, needle: string): number => source.split(needle).length - 1;

    expect(occurrences(records, `storage_object_key ~ '${shapePattern}'`)).toBe(2);
    expect(occurrences(records, `storage_object_key !~ '${dotSegmentPattern}'`)).toBe(2);
    expect(occurrences(routines, `p_storage_object_key !~ '${shapePattern}'`)).toBe(2);
    expect(occurrences(routines, `p_storage_object_key ~ '${dotSegmentPattern}'`)).toBe(2);
    expect(`${records}\n${routines}`).not.toContain("\\\\.\\\\.");

    const hasSafeShape = new RegExp(shapePattern);
    const hasDotSegment = new RegExp(dotSegmentPattern);
    const isAcceptedBySqlGuard = (key: string): boolean =>
      hasSafeShape.test(key) && !hasDotSegment.test(key);

    expect(isAcceptedBySqlGuard("opaque-member/artifact/result.v1")).toBe(true);
    for (const key of [
      "/opaque-member/artifact/result",
      "opaque-member//artifact/result",
      "opaque-member/./artifact/result",
      "opaque-member/../artifact/result",
      "opaque-member/artifact/result/",
      "opaque-member\\artifact\\result",
      "opaque-member/artifact/result?token=x",
    ]) {
      expect(isAcceptedBySqlGuard(key), key).toBe(false);
    }
  });

  it("enforces idempotency, quota, append-only audit, revocation, and deletion", async () => {
    const records = await readMigration("0002_cloud_mailbox_records.sql");
    const routines = await readMigration("0003_cloud_security_and_routines.sql");
    expect(records).toContain("unique (member_id, operation, idempotency_key)");
    expect(records).toContain("unique (device_id, idempotency_key)");
    expect(records).toContain("cloud_private.revocation_records");
    expect(records).toContain("cloud_private.retention_tombstones");
    expect(routines).toContain("audit_events_append_only");
    expect(routines).toContain("account_status = 'deletion_pending'");
    expect(routines).toContain("local_state = 'acknowledged'");
    expect(routines).toContain("cloud intake is paused");
    expect(routines).toContain("provider allowance is zero");
    expect(routines).toContain(
      "v_member.privacy_version_accepted <> v_controls.current_privacy_version",
    );
    expect(routines).toContain("'published_corpus_and_member_uploads'");
    expect(routines).toContain("global_provider_concurrency");
  });

  it("minimizes account deletion without losing bounded exact replay", async () => {
    const sql = await readMigration("0004_pairing_replay_quota_projections.sql");
    expect(sql).toContain("deletion_maintenance_claims_target_lifecycle_check");
    expect(sql).toContain("minimize_deletion_claim_target_v1");
    expect(sql).toContain("minimize_account_deletion_v1");
    expect(sql).toContain("cleanup_deletion_replay_material_v1");
    expect(sql).toContain("identity subject was permanently deleted");
    expect(sql).toContain("pseudonymous_tombstone");
    expect(sql).toContain("replay_expires_at := new.minimized_at + interval '30 days'");
    expect(sql).toMatch(
      /delete from cloud_control[.]jobs job where job[.]member_id = v_deletion[.]member_id/i,
    );
    expect(sql).toMatch(
      /delete from cloud_control[.]uploads upload where upload[.]member_id = v_deletion[.]member_id/i,
    );
    expect(sql).toMatch(
      /delete from cloud_control[.]member_profiles profile[\s\S]*?profile[.]member_id = v_deletion[.]member_id/i,
    );
    expect(sql).toMatch(
      /delete from cloud_control[.]member_settings settings[\s\S]*?settings[.]member_id = v_deletion[.]member_id/i,
    );
    expect(sql).toContain("and current_user = 'cloud_schema_owner'");
    expect(sql).toContain("app.account_deletion_minimization");
    expect(sql).not.toMatch(
      /grant execute on function cloud_private[.]minimize_account_deletion_v1/i,
    );
    expect(sql).not.toMatch(
      /grant execute on function cloud_private[.]cleanup_deletion_replay_material_v1/i,
    );
  });
});
