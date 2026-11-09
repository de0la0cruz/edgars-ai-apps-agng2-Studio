import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  applicationTableCountSnapshotsMatch,
  expectedProtectedRoleMemberships,
  formatCloudLiveVerificationSummary,
  loadCloudLiveVerificationConfig,
  loadMaterializedLiveCatalogMatrix,
  runRollbackOnly,
} from "../src/live-verifier.js";
import { cloudRuntimeLoginSpecs } from "../src/provision-runtime-logins.js";

const projectRef = "abcdefghijklmnopqrst";

function previewEnvironment(): Record<string, string> {
  const values: Record<string, string> = {
    CLOUD_DEPLOYMENT_ENVIRONMENT: "preview",
    CLOUD_SUPABASE_PROJECT_URL: `https://${projectRef}.supabase.co`,
    CLOUD_DATABASE_URL_ADMIN: `postgresql://postgres:admin-secret@db.${projectRef}.supabase.co:5432/postgres?sslmode=verify-full`,
  };
  const variableByKind = {
    portal: "CLOUD_DATABASE_URL_PORTAL_RUNTIME",
    bridge: "CLOUD_DATABASE_URL_DEVICE_RUNTIME",
    retention: "CLOUD_DATABASE_URL_MAINTENANCE_RUNTIME",
    deletion: "CLOUD_DATABASE_URL_DELETION_MAINTENANCE_RUNTIME",
    ownerExport: "CLOUD_DATABASE_URL_OWNER_EXPORT_RUNTIME",
  } as const;
  for (const spec of cloudRuntimeLoginSpecs("preview")) {
    values[variableByKind[spec.kind]] =
      `postgresql://${spec.loginRole}.${projectRef}:runtime-secret` +
      "@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=verify-full";
  }
  return values;
}

describe("live Supabase verifier configuration", () => {
  it("accepts five distinct TLS transaction-pooler login identities", () => {
    const config = loadCloudLiveVerificationConfig(previewEnvironment());
    expect(config.environment).toBe("preview");
    expect(Object.keys(config.runtimeUrls)).toHaveLength(5);
  });

  it.each([
    [
      "CLOUD_DATABASE_URL_PORTAL_RUNTIME",
      `postgresql://agng_preview_portal_login.${projectRef}:x@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=verify-full`,
      "supabase_runtime_endpoint_invalid",
    ],
    [
      "CLOUD_DATABASE_URL_PORTAL_RUNTIME",
      `postgresql://agng_preview_portal_login.${projectRef}:x@aws-0-us-east-1.pooler.supabase.com:6543/postgres`,
      "postgres_url_does_not_require_unambiguous_tls",
    ],
    [
      "CLOUD_DATABASE_URL_PORTAL_RUNTIME",
      `postgresql://wrong_login.${projectRef}:x@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=verify-full`,
      "supabase_runtime_login_mismatch",
    ],
    [
      "CLOUD_DATABASE_URL_PORTAL_RUNTIME",
      `postgresql://agng_preview_portal_login.${projectRef}:x@not-supabase.example:6543/postgres?sslmode=verify-full`,
      "supabase_runtime_endpoint_invalid",
    ],
  ])("rejects an unsafe %s", (variable, value, code) => {
    const environment = previewEnvironment();
    environment[variable] = value;
    expect(() => loadCloudLiveVerificationConfig(environment)).toThrow(code);
  });

  it.each([
    "?ssl=true",
    "?sslmode=require",
    "?sslmode=verify-ca",
    "?ssl=true&sslmode=disable",
    "?sslmode=require&sslmode=disable",
    "?sslmode=disable&sslmode=require",
    "?sslmode=require&ssl=false",
  ])("rejects an ambiguous TLS query %s without reflecting it", (query) => {
    const environment = previewEnvironment();
    environment.CLOUD_DATABASE_URL_PORTAL_RUNTIME =
      `postgresql://agng_preview_portal_login.${projectRef}:sensitive-value` +
      `@aws-0-us-east-1.pooler.supabase.com:6543/postgres${query}`;
    let message = "";
    try {
      loadCloudLiveVerificationConfig(environment);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toBe("postgres_url_does_not_require_unambiguous_tls");
    expect(message).not.toContain("sensitive-value");
  });

  it("rejects a reused runtime connection identity", () => {
    const environment = previewEnvironment();
    environment.CLOUD_DATABASE_URL_DEVICE_RUNTIME =
      environment.CLOUD_DATABASE_URL_PORTAL_RUNTIME!.replace(
        "agng_preview_portal_login",
        "agng_preview_bridge_login",
      );
    environment.CLOUD_DATABASE_URL_MAINTENANCE_RUNTIME =
      environment.CLOUD_DATABASE_URL_PORTAL_RUNTIME!.replace(
        "agng_preview_portal_login",
        "agng_preview_retention_login",
      );
    expect(() => loadCloudLiveVerificationConfig(environment)).not.toThrow();

    environment.CLOUD_DATABASE_URL_DEVICE_RUNTIME = environment.CLOUD_DATABASE_URL_PORTAL_RUNTIME!;
    expect(() => loadCloudLiveVerificationConfig(environment)).toThrow(
      "supabase_runtime_login_mismatch",
    );
  });

  it("rejects runtime URLs bound to a different project than the administrator", () => {
    const environment = previewEnvironment();
    environment.CLOUD_DATABASE_URL_PORTAL_RUNTIME =
      environment.CLOUD_DATABASE_URL_PORTAL_RUNTIME!.replace(projectRef, "zyxwvutsrqponmlkjihg");
    expect(() => loadCloudLiveVerificationConfig(environment)).toThrow("supabase_project_mismatch");
  });

  it("binds the administrator and every runtime URL to CLOUD_SUPABASE_PROJECT_URL", () => {
    const environment = previewEnvironment();
    environment.CLOUD_SUPABASE_PROJECT_URL = "https://zyxwvutsrqponmlkjihg.supabase.co";
    expect(() => loadCloudLiveVerificationConfig(environment)).toThrow("supabase_project_mismatch");
  });

  it("rejects runtime URLs split across different pooler endpoints", () => {
    const environment = previewEnvironment();
    environment.CLOUD_DATABASE_URL_DEVICE_RUNTIME =
      environment.CLOUD_DATABASE_URL_DEVICE_RUNTIME!.replace("aws-0-us-east-1", "aws-0-us-west-1");
    expect(() => loadCloudLiveVerificationConfig(environment)).toThrow(
      "supabase_runtime_endpoint_mismatch",
    );
  });

  it("never includes a URL or password in validation errors or summaries", () => {
    const environment = previewEnvironment();
    environment.CLOUD_DATABASE_URL_PORTAL_RUNTIME = "contains-super-secret";
    let message = "";
    try {
      loadCloudLiveVerificationConfig(environment);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toBe("invalid_postgres_url");
    expect(message).not.toContain("super-secret");

    const summary = formatCloudLiveVerificationSummary({
      environment: "preview",
      migrationVersions: [1, 2, 3, 4, 5],
      runtimeLogins: cloudRuntimeLoginSpecs("preview").map((spec) => spec.loginRole),
      checks: [
        "migration-ledger",
        "catalog-authority",
        "rollback-isolation",
        "runtime-logins",
        "portal-context-reset",
      ],
    });
    expect(summary).not.toContain("postgresql://");
    expect(summary).not.toContain("secret");
  });

  it("models the PostgreSQL 17 hosted creator edges without accepting arbitrary memberships", () => {
    const administrator = {
      role_oid: 16_384,
      role_name: "postgres",
      is_superuser: false,
    };
    const provider = {
      role_oid: 10,
      role_name: "supabase_admin",
      is_superuser: true,
    };
    const hosted = expectedProtectedRoleMemberships("preview", administrator, provider);
    const providerEdges = hosted.filter(({ grantor_oid }) => grantor_oid === 10);
    const administratorCreatorEdges = hosted.filter(
      ({ recipient_role, grantor_oid }) =>
        recipient_role === "postgres" && grantor_oid === administrator.role_oid,
    );
    expect(hosted).toHaveLength(25);
    expect(providerEdges).toHaveLength(12);
    expect(
      providerEdges.every(
        ({ grantor_role, grantor_rolsuper, admin_option, inherit_option, set_option }) =>
          grantor_role === "supabase_admin" &&
          grantor_rolsuper &&
          admin_option &&
          !inherit_option &&
          !set_option,
      ),
    ).toBe(true);
    expect(administratorCreatorEdges).toHaveLength(7);
    expect(
      administratorCreatorEdges.every(
        ({ grantor_role, grantor_rolsuper, admin_option, inherit_option, set_option }) =>
          grantor_role === "postgres" &&
          !grantor_rolsuper &&
          !admin_option &&
          !inherit_option &&
          set_option,
      ),
    ).toBe(true);

    const disposableSuperuser = expectedProtectedRoleMemberships("preview", {
      role_oid: 10,
      role_name: "postgres",
      is_superuser: true,
    });
    expect(disposableSuperuser).toHaveLength(6);
    expect(disposableSuperuser.some(({ recipient_role }) => recipient_role === "postgres")).toBe(
      false,
    );
    expect(() => expectedProtectedRoleMemberships("preview", administrator)).toThrow(
      "hosted_provider_creator_grantor_invalid",
    );
    expect(() =>
      expectedProtectedRoleMemberships("preview", administrator, {
        ...provider,
        role_oid: 11,
      }),
    ).toThrow("hosted_provider_creator_grantor_invalid");
  });
});

describe("rollback-only live verification", () => {
  it("forces rollback even after a successful operation", async () => {
    const state = { members: 7, identities: 5 };
    await runRollbackOnly<{ state: typeof state }>(
      async (callback) => {
        const snapshot = { ...state };
        try {
          return await callback({ state });
        } catch (error) {
          Object.assign(state, snapshot);
          throw error;
        }
      },
      async (transaction) => {
        transaction.state.members += 2;
        transaction.state.identities += 2;
      },
    );
    expect(state).toEqual({ members: 7, identities: 5 });
  });

  it("propagates a verifier failure instead of treating it as its rollback sentinel", async () => {
    await expect(
      runRollbackOnly(
        async (callback) => callback({}),
        async () => {
          throw new Error("verification_failed");
        },
      ),
    ).rejects.toThrow("verification_failed");
  });

  it("compares the complete application-table snapshot", () => {
    const before = { "a.members": 2, "a.settings": 2, "b.jobs": 9 };
    expect(applicationTableCountSnapshotsMatch(before, { ...before })).toBe(true);
    expect(applicationTableCountSnapshotsMatch(before, { ...before, "b.jobs": 10 })).toBe(false);
    expect(applicationTableCountSnapshotsMatch(before, { "a.members": 2, "b.jobs": 9 })).toBe(
      false,
    );
  });
});

describe("live catalog-only matrix", () => {
  it.each(["preview", "production"] as const)(
    "materializes a read-only %s catalog audit without fixture mutations",
    async (environment) => {
      const sql = await loadMaterializedLiveCatalogMatrix(environment);
      expect(sql).toContain(`agng_${environment}_private`);
      expect(sql).toContain(`agng_${environment}_control`);
      expect(sql).not.toMatch(/\bcloud_(?:control|private|schema_owner|migration)\b/u);
      expect(sql).not.toMatch(
        /^\s*(?:insert|update|delete|merge|truncate|copy|alter|drop|create|commit)\b/imu,
      );
      expect(sql).not.toContain("set intake_state = 'active'");
      expect(sql).not.toContain("Verifier A");
    },
  );

  it("contains no explicit commit or destructive routine execution in verifier source", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/live-verifier.ts"), "utf8");
    expect(source).not.toMatch(/\bcommit\b/iu);
    expect(source).not.toMatch(
      /select\s+[^\n;]*(?:claim_deletion|complete_deletion|purge_|delete_)/iu,
    );
  });

  it("rejects a non-loopback integration URL before constructing a PostgreSQL client", async () => {
    const source = await readFile(
      resolve(import.meta.dirname, "live-verifier.integration.test.ts"),
      "utf8",
    );
    const guard = source.indexOf("assertDisposableLoopbackDatabaseUrl(testDatabaseUrl)");
    const client = source.indexOf("const admin = postgres(testDatabaseUrl");
    expect(guard).toBeGreaterThan(-1);
    expect(client).toBeGreaterThan(guard);
    expect(source).toContain("testOnlyAllowDisposableLoopbackDatabase: true");
  });

  it("takes both full-table snapshots only after resetting to a BYPASSRLS-capable administrator", async () => {
    const source = await readFile(resolve(import.meta.dirname, "../src/live-verifier.ts"), "utf8");
    expect(source).toMatch(
      /reset role[\s\S]*?assertUnfilteredAdministratorSession\(transaction\)[\s\S]*?baselineTableCounts = await snapshotApplicationTableCounts\(transaction, environment\)[\s\S]*?set local role \$\{assertIdentifier\(names\.schemaOwnerRole\)\}[\s\S]*?insert into/iu,
    );
    expect(source).toMatch(
      /reset role[\s\S]*?assertUnfilteredAdministratorSession\(transaction\)[\s\S]*?const afterTableCounts = await snapshotApplicationTableCounts\(transaction, environment\)/iu,
    );
    expect(source).toContain("(!authority.rolsuper && !authority.rolbypassrls)");
    expect(source).toContain("snapshotApplicationSequenceStates");
    expect(source).toContain("disable trigger members_control_change");
    expect(source).toContain("enable trigger members_control_change");
    expect(source).toContain("ssl: { rejectUnauthorized: true }");
    expect(source).toContain("const expectedOwnerRlsPolicyCount = 69");
    expect(source).toContain("const expectedPortalRlsPolicyCount = 20");
    expect(source).toContain("union all select 0::oid");
    expect(source).toContain("when type.typelem <> 0 then type.typelem else type.oid");
    expect(source).toContain("pg_catalog.acldefault('T', privilege_source.typowner)");
    expect(source).toContain("trigger.trigger_type !== 21");
    expect(source).toContain('trigger.argument_hex !== "6d656d62657200"');
    expect(source).toContain("row.rolconfig?.length !== 1");
    expect(source).toContain(
      "rolvaliduntil is not distinct from 'infinity'::timestamptz as rolvalidforever",
    );
    expect(source).toContain("!row.rolvalidforever");
    expect(source).toContain("quiescent window");
  });
});
