import postgres from "postgres";

import {
  parseSupabaseAdminDatabaseUrl,
  parseSupabaseProjectOrigin,
} from "./connection-contract.js";
import { cloudEnvironmentNames, type CloudDeploymentEnvironment } from "./environment.js";
import {
  cloudRuntimeLoginSpecs,
  validateCloudRuntimePassword,
  type CloudRuntimeLoginSpec,
  type CloudRuntimePasswords,
} from "./runtime-login-specs.js";

export {
  CloudRuntimeLoginKinds,
  cloudRuntimeLoginSpecs,
  validateCloudRuntimePassword,
  type CloudRuntimeLoginKind,
  type CloudRuntimeLoginSpec,
  type CloudRuntimePasswords,
} from "./runtime-login-specs.js";

function assertDisposableLoopbackTestUrl(value: string): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("test_only_loopback_database_requires_node_env_test");
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("test_only_loopback_database_url_invalid");
  }
  if (
    (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") ||
    !["127.0.0.1", "[::1]"].includes(parsed.hostname) ||
    parsed.username === "" ||
    parsed.password === "" ||
    parsed.port === "" ||
    parsed.pathname.length < 2 ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    throw new Error("test_only_loopback_database_url_invalid");
  }
}

/**
 * Creates or rotates five NOINHERIT login principals. Passwords are sent as protocol parameters,
 * copied into transaction-local settings, consumed by server-side format(%L), then cleared. They
 * are never interpolated into client SQL, returned, or written to the migration ledger.
 */
export async function provisionCloudRuntimeLogins(input: {
  readonly adminUrl: string;
  readonly supabaseProjectUrl?: string;
  readonly environment: CloudDeploymentEnvironment;
  readonly passwords: CloudRuntimePasswords;
  /** Unit/integration tests only; never exposed by the provisioning CLI. */
  readonly testOnlyAllowDisposableLoopbackDatabase?: true;
}): Promise<readonly CloudRuntimeLoginSpec[]> {
  const testOnlyLoopback = input.testOnlyAllowDisposableLoopbackDatabase === true;
  if (testOnlyLoopback) {
    if (input.supabaseProjectUrl !== undefined) {
      throw new Error("test_only_loopback_database_must_not_set_supabase_project_url");
    }
    assertDisposableLoopbackTestUrl(input.adminUrl);
  } else {
    if (input.supabaseProjectUrl === undefined) {
      throw new Error("CLOUD_SUPABASE_PROJECT_URL is required");
    }
    const { projectRef } = parseSupabaseProjectOrigin(input.supabaseProjectUrl);
    parseSupabaseAdminDatabaseUrl({ url: input.adminUrl, expectedProjectRef: projectRef });
  }
  const specs = cloudRuntimeLoginSpecs(input.environment);
  for (const spec of specs) validateCloudRuntimePassword(input.passwords[spec.kind], spec.kind);

  const environmentNames = cloudEnvironmentNames(input.environment);
  const allGroupRoles = [
    environmentNames.portalRole,
    environmentNames.bridgeRole,
    environmentNames.retentionRole,
    environmentNames.deletionMaintenanceRole,
    environmentNames.ownerExportRole,
  ];
  const client = postgres(input.adminUrl, {
    max: 1,
    ssl: testOnlyLoopback ? false : { rejectUnauthorized: true },
    prepare: false,
    idle_timeout: 5,
    connect_timeout: 10,
    onnotice: () => undefined,
  });
  try {
    await client.begin(async (transaction) => {
      await transaction.unsafe(
        `select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('${environmentNames.advisoryLock}_runtime_logins', 0))`,
      );
      const existing = await transaction<{ rolname: string }[]>`
        select rolname from pg_catalog.pg_roles where rolname = any(${allGroupRoles})
      `;
      const existingNames = new Set(existing.map((row) => row.rolname));
      const missing = allGroupRoles.filter((role) => !existingNames.has(role));
      if (missing.length > 0) {
        throw new Error(
          `runtime group roles are missing: ${missing.join(", ")}; apply migrations first`,
        );
      }
      const [administrator] = await transaction<
        {
          current_user: string;
          session_user: string;
          rolsuper: boolean;
          rolcreaterole: boolean;
          rolbypassrls: boolean;
        }[]
      >`
        select current_user::text, session_user::text,
          role.rolsuper, role.rolcreaterole, role.rolbypassrls
        from pg_catalog.pg_roles role where role.rolname = current_user
      `;
      if (
        administrator === undefined ||
        administrator.current_user !== administrator.session_user ||
        (!administrator.rolsuper &&
          (administrator.current_user !== "postgres" ||
            !administrator.rolcreaterole ||
            !administrator.rolbypassrls))
      ) {
        throw new Error("runtime_login_administrator_contract_invalid");
      }
      // A PostgreSQL 17+ non-superuser CREATEROLE caller receives immutable ADMIN on roles it
      // creates. Runtime LOGIN principals must not also give the hosted administrator SET or
      // INHERIT through that automatic edge; ADMIN alone is sufficient for later rotation.
      await transaction.unsafe("set local createrole_self_grant = ''");

      for (const spec of specs) {
        await transaction`
          select pg_catalog.set_config(
            'agng.provision.runtime_password', ${input.passwords[spec.kind]}, true
          )
        `;
        await transaction.unsafe(`
          do $provision$
          declare v_password text := pg_catalog.current_setting('agng.provision.runtime_password');
            v_granted_role text;
            v_creator_edge_count integer;
            v_runtime_membership_count integer;
            v_administrator_super boolean;
          begin
            select rolsuper into strict v_administrator_super
            from pg_catalog.pg_roles where rolname = current_user;
            if not exists (
              select 1 from pg_catalog.pg_roles where rolname = '${spec.loginRole}'
            ) then
              execute format(
                'create role %I login noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls connection limit 10 password %L valid until ''infinity''',
                '${spec.loginRole}', v_password
              );
            else
              if exists (
                select 1 from pg_catalog.pg_roles
                where rolname = '${spec.loginRole}'
                  and (
                    rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls
                    or rolconfig is distinct from array['search_path=pg_catalog']::text[]
                  )
              ) then
                raise exception 'runtime login role ${spec.loginRole} has forbidden attributes or configuration'
                  using errcode = '55000';
              end if;
              select count(*)::integer into v_creator_edge_count
              from pg_catalog.pg_auth_members membership
              join pg_catalog.pg_roles granted on granted.oid = membership.roleid
              join pg_catalog.pg_roles recipient on recipient.oid = membership.member
              where granted.rolname = '${spec.loginRole}';
              if v_administrator_super then
                if v_creator_edge_count <> 0 then
                  raise exception 'runtime login role ${spec.loginRole} has an unexpected creator membership'
                    using errcode = '55000';
                end if;
              elsif v_creator_edge_count <> 1 or not exists (
                select 1
                from pg_catalog.pg_auth_members membership
                join pg_catalog.pg_roles granted on granted.oid = membership.roleid
                join pg_catalog.pg_roles recipient on recipient.oid = membership.member
                join pg_catalog.pg_roles grantor on grantor.oid = membership.grantor
                where granted.rolname = '${spec.loginRole}'
                  and recipient.rolname = current_user
                  and grantor.oid = 10
                  and grantor.rolsuper
                  and membership.admin_option
                  and not membership.inherit_option
                  and not membership.set_option
              ) then
                raise exception 'runtime login role ${spec.loginRole} has an invalid hosted creator membership'
                  using errcode = '55000';
              end if;
              execute format(
                'alter role %I with login noinherit connection limit 10 password %L valid until ''infinity''',
                '${spec.loginRole}', v_password
              );
            end if;
            execute format('alter role %I set search_path = pg_catalog', '${spec.loginRole}');
            if not exists (
              select 1 from pg_catalog.pg_roles
              where rolname = '${spec.loginRole}'
                and rolcanlogin
                and not rolinherit
                and not rolsuper
                and not rolcreatedb
                and not rolcreaterole
                and not rolreplication
                and not rolbypassrls
                and rolconnlimit = 10
                and rolvaliduntil = 'infinity'::timestamptz
                and rolconfig is not distinct from array['search_path=pg_catalog']::text[]
            ) then
              raise exception 'runtime login role ${spec.loginRole} does not satisfy the exact attribute contract'
                using errcode = '55000';
            end if;
            select count(*)::integer into v_creator_edge_count
            from pg_catalog.pg_auth_members membership
            join pg_catalog.pg_roles granted on granted.oid = membership.roleid
            join pg_catalog.pg_roles recipient on recipient.oid = membership.member
            where granted.rolname = '${spec.loginRole}';
            if v_administrator_super then
              if v_creator_edge_count <> 0 then
                raise exception 'runtime login role ${spec.loginRole} has an unexpected creator membership'
                  using errcode = '55000';
              end if;
            elsif v_creator_edge_count <> 1 or not exists (
              select 1
              from pg_catalog.pg_auth_members membership
              join pg_catalog.pg_roles granted on granted.oid = membership.roleid
              join pg_catalog.pg_roles recipient on recipient.oid = membership.member
              join pg_catalog.pg_roles grantor on grantor.oid = membership.grantor
              where granted.rolname = '${spec.loginRole}'
                and recipient.rolname = current_user
                and grantor.oid = 10
                and grantor.rolsuper
                and membership.admin_option
                and not membership.inherit_option
                and not membership.set_option
            ) then
              raise exception 'runtime login role ${spec.loginRole} has an invalid hosted creator membership'
                using errcode = '55000';
            end if;
            for v_granted_role in
              select granted.rolname
              from pg_catalog.pg_auth_members membership
              join pg_catalog.pg_roles granted on granted.oid = membership.roleid
              join pg_catalog.pg_roles recipient on recipient.oid = membership.member
              where recipient.rolname = '${spec.loginRole}'
                and granted.rolname <> '${spec.groupRole}'
            loop
              execute format('revoke %I from %I', v_granted_role, '${spec.loginRole}');
            end loop;
            execute format(
              'grant %I to %I with inherit false, set true, admin false',
              '${spec.groupRole}', '${spec.loginRole}'
            );
            select count(*)::integer into v_runtime_membership_count
            from pg_catalog.pg_auth_members membership
            join pg_catalog.pg_roles recipient on recipient.oid = membership.member
            where recipient.rolname = '${spec.loginRole}';
            if v_runtime_membership_count <> 1 or not exists (
              select 1
              from pg_catalog.pg_auth_members membership
              join pg_catalog.pg_roles granted on granted.oid = membership.roleid
              join pg_catalog.pg_roles recipient on recipient.oid = membership.member
              join pg_catalog.pg_roles grantor on grantor.oid = membership.grantor
              where granted.rolname = '${spec.groupRole}'
                and recipient.rolname = '${spec.loginRole}'
                and grantor.rolname = current_user
                and not membership.admin_option
                and not membership.inherit_option
                and membership.set_option
            ) then
              raise exception 'runtime login role ${spec.loginRole} has an invalid application membership'
                using errcode = '55000';
            end if;
          end
          $provision$;
        `);
        await transaction.unsafe(`set local role ${environmentNames.schemaOwnerRole}`);
        await transaction.unsafe(
          `revoke all privileges on schema ${environmentNames.controlSchema}, ${environmentNames.privateSchema} from ${spec.loginRole} cascade`,
        );
        await transaction.unsafe(
          `revoke all privileges on all tables in schema ${environmentNames.controlSchema}, ${environmentNames.privateSchema} from ${spec.loginRole} cascade`,
        );
        await transaction.unsafe(
          `revoke all privileges on all sequences in schema ${environmentNames.controlSchema}, ${environmentNames.privateSchema} from ${spec.loginRole} cascade`,
        );
        await transaction.unsafe(
          `revoke all privileges on all functions in schema ${environmentNames.controlSchema}, ${environmentNames.privateSchema} from ${spec.loginRole} cascade`,
        );
        await transaction.unsafe(`
          do $revoke_columns$
          declare v_privilege record; v_type record;
          begin
            for v_privilege in
              select privilege.table_schema, privilege.table_name,
                privilege.column_name, privilege.privilege_type
              from information_schema.column_privileges privilege
              where privilege.grantee = '${spec.loginRole}'
                and privilege.table_schema in (
                  '${environmentNames.controlSchema}', '${environmentNames.privateSchema}'
                )
            loop
              execute format(
                'revoke %s (%I) on table %I.%I from %I cascade',
                v_privilege.privilege_type, v_privilege.column_name,
                v_privilege.table_schema, v_privilege.table_name, '${spec.loginRole}'
              );
            end loop;
            for v_type in
              select namespace.nspname, type.typname
              from pg_catalog.pg_type type
              join pg_catalog.pg_namespace namespace on namespace.oid = type.typnamespace
              -- Arrays derive ACL authority from their element. Composite relation types do not,
              -- so retain every independently privilege-bearing type in the cleanup sweep.
              where namespace.nspname in (
                '${environmentNames.controlSchema}', '${environmentNames.privateSchema}'
              ) and type.typelem = 0
            loop
              execute format(
                'revoke all privileges on type %I.%I from %I cascade',
                v_type.nspname, v_type.typname, '${spec.loginRole}'
              );
            end loop;
          end
          $revoke_columns$;
        `);
        // PostgreSQL combines global and per-schema default ACLs. A per-schema REVOKE cannot
        // cancel a hostile global grant, so clear both layers before returning the login to use.
        for (const objectClass of [
          "tables",
          "sequences",
          "functions",
          "types",
          "schemas",
        ] as const) {
          await transaction.unsafe(
            `alter default privileges for role ${environmentNames.schemaOwnerRole} revoke all privileges on ${objectClass} from ${spec.loginRole}`,
          );
        }
        for (const schema of [environmentNames.controlSchema, environmentNames.privateSchema]) {
          await transaction.unsafe(
            `alter default privileges for role ${environmentNames.schemaOwnerRole} in schema ${schema} revoke all privileges on tables from ${spec.loginRole}`,
          );
          await transaction.unsafe(
            `alter default privileges for role ${environmentNames.schemaOwnerRole} in schema ${schema} revoke all privileges on sequences from ${spec.loginRole}`,
          );
          await transaction.unsafe(
            `alter default privileges for role ${environmentNames.schemaOwnerRole} in schema ${schema} revoke all privileges on functions from ${spec.loginRole}`,
          );
          await transaction.unsafe(
            `alter default privileges for role ${environmentNames.schemaOwnerRole} in schema ${schema} revoke all privileges on types from ${spec.loginRole}`,
          );
        }
        await transaction.unsafe("reset role");
        await transaction`
          select pg_catalog.set_config('agng.provision.runtime_password', '', true)
        `;
      }
    });
    return specs;
  } finally {
    await client.end({ timeout: 5 });
  }
}
