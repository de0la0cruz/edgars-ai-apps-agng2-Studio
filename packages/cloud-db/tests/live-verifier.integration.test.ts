import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import postgres from "postgres";
import { describe, expect, it } from "vitest";

import { cloudEnvironmentNames, materializeCloudSql } from "../src/environment.js";
import {
  runRollbackOnly,
  verifyLiveAdminRollbackMatrix,
  verifyLiveCatalogAuthority,
} from "../src/live-verifier.js";
import { CLOUD_MIGRATION_DIRECTORY, loadCloudMigrationManifest } from "../src/migrations.js";
import { provisionCloudRuntimeLogins } from "../src/provision-runtime-logins.js";

const testDatabaseUrl =
  process.env.CLOUD_DB_INTEGRATION_DATABASE_URL ??
  (process.env.CI === "true" ? process.env.DATABASE_URL : undefined);
const describeDatabase = testDatabaseUrl === undefined ? describe.skip : describe;
const initialPairingResolutionFixture = resolve(
  import.meta.dirname,
  "sql",
  "initial_pairing_resolution.sql",
);

function assertDisposableLoopbackDatabaseUrl(value: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("integration_database_must_be_disposable_loopback");
  }
  if (
    process.env.NODE_ENV !== "test" ||
    (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") ||
    !["127.0.0.1", "[::1]"].includes(parsed.hostname) ||
    parsed.username === "" ||
    parsed.password === "" ||
    parsed.port === "" ||
    parsed.pathname.length < 2 ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    throw new Error("integration_database_must_be_disposable_loopback");
  }
}

async function authenticateRuntimeLogin(input: {
  readonly adminUrl: string;
  readonly loginRole: string;
  readonly password: string;
}): Promise<string> {
  const runtimeUrl = new URL(input.adminUrl);
  runtimeUrl.username = input.loginRole;
  runtimeUrl.password = input.password;
  const client = postgres(runtimeUrl.toString(), {
    max: 1,
    prepare: false,
    idle_timeout: 2,
    connect_timeout: 2,
    onnotice: () => undefined,
  });
  try {
    const [identity] = await client<{ current_user: string }[]>`
      select current_user::text as current_user
    `;
    if (identity === undefined) throw new Error("runtime_login_authentication_returned_no_row");
    return identity.current_user;
  } finally {
    await client.end({ timeout: 2 });
  }
}

describeDatabase("live verifier against disposable PostgreSQL", () => {
  it("applies preview, cleans hostile grants, and leaves rows and sequences unchanged", async () => {
    if (testDatabaseUrl === undefined) throw new Error("disposable database URL missing");
    // This must run before postgres() is constructed: an integration URL can never point at a
    // hosted project, even when the caller accidentally exports one under the test variable.
    assertDisposableLoopbackDatabaseUrl(testDatabaseUrl);
    const names = cloudEnvironmentNames("preview");
    const admin = postgres(testDatabaseUrl, {
      max: 1,
      prepare: false,
      idle_timeout: 5,
      connect_timeout: 10,
      onnotice: () => undefined,
    });
    let stage = "preflight";
    try {
      const [preflight] = await admin<{ existing: string | null }[]>`
        select pg_catalog.to_regnamespace(${names.controlSchema})::text as existing
      `;
      expect(preflight?.existing).toBeNull();
      await admin.unsafe(`
        do $supabase_fixture_roles$
        begin
          if not exists (select 1 from pg_catalog.pg_roles where rolname = 'anon') then
            create role anon nologin;
          end if;
          if not exists (select 1 from pg_catalog.pg_roles where rolname = 'authenticated') then
            create role authenticated nologin;
          end if;
          if not exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
            create role service_role nologin;
          end if;
        end
        $supabase_fixture_roles$;
      `);

      stage = "migrations";
      const manifest = await loadCloudMigrationManifest();
      await admin.begin(async (transaction) => {
        for (const entry of manifest.entries) {
          const source = await readFile(resolve(CLOUD_MIGRATION_DIRECTORY, entry.filename), "utf8");
          await transaction.unsafe(materializeCloudSql(source, "preview"));
          await transaction.unsafe(`set local role ${names.schemaOwnerRole}`);
          await transaction.unsafe(
            `insert into ${names.privateSchema}.schema_migrations (version, filename, sha256)
              values ($1, $2, $3)`,
            [entry.version, entry.filename, entry.sha256],
          );
          await transaction.unsafe("reset role");
        }
      });

      stage = "initial pairing resolution replay, expiry, and serialized outcomes";
      await admin.unsafe(
        materializeCloudSql(await readFile(initialPairingResolutionFixture, "utf8"), "preview"),
      );

      const passwords = {
        portal: "p".repeat(40),
        bridge: "b".repeat(40),
        retention: "r".repeat(40),
        deletion: "d".repeat(40),
        ownerExport: "e".repeat(40),
      } as const;
      stage = "initial login provisioning";
      await provisionCloudRuntimeLogins({
        adminUrl: testDatabaseUrl,
        environment: "preview",
        passwords,
        testOnlyAllowDisposableLoopbackDatabase: true,
      });
      stage = "initial login authentication";
      await expect(
        authenticateRuntimeLogin({
          adminUrl: testDatabaseUrl,
          loginRole: "agng_preview_portal_login",
          password: passwords.portal,
        }),
      ).resolves.toBe("agng_preview_portal_login");

      const rotatedPasswords = {
        portal: "P".repeat(40),
        bridge: "B".repeat(40),
        retention: "R".repeat(40),
        deletion: "D".repeat(40),
        ownerExport: "E".repeat(40),
      } as const;
      stage = "hostile outgoing login membership";
      await admin.unsafe("grant agng_preview_portal_login to authenticated");
      await expect(
        provisionCloudRuntimeLogins({
          adminUrl: testDatabaseUrl,
          environment: "preview",
          passwords: rotatedPasswords,
          testOnlyAllowDisposableLoopbackDatabase: true,
        }),
      ).rejects.toThrow("unexpected creator membership");
      await admin.unsafe("revoke agng_preview_portal_login from authenticated");

      stage = "hostile duplicate application grantor";
      await admin.begin(async (transaction) => {
        await transaction.unsafe(`
          create role agng_test_hostile_grantor
            nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls
        `);
        await transaction.unsafe(
          `grant ${names.portalRole} to agng_test_hostile_grantor
            with inherit false, set true, admin true`,
        );
        await transaction.unsafe("set local role agng_test_hostile_grantor");
        await transaction.unsafe(
          `grant ${names.portalRole} to agng_preview_portal_login
            with inherit false, set true, admin false`,
        );
      });
      await expect(
        provisionCloudRuntimeLogins({
          adminUrl: testDatabaseUrl,
          environment: "preview",
          passwords: rotatedPasswords,
          testOnlyAllowDisposableLoopbackDatabase: true,
        }),
      ).rejects.toThrow("invalid application membership");
      await admin.begin(async (transaction) => {
        await transaction.unsafe("set local role agng_test_hostile_grantor");
        await transaction.unsafe(`revoke ${names.portalRole} from agng_preview_portal_login`);
      });
      await admin.unsafe(`revoke ${names.portalRole} from agng_test_hostile_grantor`);
      await admin.unsafe("drop role agng_test_hostile_grantor");
      await expect(
        authenticateRuntimeLogin({
          adminUrl: testDatabaseUrl,
          loginRole: "agng_preview_portal_login",
          password: passwords.portal,
        }),
      ).resolves.toBe("agng_preview_portal_login");

      stage = "hostile grants";
      await admin.begin(async (transaction) => {
        await transaction.unsafe(`set local role ${names.schemaOwnerRole}`);
        await transaction.unsafe(
          `grant usage on schema ${names.privateSchema} to agng_preview_portal_login`,
        );
        await transaction.unsafe(
          `grant select on table ${names.controlSchema}.members to agng_preview_portal_login`,
        );
        await transaction.unsafe(
          `grant select(id) on ${names.controlSchema}.members to agng_preview_portal_login`,
        );
        await transaction.unsafe(
          `grant usage, select on sequence ${names.privateSchema}.control_change_log_sequence_seq to agng_preview_portal_login`,
        );
        await transaction.unsafe(
          `grant execute on function ${names.privateSchema}.current_member_id() to agng_preview_portal_login`,
        );
        // Relation-backed composite types carry their own ACLs. Provisioning must clean this
        // direct grant as well as base and domain types; array types derive from their element.
        await transaction.unsafe(
          `grant usage on type ${names.controlSchema}.members to agng_preview_portal_login`,
        );
        await transaction.unsafe(
          `alter default privileges grant all privileges on tables to agng_preview_portal_login`,
        );
        await transaction.unsafe(
          `alter default privileges grant all privileges on sequences to agng_preview_portal_login`,
        );
        await transaction.unsafe(
          `alter default privileges grant all privileges on functions to agng_preview_portal_login`,
        );
        await transaction.unsafe(
          `alter default privileges grant all privileges on types to agng_preview_portal_login`,
        );
        await transaction.unsafe(
          `alter default privileges grant all privileges on schemas to agng_preview_portal_login`,
        );
        for (const schema of [names.controlSchema, names.privateSchema]) {
          await transaction.unsafe(
            `alter default privileges in schema ${schema}
              grant all privileges on tables to agng_preview_portal_login`,
          );
          await transaction.unsafe(
            `alter default privileges in schema ${schema}
              grant all privileges on sequences to agng_preview_portal_login`,
          );
          await transaction.unsafe(
            `alter default privileges in schema ${schema}
              grant all privileges on functions to agng_preview_portal_login`,
          );
          await transaction.unsafe(
            `alter default privileges in schema ${schema}
              grant all privileges on types to agng_preview_portal_login`,
          );
        }
        await transaction.unsafe("reset role");
        await transaction.unsafe(`grant ${names.migrationRole} to agng_preview_portal_login`);
        await transaction.unsafe(
          `grant ${names.portalRole} to agng_preview_portal_login
            with inherit true, set true, admin true`,
        );
      });

      stage = "cleanup login provisioning";
      await provisionCloudRuntimeLogins({
        adminUrl: testDatabaseUrl,
        environment: "preview",
        passwords: rotatedPasswords,
        testOnlyAllowDisposableLoopbackDatabase: true,
      });
      stage = "rotated login authentication";
      await expect(
        authenticateRuntimeLogin({
          adminUrl: testDatabaseUrl,
          loginRole: "agng_preview_portal_login",
          password: passwords.portal,
        }),
      ).rejects.toBeDefined();
      await expect(
        authenticateRuntimeLogin({
          adminUrl: testDatabaseUrl,
          loginRole: "agng_preview_portal_login",
          password: rotatedPasswords.portal,
        }),
      ).resolves.toBe("agng_preview_portal_login");

      const expectCatalogFailure = async (
        expectedCode: string,
        mutate: (transaction: postgres.TransactionSql) => Promise<void>,
      ) => {
        await runRollbackOnly<postgres.TransactionSql>(
          (callback) => admin.begin((transaction) => callback(transaction)),
          async (transaction) => {
            await mutate(transaction);
            await expect(verifyLiveCatalogAuthority(transaction, "preview")).rejects.toMatchObject({
              code: expectedCode,
            });
          },
        );
      };

      stage = "hostile exact-policy catalog";
      await expectCatalogFailure("application_rls_policy_catalog_mismatch", async (transaction) => {
        await transaction.unsafe(
          `alter policy portal_member_self_select on ${names.controlSchema}.members
            using (id = (select ${names.privateSchema}.current_member_id()) or true)`,
        );
      });
      await expectCatalogFailure("application_rls_policy_catalog_mismatch", async (transaction) => {
        await transaction.unsafe(
          `create policy verifier_hostile_public on ${names.controlSchema}.members
            for select to public using (false)`,
        );
      });

      stage = "hostile protected-role graph";
      await expectCatalogFailure(
        "protected_application_role_graph_mismatch",
        async (transaction) => {
          await transaction.unsafe(
            `grant ${names.portalRole} to ${names.migrationRole}
            with inherit true, set true, admin false`,
          );
        },
      );

      stage = "hostile exact role configuration";
      await expectCatalogFailure("cloud_role_attributes_invalid", async (transaction) => {
        await transaction.unsafe(`alter role ${names.portalRole} set statement_timeout = '1s'`);
      });
      await expectCatalogFailure("runtime_login_attributes_invalid", async (transaction) => {
        await transaction.unsafe(
          "alter role agng_preview_portal_login valid until '2000-01-01T00:00:00Z'",
        );
      });

      stage = "hostile ownership drift";
      await expectCatalogFailure("application_object_ownership_mismatch", async (transaction) => {
        await transaction.unsafe(
          `alter table ${names.controlSchema}.members owner to ${names.migrationRole}`,
        );
      });
      await expectCatalogFailure("application_schema_ownership_mismatch", async (transaction) => {
        await transaction.unsafe(
          `alter schema ${names.controlSchema} owner to ${names.migrationRole}`,
        );
      });

      stage = "hostile managed-principal authority";
      await expectCatalogFailure(
        "managed_principal_application_authority_found",
        async (transaction) => {
          await transaction.unsafe("grant pg_read_all_data to service_role");
        },
      );
      await expectCatalogFailure(
        "managed_principal_application_authority_found",
        async (transaction) => {
          await transaction.unsafe(`grant usage on schema ${names.privateSchema} to service_role`);
        },
      );
      await expectCatalogFailure(
        "managed_principal_application_authority_found",
        async (transaction) => {
          await transaction.unsafe(`grant select on table ${names.controlSchema}.members to anon`);
        },
      );
      await expectCatalogFailure(
        "managed_principal_application_authority_found",
        async (transaction) => {
          await transaction.unsafe(
            `grant update(id) on table ${names.controlSchema}.members to authenticated`,
          );
        },
      );
      await expectCatalogFailure(
        "managed_principal_application_authority_found",
        async (transaction) => {
          await transaction.unsafe(
            `grant usage on sequence ${names.privateSchema}.control_change_log_sequence_seq
              to service_role`,
          );
        },
      );
      await expectCatalogFailure(
        "managed_principal_application_authority_found",
        async (transaction) => {
          await transaction.unsafe(
            `grant execute on function ${names.privateSchema}.current_member_id() to anon`,
          );
        },
      );
      await expectCatalogFailure(
        "managed_principal_application_authority_found",
        async (transaction) => {
          await transaction.unsafe(
            `grant usage on type ${names.controlSchema}.members to service_role`,
          );
        },
      );
      await expectCatalogFailure(
        "managed_principal_application_authority_found",
        async (transaction) => {
          await transaction.unsafe(
            `grant usage on type ${names.privateSchema}.initial_pairing_cancellation_tombstones
              to public`,
          );
        },
      );
      await expectCatalogFailure(
        "managed_principal_application_authority_found",
        async (transaction) => {
          await transaction.unsafe(
            `alter default privileges for role ${names.schemaOwnerRole}
              grant select on tables to agng_preview_portal_login`,
          );
        },
      );
      await expectCatalogFailure(
        "managed_principal_application_authority_found",
        async (transaction) => {
          await transaction.unsafe(
            `alter default privileges for role ${names.schemaOwnerRole}
              in schema ${names.privateSchema}
              grant usage on sequences to agng_preview_portal_login`,
          );
        },
      );
      await expectCatalogFailure(
        "schema_owner_global_type_default_acl_missing",
        async (transaction) => {
          await transaction.unsafe(
            `alter default privileges for role ${names.schemaOwnerRole}
              grant usage on types to public`,
          );
        },
      );

      stage = "hostile runtime-group forbidden authority";
      await expectCatalogFailure("runtime_group_forbidden_authority_found", async (transaction) => {
        await transaction.unsafe(
          `grant create on schema ${names.privateSchema} to ${names.portalRole}`,
        );
      });
      await expectCatalogFailure("runtime_group_forbidden_authority_found", async (transaction) => {
        await transaction.unsafe(
          `grant usage on sequence ${names.privateSchema}.control_change_log_sequence_seq
              to ${names.portalRole}`,
        );
      });
      await expectCatalogFailure("runtime_group_forbidden_authority_found", async (transaction) => {
        await transaction.unsafe(
          `grant usage on type ${names.controlSchema}.members to ${names.portalRole}`,
        );
      });
      await expectCatalogFailure("runtime_group_forbidden_authority_found", async (transaction) => {
        await transaction.unsafe(
          `alter default privileges for role ${names.schemaOwnerRole}
              grant select on tables to ${names.portalRole}`,
        );
      });
      await expectCatalogFailure("runtime_group_forbidden_authority_found", async (transaction) => {
        await transaction.unsafe(
          `alter default privileges for role ${names.schemaOwnerRole}
              in schema ${names.privateSchema}
              grant usage on sequences to ${names.bridgeRole}`,
        );
      });

      stage = "valid admin rollback matrix";
      const [beforeSequence] = await admin.unsafe<{ last_value: string; is_called: boolean }[]>(
        `select last_value::text as last_value, is_called
          from ${names.privateSchema}.control_change_log_sequence_seq`,
      );
      const versions = await verifyLiveAdminRollbackMatrix(admin, "preview");
      const [afterSequence] = await admin.unsafe<{ last_value: string; is_called: boolean }[]>(
        `select last_value::text as last_value, is_called
          from ${names.privateSchema}.control_change_log_sequence_seq`,
      );
      expect(versions).toEqual(manifest.entries.map((entry) => entry.version));
      expect(afterSequence).toEqual(beforeSequence);

      stage = "residue audit";
      const [residue] = await admin.unsafe<
        {
          identity_count: number;
          member_count: number;
          trigger_enabled: string;
          portal_memberships: number;
          portal_direct_privileges: number;
          portal_membership_hardened: boolean;
          portal_default_acl_rows: number;
          protected_role_edges: number;
          protected_role_graph_hardened: boolean;
          runtime_logins_valid_forever: boolean;
        }[]
      >(`
        select
          (select count(*)::integer from ${names.privateSchema}.identity_mappings
            where netlify_subject like 'live-verifier-%') as identity_count,
          (select count(*)::integer from ${names.controlSchema}.members
            where id not in ('00000000-0000-4000-8000-000000000001'::uuid)) as member_count,
          (select trigger.tgenabled::text from pg_catalog.pg_trigger trigger
            join pg_catalog.pg_class relation on relation.oid = trigger.tgrelid
            join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
            where namespace.nspname = '${names.controlSchema}'
              and relation.relname = 'members'
              and trigger.tgname = 'members_control_change') as trigger_enabled,
          (select count(*)::integer from pg_catalog.pg_auth_members membership
            join pg_catalog.pg_roles recipient on recipient.oid = membership.member
            where recipient.rolname = 'agng_preview_portal_login') as portal_memberships,
          (select not membership.admin_option and not membership.inherit_option
              and membership.set_option
            from pg_catalog.pg_auth_members membership
            join pg_catalog.pg_roles recipient on recipient.oid = membership.member
            join pg_catalog.pg_roles granted on granted.oid = membership.roleid
            where recipient.rolname = 'agng_preview_portal_login'
              and granted.rolname = '${names.portalRole}') as portal_membership_hardened,
          (select count(distinct defaults.oid)::integer
            from pg_catalog.pg_default_acl defaults
            join pg_catalog.pg_roles owner on owner.oid = defaults.defaclrole
            cross join lateral pg_catalog.aclexplode(defaults.defaclacl) acl
            join pg_catalog.pg_roles login on login.oid = acl.grantee
            where owner.rolname = '${names.schemaOwnerRole}'
              and login.rolname = 'agng_preview_portal_login'
              and (defaults.defaclnamespace = 0 or defaults.defaclnamespace in (
                '${names.controlSchema}'::regnamespace,
                '${names.privateSchema}'::regnamespace
              ))) as portal_default_acl_rows,
          (select count(*)::integer
            from pg_catalog.pg_auth_members membership
            join pg_catalog.pg_roles recipient on recipient.oid = membership.member
            join pg_catalog.pg_roles granted on granted.oid = membership.roleid
            where granted.rolname in (
              '${names.schemaOwnerRole}', '${names.migrationRole}', '${names.portalRole}',
              '${names.bridgeRole}', '${names.retentionRole}',
              '${names.deletionMaintenanceRole}', '${names.ownerExportRole}',
              'agng_preview_portal_login', 'agng_preview_bridge_login',
              'agng_preview_retention_login', 'agng_preview_deletion_login',
              'agng_preview_owner_export_login'
            ) or recipient.rolname in (
              '${names.schemaOwnerRole}', '${names.migrationRole}', '${names.portalRole}',
              '${names.bridgeRole}', '${names.retentionRole}',
              '${names.deletionMaintenanceRole}', '${names.ownerExportRole}',
              'agng_preview_portal_login', 'agng_preview_bridge_login',
              'agng_preview_retention_login', 'agng_preview_deletion_login',
              'agng_preview_owner_export_login'
            )) as protected_role_edges,
          (select count(*) = 6 and bool_and(
              (granted.rolname = '${names.schemaOwnerRole}'
                and recipient.rolname = '${names.migrationRole}'
                and not membership.admin_option and membership.inherit_option
                and membership.set_option)
              or (not membership.admin_option and not membership.inherit_option
                and membership.set_option and (
                  (granted.rolname = '${names.portalRole}'
                    and recipient.rolname = 'agng_preview_portal_login')
                  or (granted.rolname = '${names.bridgeRole}'
                    and recipient.rolname = 'agng_preview_bridge_login')
                  or (granted.rolname = '${names.retentionRole}'
                    and recipient.rolname = 'agng_preview_retention_login')
                  or (granted.rolname = '${names.deletionMaintenanceRole}'
                    and recipient.rolname = 'agng_preview_deletion_login')
                  or (granted.rolname = '${names.ownerExportRole}'
                    and recipient.rolname = 'agng_preview_owner_export_login')
                ))
            )
            from pg_catalog.pg_auth_members membership
            join pg_catalog.pg_roles recipient on recipient.oid = membership.member
            join pg_catalog.pg_roles granted on granted.oid = membership.roleid
            where granted.rolname like 'agng_preview_%'
              or recipient.rolname like 'agng_preview_%') as protected_role_graph_hardened,
          (select count(*) = 5 and bool_and(
              role.rolvaliduntil = 'infinity'::timestamptz
            ) from pg_catalog.pg_roles role
            where role.rolname in (
              'agng_preview_portal_login', 'agng_preview_bridge_login',
              'agng_preview_retention_login', 'agng_preview_deletion_login',
              'agng_preview_owner_export_login'
            )) as runtime_logins_valid_forever,
          (select count(*)::integer from (
            select acl.privilege_type from pg_catalog.pg_roles login
              join pg_catalog.pg_namespace namespace on namespace.nspname in (
                '${names.controlSchema}', '${names.privateSchema}'
              ) cross join lateral pg_catalog.aclexplode(namespace.nspacl) acl
              where login.rolname = 'agng_preview_portal_login' and acl.grantee = login.oid
            union all
            select acl.privilege_type from pg_catalog.pg_roles login
              join pg_catalog.pg_class relation on true
              join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
              cross join lateral pg_catalog.aclexplode(relation.relacl) acl
              where login.rolname = 'agng_preview_portal_login'
                and namespace.nspname in ('${names.controlSchema}', '${names.privateSchema}')
                and acl.grantee = login.oid
            union all
            select acl.privilege_type from pg_catalog.pg_roles login
              join pg_catalog.pg_attribute attribute on attribute.attnum > 0 and not attribute.attisdropped
              join pg_catalog.pg_class relation on relation.oid = attribute.attrelid
              join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
              cross join lateral pg_catalog.aclexplode(attribute.attacl) acl
              where login.rolname = 'agng_preview_portal_login'
                and namespace.nspname in ('${names.controlSchema}', '${names.privateSchema}')
                and acl.grantee = login.oid
            union all
            select acl.privilege_type from pg_catalog.pg_roles login
              join pg_catalog.pg_proc routine on true
              join pg_catalog.pg_namespace namespace on namespace.oid = routine.pronamespace
              cross join lateral pg_catalog.aclexplode(routine.proacl) acl
              where login.rolname = 'agng_preview_portal_login'
                and namespace.nspname in ('${names.controlSchema}', '${names.privateSchema}')
                and acl.grantee = login.oid
            union all
            select acl.privilege_type from pg_catalog.pg_roles login
              join pg_catalog.pg_type type on true
              join pg_catalog.pg_namespace namespace on namespace.oid = type.typnamespace
              cross join lateral pg_catalog.aclexplode(type.typacl) acl
              where login.rolname = 'agng_preview_portal_login'
                and namespace.nspname in ('${names.controlSchema}', '${names.privateSchema}')
                and acl.grantee = login.oid
          ) direct_grant) as portal_direct_privileges
      `);
      expect(residue).toEqual({
        identity_count: 0,
        member_count: 0,
        trigger_enabled: "O",
        portal_memberships: 1,
        portal_direct_privileges: 0,
        portal_membership_hardened: true,
        portal_default_acl_rows: 0,
        protected_role_edges: 6,
        protected_role_graph_hardened: true,
        runtime_logins_valid_forever: true,
      });
    } catch (error) {
      throw new Error(`disposable PostgreSQL integration failed during ${stage}`, { cause: error });
    } finally {
      await admin.end({ timeout: 5 });
    }
  }, 120_000);
});
