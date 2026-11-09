import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  cloudRuntimeLoginSpecs,
  provisionCloudRuntimeLogins,
  validateCloudRuntimePassword,
} from "../src/provision-runtime-logins.js";

const projectRef = "abcdefghijklmnopqrst";
const projectUrl = `https://${projectRef}.supabase.co`;
const passwords = {
  portal: "p".repeat(32),
  bridge: "b".repeat(32),
  retention: "r".repeat(32),
  deletion: "d".repeat(32),
  ownerExport: "e".repeat(32),
} as const;

describe("controlled runtime login provisioning", () => {
  it("maps five disjoint environment login principals to five NOLOGIN groups", () => {
    expect(cloudRuntimeLoginSpecs("preview")).toEqual([
      { kind: "portal", loginRole: "agng_preview_portal_login", groupRole: "agng_preview_portal" },
      { kind: "bridge", loginRole: "agng_preview_bridge_login", groupRole: "agng_preview_bridge" },
      {
        kind: "retention",
        loginRole: "agng_preview_retention_login",
        groupRole: "agng_preview_retention",
      },
      {
        kind: "deletion",
        loginRole: "agng_preview_deletion_login",
        groupRole: "agng_preview_deletion",
      },
      {
        kind: "ownerExport",
        loginRole: "agng_preview_owner_export_login",
        groupRole: "agng_preview_owner_export",
      },
    ]);
    expect(
      cloudRuntimeLoginSpecs("production").every((spec) =>
        spec.loginRole.startsWith("agng_production_"),
      ),
    ).toBe(true);
  });

  it("rejects weak or newline-bearing passwords and non-Postgres admin URLs before connecting", async () => {
    expect(() => validateCloudRuntimePassword("short", "portal")).toThrow("32-1024");
    expect(() => validateCloudRuntimePassword(`${"x".repeat(32)}\n`, "bridge")).toThrow(
      "line breaks",
    );
    await expect(
      provisionCloudRuntimeLogins({
        adminUrl: "https://database.example",
        supabaseProjectUrl: projectUrl,
        environment: "preview",
        passwords,
      }),
    ).rejects.toThrow("invalid_postgres_url");
  });

  it("binds provisioning to one Supabase project with verify-full before connecting", async () => {
    const directUrl = (project: string, sslmode = "verify-full") =>
      `postgresql://postgres:opaque@db.${project}.supabase.co:5432/postgres?sslmode=${sslmode}`;
    await expect(
      provisionCloudRuntimeLogins({
        adminUrl: directUrl(projectRef),
        environment: "preview",
        passwords,
      }),
    ).rejects.toThrow("CLOUD_SUPABASE_PROJECT_URL is required");
    await expect(
      provisionCloudRuntimeLogins({
        adminUrl: directUrl("tsrqponmlkjihgfedcba"),
        supabaseProjectUrl: projectUrl,
        environment: "preview",
        passwords,
      }),
    ).rejects.toThrow("supabase_project_mismatch");
    await expect(
      provisionCloudRuntimeLogins({
        adminUrl: directUrl(projectRef, "require"),
        supabaseProjectUrl: projectUrl,
        environment: "preview",
        passwords,
      }),
    ).rejects.toThrow("postgres_url_does_not_require_unambiguous_tls");
    await expect(
      provisionCloudRuntimeLogins({
        adminUrl: "postgresql://postgres:opaque@database.example:5432/postgres?sslmode=verify-full",
        supabaseProjectUrl: projectUrl,
        environment: "preview",
        passwords,
      }),
    ).rejects.toThrow("supabase_admin_endpoint_invalid");
  });

  it("keeps the disposable escape hatch explicit, test-only, and numeric-loopback-only", async () => {
    await expect(
      provisionCloudRuntimeLogins({
        adminUrl: "postgresql://postgres:opaque@localhost:5432/disposable",
        environment: "preview",
        passwords,
        testOnlyAllowDisposableLoopbackDatabase: true,
      }),
    ).rejects.toThrow("test_only_loopback_database_url_invalid");
    await expect(
      provisionCloudRuntimeLogins({
        adminUrl: "postgresql://postgres:opaque@127.0.0.1:5432/disposable",
        supabaseProjectUrl: projectUrl,
        environment: "preview",
        passwords,
        testOnlyAllowDisposableLoopbackDatabase: true,
      }),
    ).rejects.toThrow("test_only_loopback_database_must_not_set_supabase_project_url");
  });

  it("keeps passwords parameterized and out of output paths", async () => {
    const source = await readFile(
      resolve(import.meta.dirname, "../src/provision-runtime-logins.ts"),
      "utf8",
    );
    expect(source).toContain("${input.passwords[spec.kind]}");
    expect(source).toContain("pg_catalog.set_config");
    expect(source).toContain("password %L");
    expect(source).not.toMatch(/(?:stdout|console[.]log)[\s\S]{0,160}password/i);
    expect(source).toContain(
      "create role %I login noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls",
    );
    expect(source).toContain("password %L valid until ''infinity''");
    expect(source).toContain("set local createrole_self_grant = ''");
    expect(source).toContain(
      "rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls",
    );
    expect(source).toContain(
      "or rolconfig is distinct from array['search_path=pg_catalog']::text[]",
    );
    expect(source).toContain(
      "alter role %I with login noinherit connection limit 10 password %L valid until ''infinity''",
    );
    expect(source).not.toContain("alter role %I with login noinherit nosuperuser");
    expect(source).not.toContain("alter role %I with login noinherit nocreatedb");
    expect(source).toContain("and rolcanlogin");
    expect(source).toContain("and not rolinherit");
    expect(source).toContain("and not rolsuper");
    expect(source).toContain("and not rolcreatedb");
    expect(source).toContain("and not rolcreaterole");
    expect(source).toContain("and not rolreplication");
    expect(source).toContain("and not rolbypassrls");
    expect(source).toContain("and rolconnlimit = 10");
    expect(source).toContain("and rolvaliduntil = 'infinity'::timestamptz");
    expect(source).toContain(
      "and rolconfig is not distinct from array['search_path=pg_catalog']::text[]",
    );
    expect(source).toContain("and grantor.oid = 10");
    expect(source).toContain("and grantor.rolsuper");
    expect(source).toContain("and membership.admin_option");
    expect(source).toContain("and not membership.inherit_option");
    expect(source).toContain("and not membership.set_option");
    expect(source).toContain("where granted.rolname = '${spec.loginRole}';");
    expect(source).not.toContain(
      "where granted.rolname = '${spec.loginRole}' and recipient.rolname = current_user;",
    );
    expect(source).toContain("from pg_catalog.pg_auth_members membership");
    expect(source).toContain("and granted.rolname <> '${spec.groupRole}'");
    expect(source).toContain("select count(*)::integer into v_runtime_membership_count");
    expect(source).toContain("where recipient.rolname = '${spec.loginRole}';");
    expect(source).toContain("and grantor.rolname = current_user");
    expect(source).toContain("has an invalid application membership");
    expect(source).toContain("revoke all privileges on all tables in schema");
    expect(source).toContain("revoke all privileges on all sequences in schema");
    expect(source).toContain("revoke all privileges on all functions in schema");
    expect(source).toContain("information_schema.column_privileges");
    expect(source).toContain("with inherit false, set true, admin false");
    expect(source).toContain(
      "alter default privileges for role ${environmentNames.schemaOwnerRole} revoke all privileges on ${objectClass} from ${spec.loginRole}",
    );
    expect(source).toContain('"schemas"');
    expect(source).toContain("parseSupabaseAdminDatabaseUrl");
    expect(source).toContain("parseSupabaseProjectOrigin");
    expect(source).toContain("ssl: testOnlyLoopback ? false : { rejectUnauthorized: true }");
  });
});
