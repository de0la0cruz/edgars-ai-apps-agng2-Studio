import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  assertCloudSqlEnvironmentIsolation,
  cloudEnvironmentNames,
  materializeCloudSql,
  parseCloudDeploymentEnvironment,
} from "../src/environment.js";

describe("one-history cloud environment materialization", () => {
  it("requires an explicit allowlisted environment", () => {
    expect(parseCloudDeploymentEnvironment("preview")).toBe("preview");
    expect(parseCloudDeploymentEnvironment("production")).toBe("production");
    expect(() => parseCloudDeploymentEnvironment(undefined)).toThrow(
      "exactly preview or production",
    );
    expect(() => parseCloudDeploymentEnvironment("staging")).toThrow(
      "exactly preview or production",
    );
  });

  it("renders schemas, roles, and lock identities from one canonical source", () => {
    const canonical = [
      "set local role cloud_schema_owner;",
      "select * from cloud_private.schema_migrations;",
      "select * from cloud_control.global_controls;",
      "grant execute on function cloud_private.f() to cloud_bridge_gateway_runtime;",
      "grant usage on schema cloud_private to cloud_deletion_maintenance_runtime;",
    ].join("\n");
    const preview = materializeCloudSql(canonical, "preview");
    const production = materializeCloudSql(canonical, "production");
    assertCloudSqlEnvironmentIsolation(preview, "preview");
    assertCloudSqlEnvironmentIsolation(production, "production");
    expect(preview).toContain("agng_preview_private.schema_migrations");
    expect(preview).toContain("agng_preview_bridge");
    expect(production).toContain("agng_production_control.global_controls");
    expect(production).toContain("agng_production_deletion");
    expect(preview).not.toContain("agng_production_");
    expect(production).not.toContain("agng_preview_");
  });

  it("uses the same checksummed migration sources for both isolated namespaces", async () => {
    for (const filename of [
      "0001_cloud_control_foundation.sql",
      "0002_cloud_mailbox_records.sql",
      "0003_cloud_security_and_routines.sql",
      "0004_pairing_replay_quota_projections.sql",
      "0005_revoke_public_type_usage.sql",
      "0006_initial_pairing_resolution.sql",
      "0007_device_key_ceremony_recovery.sql",
      "0008_revoke_recovery_composite_type_usage.sql",
    ]) {
      const source = await readFile(
        resolve(import.meta.dirname, `../migrations/${filename}`),
        "utf8",
      );
      const preview = materializeCloudSql(source, "preview");
      const production = materializeCloudSql(source, "production");
      assertCloudSqlEnvironmentIsolation(preview, "preview");
      assertCloudSqlEnvironmentIsolation(production, "production");
      expect(preview.replaceAll("agng_preview", "agng_environment")).toBe(
        production.replaceAll("agng_production", "agng_environment"),
      );
    }
  });

  it("defines disjoint runtime names and per-environment migration ledgers", () => {
    const preview = cloudEnvironmentNames("preview");
    const production = cloudEnvironmentNames("production");
    expect(new Set(Object.values(preview))).not.toContain(production.privateSchema);
    expect(preview.privateSchema).toBe("agng_preview_private");
    expect(production.privateSchema).toBe("agng_production_private");
    expect(preview.advisoryLock).not.toBe(production.advisoryLock);
  });
});
