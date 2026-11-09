import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  createCloudBridgeDatabase,
  createCloudDeletionMaintenanceDatabase,
  createCloudMaintenanceDatabase,
  createCloudOwnerExportDatabase,
  createCloudPortalDatabase,
} from "../src/runtime.js";

const projectRef = "abcdefghijklmnopqrst";
const supabaseProjectUrl = `https://${projectRef}.supabase.co`;
const runtimeUrl = (login: string): string =>
  `postgresql://${login}.${projectRef}:opaque@aws-0-us-east-1.pooler.supabase.com:6543/` +
  "postgres?sslmode=verify-full";

describe("production cloud runtime factories", () => {
  it("rejects non-Postgres URLs and unbounded pools before connecting", () => {
    expect(() =>
      createCloudPortalDatabase({
        url: "https://database.example",
        supabaseProjectUrl,
        environment: "preview",
      }),
    ).toThrow("invalid_postgres_url");
    expect(() =>
      createCloudBridgeDatabase({
        url: runtimeUrl("agng_preview_bridge_login"),
        supabaseProjectUrl,
        environment: "preview",
        maxConnections: 11,
      }),
    ).toThrow("max connections must be 1-10");
  });

  it("rejects insecure, wrong-role, and cross-project runtime connections before connecting", () => {
    expect(() =>
      createCloudPortalDatabase({
        url: runtimeUrl("agng_preview_portal_login").replace("?sslmode=verify-full", ""),
        supabaseProjectUrl,
        environment: "preview",
      }),
    ).toThrow("postgres_url_does_not_require_unambiguous_tls");
    expect(() =>
      createCloudPortalDatabase({
        url: runtimeUrl("agng_preview_bridge_login"),
        supabaseProjectUrl,
        environment: "preview",
      }),
    ).toThrow("supabase_runtime_login_mismatch");
    expect(() =>
      createCloudDeletionMaintenanceDatabase({
        url: runtimeUrl("agng_preview_deletion_login"),
        supabaseProjectUrl: "https://tsrqponmlkjihgfedcba.supabase.co",
        environment: "preview",
      }),
    ).toThrow("supabase_project_mismatch");
  });

  it("uses bounded unprepared clients and transaction-local disjoint roles", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/runtime.ts"), "utf8");
    expect(source).toContain("prepare: false");
    expect(source).toContain("ssl: { rejectUnauthorized: true }");
    expect(source).toContain("set local role cloud_portal_runtime");
    expect(source).toContain("set local role cloud_bridge_gateway_runtime");
    expect(source).toContain("set local role cloud_retention_runtime");
    expect(source).toContain("set local role cloud_owner_export_runtime");
    expect(source).toContain("set_member_context");
    expect(source).toContain("getPublicStationStatus");
    expect(source).toContain("run_cloud_maintenance_v2");
    expect(source).not.toMatch(/export\s+type\s+.*(?:Sql|TransactionSql)/);
    const interfaces = [
      ...source.matchAll(
        /export interface Cloud(?:Portal|Bridge|Maintenance)Database\s*\{([\s\S]*?)\n\}/g,
      ),
    ];
    expect(interfaces).toHaveLength(3);
    for (const [, body] of interfaces) expect(body).not.toContain("unsafe");
  });

  it("gives every scheduled maintenance client a server-enforced sub-deadline", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/runtime.ts"), "utf8");
    expect(source).toContain("const SCHEDULED_MAINTENANCE_STATEMENT_TIMEOUT_MILLISECONDS = 2_000");
    expect(source).toContain("const SCHEDULED_MAINTENANCE_CONNECT_TIMEOUT_SECONDS = 2");
    expect(source).toContain("statement_timeout: limits.statementTimeoutMilliseconds");
    for (const [applicationName, kind] of [
      ["agng-cloud-owner-export", "ownerExport"],
      ["agng-cloud-retention", "retention"],
      ["agng-cloud-deletion-maintenance", "deletion"],
    ]) {
      const applicationNameOffset = source.indexOf(`"${applicationName}"`);
      expect(applicationNameOffset).toBeGreaterThan(0);
      expect(source.slice(applicationNameOffset, applicationNameOffset + 120)).toContain(
        `"${kind}"`,
      );
    }
  });

  it("keeps owner export claims on a dedicated bounded runtime", async () => {
    const database = createCloudOwnerExportDatabase({
      url: runtimeUrl("agng_preview_owner_export_login"),
      supabaseProjectUrl,
      environment: "preview",
    });
    await expect(database.claimExport(29)).rejects.toThrow("must be 30-300 seconds");
    await expect(database.claimExport(301)).rejects.toThrow("must be 30-300 seconds");
    await database.close();
    const source = await readFile(resolve(import.meta.dirname, "../src/runtime.ts"), "utf8");
    expect(source).toContain("claim_owner_member_export_v2");
    expect(source).toContain("finalize_owner_member_export_claim_v2");
    expect(source).toContain("fail_owner_member_export_claim_v2");
    expect(source).toContain("read_owner_member_export_document_v2");
    expect(source).not.toContain("authorize_owner_export_download");
  });

  it("bounds the dedicated global retention adapter before connecting", async () => {
    const database = createCloudMaintenanceDatabase({
      url: runtimeUrl("agng_preview_retention_login"),
      supabaseProjectUrl,
      environment: "preview",
    });
    await expect(database.cleanupRetention(0)).rejects.toThrow("must be 1-500");
    await expect(database.cleanupRetention(501)).rejects.toThrow("must be 1-500");
    await database.close();
  });

  it("verifies raw Ed25519 material while locks and nonce dispatch share one transaction", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/runtime.ts"), "utf8");
    const pairingLock = source.indexOf("lock_pairing_proof_material");
    const pairingVerify = source.indexOf("verifyRawEd25519", pairingLock);
    const pairingConsume = source.indexOf("consume_verified_pairing_proof", pairingVerify);
    expect(pairingLock).toBeGreaterThan(0);
    expect(pairingVerify).toBeGreaterThan(pairingLock);
    expect(pairingConsume).toBeGreaterThan(pairingVerify);
    expect(source).toContain("publicKeySha256: result.public_key_sha256");
    expect(source).toContain("pairedAt: new Date(result.paired_at).toISOString()");

    const deviceLock = source.indexOf("lock_active_device_key");
    const deviceVerify = source.indexOf("verifyRawEd25519", deviceLock);
    const nonceConsume = source.indexOf("consume_verified_device_request", deviceVerify);
    expect(deviceVerify).toBeGreaterThan(deviceLock);
    expect(nonceConsume).toBeGreaterThan(deviceVerify);
    expect(source).toContain("302a300506032b6570032100");
  });

  it("keeps device-key repair and lost-response recovery on exact private routines", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/runtime.ts"), "utf8");
    expect(source).toContain("assertDeviceKeyCeremonyOperator");
    expect(source).toContain("assert_device_key_ceremony_operator_v2");
    expect(source).toContain("stageDeviceRepairAuthority");
    expect(source).toContain("stage_identity_device_repair_authority_v2");
    expect(source).toContain("recoverDeviceKeyCeremonyConfirmation");
    expect(source).toContain("resolve_device_key_ceremony_recovery_v1");
    expect(source).toContain("deviceKeyCeremonyRecoveryQuerySha256");
    expect(source).toContain("parseDeviceKeyCeremonyRecoveryResultForQuery");
    expect(source).toContain("resolveDeviceKeyCeremonyPreProof");
    expect(source).toContain("resolve_device_key_ceremony_pre_proof_v1");
    expect(source).toContain("deviceKeyCeremonyPreProofResolutionQuerySha256");
    expect(source).toContain("parseDeviceKeyCeremonyPreProofResolutionResult");
    expect(source).toContain("lookup_device_key_ceremony_confirmation_v2");
    expect(source).toContain("proof_request_sha256");
    expect(source).toContain("expectedCurrentRowVersion");
    expect(source).not.toContain("receipt.expectedDeviceRowVersion > Number");
    const resolver = source.slice(
      source.indexOf("async recoverDeviceKeyCeremonyConfirmation"),
      source.indexOf("async executeMemberCommand"),
    );
    expect(resolver).toContain('resolution.status === "confirmed"');
    expect(resolver).toContain('resolution.status === "terminal_unconsumed"');
    expect(resolver).toContain('status: "pending"');
    expect(resolver).not.toMatch(/Date[.]now|expires_at\s*[<>=]/u);
  });

  it("maps all authoritative initial-pairing outcomes without a local-clock shortcut", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/runtime.ts"), "utf8");
    expect(source).toContain("resolveInitialPairing");
    expect(source).toContain("resolve_initial_pairing_v1");
    expect(source).toContain('row.outcome === "consumed"');
    expect(source).toContain('row.outcome === "terminal_unconsumed"');
    expect(source).toContain('outcome: "pending"');
    expect(source).toContain("InitialPairingResolutionResultSchema.parse");
    const resolver = source.slice(
      source.indexOf("async resolveInitialPairing"),
      source.indexOf("async assertDeviceKeyCeremonyOperator"),
    );
    expect(resolver).not.toMatch(/Date\.now|expires_at\s*[<>=]/u);
  });

  it("routes mutable device operations through durable exact-response receipts", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/runtime.ts"), "utf8");
    expect(source).toContain("ownerControlCommandChecksum(command) !== command.commandSha256");
    expect(source).toContain("Owner control command checksum mismatch");
    expect(source).toContain("renew_job_lease_v2");
    expect(source).toContain("advance_job_v2");
    expect(source).toContain("prepare_job_delivery_v4");
    expect(source).toContain("finalize_job_delivery_v4");
    expect(source).not.toContain("select * from cloud_private.complete_job_delivery_v3");
    expect(source).toContain("acknowledge_local_deletion_v3");
    const progress = source.slice(
      source.indexOf('case "append_progress"'),
      source.indexOf('case "deliver_result"'),
    );
    expect(progress).toContain("${envelope.operationId}::uuid");
    expect(progress).toContain("${envelope.idempotencyKey}");
    expect(progress).toContain("${envelope.eventSequence}");
    expect(progress).toContain("${operationBodySha256}");
    expect(source).toContain(
      "dispatchOtherDeviceOperation(transaction, envelope, request.bodySha256)",
    );
    expect(source).toContain("complete_upload_validation_v2");
    expect(source).toContain("submit_job_v2");
    expect(source).toContain("claim_ordinary_storage_cleanup_v2");
    expect(source).toContain("complete_ordinary_storage_cleanup_v2");
    expect(source).toContain("${command.expectedRowVersion}");
    expect(source).toContain("${command.requestSha256}");
    expect(source).toContain("${command.providerCapabilityLifetimeSeconds}");
    expect(source).toContain("providerCapabilityMaximumBytes");
    expect(source).toContain("providerWriteCapabilityNotAfter");
    expect(source).toContain("ProviderExecutionStartResolutionSchema");
    expect(source).toContain("ProviderAuthorizationReleaseResolutionSchema");
    expect(source).toContain("abort_provider_execution_before_call_v2");
    const settlement = source.slice(
      source.indexOf('if (envelope.operation === "settle_provider_execution")'),
      source.indexOf('if (envelope.operation === "fetch_control_snapshot")'),
    );
    expect(settlement).toContain("${envelope.operationId}::uuid");
    expect(settlement).toContain("${envelope.idempotencyKey}");
    expect(settlement).toContain("${request.bodySha256}");
    expect(settlement).toContain("authoritativeJobState: row.authoritative_job_status");
    const delivery = source.slice(
      source.indexOf('if (envelope.operation === "deliver_result")'),
      source.indexOf('if (envelope.operation === "fetch_control_snapshot")'),
    );
    expect(delivery).toContain("sha256Hex(canonicalizeJson(projection as JsonValue))");
    expect(delivery.indexOf("canonicalizeJson(projection as JsonValue)")).toBeLessThan(
      delivery.indexOf("prepare_job_delivery_v4"),
    );
    const acceptance = source.slice(
      source.indexOf('case "acknowledge_local_acceptance"'),
      source.indexOf('case "append_progress"'),
    );
    expect(acceptance.indexOf("${envelope.acceptanceEvidenceSha256}")).toBeLessThan(
      acceptance.indexOf("${envelope.localMappingKeySha256}"),
    );
  });
});
