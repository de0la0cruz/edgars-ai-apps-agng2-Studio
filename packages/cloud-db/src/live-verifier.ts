import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import postgres from "postgres";

import {
  CloudDatabaseUrlContractError,
  parseSupabaseAdminDatabaseUrl,
  parseSupabaseProjectOrigin,
  parseSupabaseRuntimeDatabaseUrl,
} from "./connection-contract.js";
import {
  assertCloudSqlEnvironmentIsolation,
  cloudEnvironmentNames,
  materializeCloudSql,
  type CloudDeploymentEnvironment,
} from "./environment.js";
import { loadCloudMigrationManifest, verifyCloudMigrationManifest } from "./migrations.js";
import {
  CloudRuntimeLoginKinds,
  cloudRuntimeLoginSpecs,
  type CloudRuntimeLoginKind,
} from "./provision-runtime-logins.js";

type PostgresClient = ReturnType<typeof postgres>;
type SqlExecutor = PostgresClient | postgres.TransactionSql;

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const permissionMatrixPath = resolve(packageRoot, "tests", "sql", "permission_matrix.sql");
const permissionMatrixMutationBoundary = "\nbegin;\nset local role cloud_schema_owner;";
const safeIdentifier = /^[a-z][a-z0-9_]*$/;
const expectedOwnerRlsPolicyCount = 69;
const expectedPortalRlsPolicyCount = 20;

const runtimeUrlVariableByKind = {
  portal: "CLOUD_DATABASE_URL_PORTAL_RUNTIME",
  bridge: "CLOUD_DATABASE_URL_DEVICE_RUNTIME",
  retention: "CLOUD_DATABASE_URL_MAINTENANCE_RUNTIME",
  deletion: "CLOUD_DATABASE_URL_DELETION_MAINTENANCE_RUNTIME",
  ownerExport: "CLOUD_DATABASE_URL_OWNER_EXPORT_RUNTIME",
} as const satisfies Readonly<Record<CloudRuntimeLoginKind, string>>;

const representativeAllowedRoutineByKind = {
  portal: "current_member_id()",
  bridge: "lock_active_device_key(uuid,integer)",
  retention: "run_cloud_maintenance_v2(integer)",
  deletion: "claim_deletion_maintenance_v2(text,integer)",
  ownerExport: "claim_owner_member_export_v2(text,integer)",
} as const satisfies Readonly<Record<CloudRuntimeLoginKind, string>>;

const representativeDeniedRoutineByKind = {
  portal: "lock_active_device_key(uuid,integer)",
  bridge: "current_member_id()",
  retention: "current_member_id()",
  deletion: "claim_owner_member_export_v2(text,integer)",
  ownerExport: "claim_deletion_maintenance_v2(text,integer)",
} as const satisfies Readonly<Record<CloudRuntimeLoginKind, string>>;

export class CloudLiveVerificationError extends Error {
  constructor(
    readonly code: string,
    options: ErrorOptions = {},
  ) {
    super(code, options);
    this.name = "CloudLiveVerificationError";
  }
}

class RollbackSignal extends Error {
  constructor() {
    super("cloud_live_verification_rollback");
    this.name = "RollbackSignal";
  }
}

export interface CloudLiveVerificationConfig {
  readonly environment: CloudDeploymentEnvironment;
  readonly adminUrl: string;
  readonly runtimeUrls: Readonly<Record<CloudRuntimeLoginKind, string>>;
}

export interface CloudLiveVerificationSummary {
  readonly environment: CloudDeploymentEnvironment;
  readonly migrationVersions: readonly number[];
  readonly runtimeLogins: readonly string[];
  readonly checks: readonly [
    "migration-ledger",
    "catalog-authority",
    "rollback-isolation",
    "runtime-logins",
    "portal-context-reset",
  ];
}

interface RoleRow {
  readonly rolname: string;
  readonly rolcanlogin: boolean;
  readonly rolinherit: boolean;
  readonly rolsuper: boolean;
  readonly rolcreatedb: boolean;
  readonly rolcreaterole: boolean;
  readonly rolreplication: boolean;
  readonly rolbypassrls: boolean;
  readonly rolconnlimit: number;
  readonly rolvalidforever: boolean;
  readonly rolconfig: readonly string[] | null;
}

export interface MembershipRow {
  readonly granted_role: string;
  readonly recipient_role: string;
  readonly grantor_oid: number;
  readonly grantor_role: string;
  readonly grantor_rolsuper: boolean;
  readonly admin_option: boolean;
  readonly inherit_option: boolean;
  readonly set_option: boolean;
}

export interface RoleMembershipGrantor {
  readonly role_oid: number;
  readonly role_name: string;
  readonly is_superuser: boolean;
}

interface ApplicationTableRow {
  readonly schema_name: string;
  readonly table_name: string;
}

interface ApplicationSequenceRow {
  readonly schema_name: string;
  readonly sequence_name: string;
}

interface ApplicationPolicyRow {
  readonly table_identity: string;
  readonly policy_name: string;
  readonly permissive: string;
  readonly command: string;
  readonly roles: readonly string[];
  readonly predicate: string | null;
  readonly with_check: string | null;
}

interface ExpectedApplicationPolicy {
  readonly tableIdentity: string;
  readonly policyName: string;
  readonly command: string;
  readonly roles: readonly string[];
  readonly predicate: string;
  readonly withCheck: string | null;
}

function fail(code: string, cause?: unknown): never {
  throw new CloudLiveVerificationError(code, cause === undefined ? {} : { cause });
}

function requireEnvironmentValue(
  environment: Readonly<Record<string, string | undefined>>,
  name: string,
): string {
  const value = environment[name];
  if (!value) fail(`missing_${name.toLowerCase()}`);
  return value;
}

export function loadCloudLiveVerificationConfig(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): CloudLiveVerificationConfig {
  const deploymentEnvironment = environment.CLOUD_DEPLOYMENT_ENVIRONMENT;
  if (deploymentEnvironment !== "preview" && deploymentEnvironment !== "production") {
    fail("invalid_cloud_deployment_environment");
  }
  const projectUrl = requireEnvironmentValue(environment, "CLOUD_SUPABASE_PROJECT_URL");
  const adminUrl = requireEnvironmentValue(environment, "CLOUD_DATABASE_URL_ADMIN");
  let projectRef: string;
  try {
    projectRef = parseSupabaseProjectOrigin(projectUrl).projectRef;
    parseSupabaseAdminDatabaseUrl({ url: adminUrl, expectedProjectRef: projectRef });
  } catch (error) {
    if (error instanceof CloudDatabaseUrlContractError) fail(error.code);
    fail("invalid_postgres_url");
  }

  const runtimeEndpoints = new Set<string>();
  const runtimeEntries = CloudRuntimeLoginKinds.map((kind) => {
    const variable = runtimeUrlVariableByKind[kind];
    const url = requireEnvironmentValue(environment, variable);
    try {
      parseSupabaseRuntimeDatabaseUrl({
        url,
        environment: deploymentEnvironment,
        kind,
        expectedProjectRef: projectRef,
      });
    } catch (error) {
      if (error instanceof CloudDatabaseUrlContractError) fail(error.code);
      fail("invalid_postgres_url");
    }
    const parsed = new URL(url);
    runtimeEndpoints.add(`${parsed.hostname}:${parsed.port}${parsed.pathname}`);
    return [kind, url] as const;
  });
  if (runtimeEndpoints.size !== 1) fail("supabase_runtime_endpoint_mismatch");
  return {
    environment: deploymentEnvironment,
    adminUrl,
    runtimeUrls: Object.fromEntries(runtimeEntries) as unknown as Readonly<
      Record<CloudRuntimeLoginKind, string>
    >,
  };
}

export async function runRollbackOnly<TTransaction>(
  begin: (callback: (transaction: TTransaction) => Promise<never>) => Promise<unknown>,
  operation: (transaction: TTransaction) => Promise<void>,
): Promise<void> {
  const signal = new RollbackSignal();
  try {
    await begin(async (transaction) => {
      await operation(transaction);
      throw signal;
    });
  } catch (error) {
    if (error === signal) return;
    throw error;
  }
  fail("rollback_only_transaction_returned");
}

function assertIdentifier(value: string): string {
  if (!safeIdentifier.test(value)) fail("unsafe_internal_identifier");
  return value;
}

function roleListSql(values: readonly string[]): string {
  return values.map((value) => `'${assertIdentifier(value)}'`).join(",");
}

function compareCatalogText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function expectedProtectedRoleMemberships(
  environment: CloudDeploymentEnvironment,
  administrator: RoleMembershipGrantor,
  providerCreatorGrantor?: RoleMembershipGrantor,
): readonly MembershipRow[] {
  const names = cloudEnvironmentNames(environment);
  const specs = cloudRuntimeLoginSpecs(environment);
  const groupRoles = [
    names.schemaOwnerRole,
    names.migrationRole,
    names.portalRole,
    names.bridgeRole,
    names.retentionRole,
    names.deletionMaintenanceRole,
    names.ownerExportRole,
  ];
  if (
    !administrator.is_superuser &&
    (providerCreatorGrantor === undefined ||
      providerCreatorGrantor.role_oid !== 10 ||
      !providerCreatorGrantor.is_superuser)
  ) {
    throw new Error("hosted_provider_creator_grantor_invalid");
  }
  const hostedProviderGrantor = providerCreatorGrantor ?? administrator;
  const grantorFields = (grantor: RoleMembershipGrantor) => ({
    grantor_oid: grantor.role_oid,
    grantor_role: grantor.role_name,
    grantor_rolsuper: grantor.is_superuser,
  });
  const hostedCreatorMemberships: readonly MembershipRow[] = administrator.is_superuser
    ? []
    : [
        ...groupRoles.flatMap((grantedRole) => [
          {
            granted_role: grantedRole,
            recipient_role: administrator.role_name,
            ...grantorFields(hostedProviderGrantor),
            admin_option: true,
            inherit_option: false,
            set_option: false,
          },
          {
            granted_role: grantedRole,
            recipient_role: administrator.role_name,
            ...grantorFields(administrator),
            admin_option: false,
            inherit_option: false,
            set_option: true,
          },
        ]),
        ...specs.map((spec) => ({
          granted_role: spec.loginRole,
          recipient_role: administrator.role_name,
          ...grantorFields(hostedProviderGrantor),
          admin_option: true,
          inherit_option: false,
          set_option: false,
        })),
      ];
  return [
    {
      granted_role: names.schemaOwnerRole,
      recipient_role: names.migrationRole,
      ...grantorFields(administrator),
      admin_option: false,
      inherit_option: true,
      set_option: true,
    },
    ...specs.map((spec) => ({
      granted_role: spec.groupRole,
      recipient_role: spec.loginRole,
      ...grantorFields(administrator),
      admin_option: false,
      inherit_option: false,
      set_option: true,
    })),
    ...hostedCreatorMemberships,
  ].sort((left, right) => {
    const roleOrder = compareCatalogText(
      `${left.granted_role}\u0000${left.recipient_role}`,
      `${right.granted_role}\u0000${right.recipient_role}`,
    );
    return roleOrder !== 0
      ? roleOrder
      : left.grantor_oid - right.grantor_oid ||
          compareCatalogText(left.grantor_role, right.grantor_role);
  });
}

async function queryRows<T extends object>(
  executor: SqlExecutor,
  query: string,
  parameters: readonly unknown[] = [],
): Promise<readonly T[]> {
  return executor.unsafe(query, parameters as never) as unknown as Promise<readonly T[]>;
}

async function queryOne<T extends object>(
  executor: SqlExecutor,
  query: string,
  parameters: readonly unknown[] = [],
): Promise<T> {
  const rows = await queryRows<T>(executor, query, parameters);
  const row = rows[0];
  if (row === undefined) fail("verification_query_returned_no_row");
  return row;
}

async function snapshotApplicationTableCounts(
  transaction: postgres.TransactionSql,
  environment: CloudDeploymentEnvironment,
): Promise<Readonly<Record<string, number>>> {
  const names = cloudEnvironmentNames(environment);
  const tables = await queryRows<ApplicationTableRow>(
    transaction,
    `select namespace.nspname::text as schema_name, relation.relname::text as table_name
      from pg_catalog.pg_class relation
      join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
      where namespace.nspname in ($1, $2)
        and relation.relkind in ('r', 'p')
      order by namespace.nspname, relation.relname`,
    [names.controlSchema, names.privateSchema],
  );
  if (tables.length === 0) fail("application_table_catalog_empty");
  const counts: Record<string, number> = {};
  for (const table of tables) {
    const schemaName = assertIdentifier(table.schema_name);
    const tableName = assertIdentifier(table.table_name);
    const row = await queryOne<{ count: number }>(
      transaction,
      `select count(*)::integer as count from ${schemaName}.${tableName}`,
    );
    counts[`${schemaName}.${tableName}`] = row.count;
  }
  return counts;
}

async function snapshotApplicationSequenceStates(
  transaction: postgres.TransactionSql,
  environment: CloudDeploymentEnvironment,
): Promise<Readonly<Record<string, string>>> {
  const names = cloudEnvironmentNames(environment);
  const sequences = await queryRows<ApplicationSequenceRow>(
    transaction,
    `select namespace.nspname::text as schema_name, relation.relname::text as sequence_name
      from pg_catalog.pg_class relation
      join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
      where namespace.nspname in ($1, $2) and relation.relkind = 'S'
      order by namespace.nspname, relation.relname`,
    [names.controlSchema, names.privateSchema],
  );
  const states: Record<string, string> = {};
  for (const sequence of sequences) {
    const schemaName = assertIdentifier(sequence.schema_name);
    const sequenceName = assertIdentifier(sequence.sequence_name);
    const state = await queryOne<{ last_value: string; is_called: boolean }>(
      transaction,
      `select last_value::text as last_value, is_called from ${schemaName}.${sequenceName}`,
    );
    states[`${schemaName}.${sequenceName}`] = `${state.last_value}:${String(state.is_called)}`;
  }
  return states;
}

async function assertUnfilteredAdministratorSession(
  transaction: postgres.TransactionSql,
): Promise<void> {
  const authority = await queryOne<{
    current_user: string;
    session_user: string;
    rolsuper: boolean;
    rolbypassrls: boolean;
  }>(
    transaction,
    `select current_user::text as current_user, session_user::text as session_user,
      role.rolsuper, role.rolbypassrls
    from pg_catalog.pg_roles role
    where role.rolname = current_user`,
  );
  if (
    authority.current_user !== authority.session_user ||
    (!authority.rolsuper && !authority.rolbypassrls)
  ) {
    fail("administrator_cannot_take_unfiltered_table_snapshot");
  }
}

export function applicationTableCountSnapshotsMatch<T extends string | number>(
  before: Readonly<Record<string, T>>,
  after: Readonly<Record<string, T>>,
): boolean {
  const beforeKeys = Object.keys(before).sort();
  const afterKeys = Object.keys(after).sort();
  return (
    beforeKeys.length === afterKeys.length &&
    beforeKeys.every((key, index) => key === afterKeys[index] && before[key] === after[key])
  );
}

async function assertAndDisableMemberFixtureAuditTrigger(
  transaction: postgres.TransactionSql,
  environment: CloudDeploymentEnvironment,
): Promise<void> {
  const names = cloudEnvironmentNames(environment);
  const triggers = await queryRows<{
    trigger_name: string;
    trigger_enabled: string;
    trigger_type: number;
    function_oid: string;
    expected_function_oid: string | null;
    function_schema: string;
    function_name: string;
    argument_hex: string;
  }>(
    transaction,
    `select trigger.tgname::text as trigger_name, trigger.tgenabled::text as trigger_enabled,
      trigger.tgtype::integer as trigger_type, trigger.tgfoid::text as function_oid,
      pg_catalog.to_regprocedure($2)::oid::text as expected_function_oid,
      routine_namespace.nspname::text as function_schema,
      routine.proname::text as function_name,
      pg_catalog.encode(trigger.tgargs, 'hex') as argument_hex
    from pg_catalog.pg_trigger trigger
    join pg_catalog.pg_class relation on relation.oid = trigger.tgrelid
    join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
    join pg_catalog.pg_proc routine on routine.oid = trigger.tgfoid
    join pg_catalog.pg_namespace routine_namespace on routine_namespace.oid = routine.pronamespace
    where namespace.nspname = $1 and relation.relname = 'members'
      and trigger.tgname = 'members_control_change' and not trigger.tgisinternal`,
    [names.controlSchema, `${names.privateSchema}.record_control_change_v2()`],
  );
  const trigger = triggers[0];
  if (
    triggers.length !== 1 ||
    trigger?.trigger_name !== "members_control_change" ||
    trigger.trigger_enabled !== "O" ||
    trigger.trigger_type !== 21 ||
    trigger.function_oid !== trigger.expected_function_oid ||
    trigger.function_schema !== names.privateSchema ||
    trigger.function_name !== "record_control_change_v2" ||
    trigger.argument_hex !== "6d656d62657200"
  ) {
    fail("member_fixture_audit_trigger_contract_changed");
  }
  const sequenceBackedDefaults = await queryOne<{ count: number }>(
    transaction,
    `select count(*)::integer as count
    from pg_catalog.pg_attribute attribute
    join pg_catalog.pg_class relation on relation.oid = attribute.attrelid
    join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
    left join pg_catalog.pg_attrdef default_value
      on default_value.adrelid = relation.oid and default_value.adnum = attribute.attnum
    where namespace.nspname in ($1, $2)
      and relation.relname in ('members', 'member_profiles', 'member_settings', 'identity_mappings')
      and attribute.attnum > 0 and not attribute.attisdropped
      and (
        attribute.attidentity <> '' or
        pg_catalog.pg_get_expr(default_value.adbin, default_value.adrelid) like '%nextval(%'
      )`,
    [names.controlSchema, names.privateSchema],
  );
  if (sequenceBackedDefaults.count !== 0) fail("fixture_table_sequence_default_found");
  await queryRows(
    transaction,
    `alter table ${assertIdentifier(names.controlSchema)}.members disable trigger members_control_change`,
  );
}

async function enableMemberFixtureAuditTrigger(
  transaction: postgres.TransactionSql,
  environment: CloudDeploymentEnvironment,
): Promise<void> {
  const names = cloudEnvironmentNames(environment);
  await queryRows(
    transaction,
    `alter table ${assertIdentifier(names.controlSchema)}.members enable trigger members_control_change`,
  );
}

export async function loadMaterializedLiveCatalogMatrix(
  environment: CloudDeploymentEnvironment,
): Promise<string> {
  const source = await readFile(permissionMatrixPath, "utf8");
  const start = source.indexOf("do $test$");
  const end = source.indexOf(permissionMatrixMutationBoundary, start);
  if (start < 0 || end < 0 || end <= start) fail("permission_matrix_boundary_missing");
  const readOnlySource = source.slice(start, end).trim();
  if (
    /^\s*(?:insert|update|delete|merge|truncate|copy|alter|drop|create)\b/imu.test(readOnlySource)
  ) {
    fail("permission_matrix_catalog_prefix_is_mutating");
  }
  const materialized = materializeCloudSql(readOnlySource, environment);
  assertCloudSqlEnvironmentIsolation(materialized, environment);
  return materialized;
}

function createClient(url: string, applicationName: string): PostgresClient {
  return postgres(url, {
    max: 1,
    prepare: false,
    idle_timeout: 5,
    connect_timeout: 10,
    connection: { application_name: applicationName },
    // The shared URL contract rejects ambiguous TLS query parameters; this explicit option keeps
    // certificate verification enabled even if postgres.js option precedence changes.
    ssl: { rejectUnauthorized: true },
    onnotice: () => undefined,
  });
}

async function beginRollback(
  client: PostgresClient,
  operation: (transaction: postgres.TransactionSql) => Promise<void>,
): Promise<void> {
  await runRollbackOnly<postgres.TransactionSql>(
    (callback) => client.begin((transaction) => callback(transaction)),
    operation,
  );
}

async function verifyRuntimeRole(
  client: PostgresClient,
  environment: CloudDeploymentEnvironment,
  kind: CloudRuntimeLoginKind,
): Promise<void> {
  const names = cloudEnvironmentNames(environment);
  const spec = cloudRuntimeLoginSpecs(environment).find((candidate) => candidate.kind === kind);
  if (spec === undefined) fail("runtime_login_spec_missing");

  const session = await queryOne<{
    session_user: string;
    inherited_private_usage: boolean;
  }>(
    client,
    `select session_user::text as session_user,
      pg_catalog.has_schema_privilege(session_user, '${assertIdentifier(names.privateSchema)}', 'USAGE')
        as inherited_private_usage`,
  );
  if (session.session_user !== spec.loginRole || session.inherited_private_usage) {
    fail(`runtime_login_boundary_failed_${kind}`);
  }

  await beginRollback(client, async (transaction) => {
    await queryRows(transaction, `set local role ${assertIdentifier(spec.groupRole)}`);
    const allowedRoutine = `${names.privateSchema}.${representativeAllowedRoutineByKind[kind]}`;
    const deniedRoutine = `${names.privateSchema}.${representativeDeniedRoutineByKind[kind]}`;
    const row = await queryOne<{
      current_user: string;
      session_user: string;
      control_usage: boolean;
      private_usage: boolean;
      broad_table_select: boolean;
      allowed_routine: boolean;
      denied_routine: boolean;
    }>(
      transaction,
      `select current_user::text as current_user, session_user::text as session_user,
        pg_catalog.has_schema_privilege(current_user, '${assertIdentifier(names.controlSchema)}', 'USAGE') as control_usage,
        pg_catalog.has_schema_privilege(current_user, '${assertIdentifier(names.privateSchema)}', 'USAGE') as private_usage,
        pg_catalog.has_table_privilege(current_user, (
          select relation.oid from pg_catalog.pg_class relation
          join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
          where namespace.nspname = '${assertIdentifier(names.controlSchema)}'
            and relation.relname = 'members'
        ), 'SELECT') as broad_table_select,
        pg_catalog.has_function_privilege(current_user, '${allowedRoutine}', 'EXECUTE') as allowed_routine,
        pg_catalog.has_function_privilege(current_user, '${deniedRoutine}', 'EXECUTE') as denied_routine`,
    );
    const expectedControlUsage = kind === "portal";
    if (
      row.current_user !== spec.groupRole ||
      row.session_user !== spec.loginRole ||
      row.control_usage !== expectedControlUsage ||
      !row.private_usage ||
      row.broad_table_select ||
      !row.allowed_routine ||
      row.denied_routine
    ) {
      fail(`runtime_role_authority_failed_${kind}`);
    }
  });
}

async function verifyPortalContextReset(
  client: PostgresClient,
  environment: CloudDeploymentEnvironment,
): Promise<void> {
  const names = cloudEnvironmentNames(environment);
  const memberId = randomUUID();
  await beginRollback(client, async (transaction) => {
    await queryRows(transaction, `set local role ${assertIdentifier(names.portalRole)}`);
    const before = await queryOne<{ member_id: string | null }>(
      transaction,
      `select ${assertIdentifier(names.privateSchema)}.current_member_id()::text as member_id`,
    );
    if (before.member_id !== null) fail("portal_context_present_before_set");
    await queryRows(
      transaction,
      `select ${assertIdentifier(names.privateSchema)}.set_member_context($1::uuid)`,
      [memberId],
    );
    const during = await queryOne<{ member_id: string | null }>(
      transaction,
      `select ${assertIdentifier(names.privateSchema)}.current_member_id()::text as member_id`,
    );
    if (during.member_id !== memberId) fail("portal_context_set_failed");
  });
  await beginRollback(client, async (transaction) => {
    await queryRows(transaction, `set local role ${assertIdentifier(names.portalRole)}`);
    const after = await queryOne<{ member_id: string | null }>(
      transaction,
      `select ${assertIdentifier(names.privateSchema)}.current_member_id()::text as member_id`,
    );
    if (after.member_id !== null) fail("portal_context_crossed_transaction");
  });
}

async function verifyRoleCatalog(
  transaction: postgres.TransactionSql,
  environment: CloudDeploymentEnvironment,
): Promise<void> {
  const names = cloudEnvironmentNames(environment);
  const runtimeGroupRoles = [
    names.portalRole,
    names.bridgeRole,
    names.retentionRole,
    names.deletionMaintenanceRole,
    names.ownerExportRole,
  ];
  const groupRoles = [names.schemaOwnerRole, names.migrationRole, ...runtimeGroupRoles];
  const specs = cloudRuntimeLoginSpecs(environment);
  const loginRoles = specs.map((spec) => spec.loginRole);
  const protectedRoles = [...groupRoles, ...loginRoles];
  const administrator = await queryOne<{
    role_oid: number;
    role_name: string;
    session_role: string;
    is_superuser: boolean;
    can_create_roles: boolean;
    bypasses_rls: boolean;
  }>(
    transaction,
    `select role.oid::integer as role_oid, current_user::text as role_name,
      session_user::text as session_role, role.rolsuper as is_superuser,
      role.rolcreaterole as can_create_roles, role.rolbypassrls as bypasses_rls
    from pg_catalog.pg_roles role where role.rolname = current_user`,
  );
  if (
    administrator.role_name !== administrator.session_role ||
    (!administrator.is_superuser &&
      (administrator.role_name !== "postgres" ||
        !administrator.can_create_roles ||
        !administrator.bypasses_rls))
  ) {
    fail("administrator_role_contract_invalid");
  }
  let providerCreatorGrantor: RoleMembershipGrantor | undefined;
  if (!administrator.is_superuser) {
    const grantors = await queryRows<RoleMembershipGrantor>(
      transaction,
      `select oid::integer as role_oid, rolname::text as role_name,
        rolsuper as is_superuser
      from pg_catalog.pg_roles where oid = 10`,
    );
    const [grantor] = grantors;
    if (grantors.length !== 1 || grantor === undefined || !grantor.is_superuser) {
      fail("administrator_role_contract_invalid");
    }
    providerCreatorGrantor = grantor;
  }
  const roles = await queryRows<RoleRow>(
    transaction,
    `select rolname, rolcanlogin, rolinherit, rolsuper, rolcreatedb, rolcreaterole,
      rolreplication, rolbypassrls, rolconnlimit,
      rolvaliduntil is not distinct from 'infinity'::timestamptz as rolvalidforever, rolconfig
    from pg_catalog.pg_roles
    where rolname in (${roleListSql([...groupRoles, ...loginRoles])})`,
  );
  if (roles.length !== groupRoles.length + loginRoles.length) fail("cloud_role_count_mismatch");
  for (const row of roles) {
    if (
      row.rolsuper ||
      row.rolcreatedb ||
      row.rolcreaterole ||
      row.rolreplication ||
      row.rolbypassrls ||
      row.rolconfig?.length !== 1 ||
      row.rolconfig[0] !== "search_path=pg_catalog"
    ) {
      fail("cloud_role_attributes_invalid");
    }
    if (loginRoles.includes(row.rolname)) {
      if (!row.rolcanlogin || row.rolinherit || row.rolconnlimit !== 10 || !row.rolvalidforever) {
        fail("runtime_login_attributes_invalid");
      }
    } else if (row.rolcanlogin) {
      fail("cloud_group_role_can_login");
    }
  }

  const memberships = await queryRows<MembershipRow>(
    transaction,
    `select granted.rolname as granted_role, recipient.rolname as recipient_role,
      grantor.oid::integer as grantor_oid, grantor.rolname as grantor_role,
      grantor.rolsuper as grantor_rolsuper,
      membership.admin_option, membership.inherit_option, membership.set_option
    from pg_catalog.pg_auth_members membership
    join pg_catalog.pg_roles granted on granted.oid = membership.roleid
    join pg_catalog.pg_roles recipient on recipient.oid = membership.member
    join pg_catalog.pg_roles grantor on grantor.oid = membership.grantor
    where granted.rolname in (${roleListSql(protectedRoles)})
      or recipient.rolname in (${roleListSql(protectedRoles)})
    order by granted.rolname, recipient.rolname, grantor.oid, grantor.rolname`,
  );
  const expectedMemberships = expectedProtectedRoleMemberships(
    environment,
    administrator,
    providerCreatorGrantor,
  );
  if (
    memberships.length !== expectedMemberships.length ||
    expectedMemberships.some((expected, index) => {
      const actual = memberships[index];
      return (
        actual === undefined ||
        actual.granted_role !== expected.granted_role ||
        actual.recipient_role !== expected.recipient_role ||
        actual.grantor_oid !== expected.grantor_oid ||
        actual.grantor_role !== expected.grantor_role ||
        actual.grantor_rolsuper !== expected.grantor_rolsuper ||
        actual.admin_option !== expected.admin_option ||
        actual.inherit_option !== expected.inherit_option ||
        actual.set_option !== expected.set_option
      );
    })
  ) {
    fail("protected_application_role_graph_mismatch");
  }

  const supabaseManagedRoles = ["anon", "authenticated", "service_role"];
  const managedRoleMemberships = await queryOne<{ count: number }>(
    transaction,
    `select count(*)::integer as count
    from pg_catalog.pg_auth_members membership
    join pg_catalog.pg_roles recipient on recipient.oid = membership.member
    where recipient.rolname in (${roleListSql(supabaseManagedRoles)})`,
  );
  // Runtime-login membership is proven exactly above. Reject every role granted to a Supabase
  // managed principal as well; together these graph checks make the direct ACL scan below an
  // effective-authority proof, including predefined broad roles such as pg_read_all_data and
  // grants on default ACLs that would otherwise become effective through membership.
  if (managedRoleMemberships.count !== 0) {
    fail("managed_principal_application_authority_found");
  }

  const directAclPrincipals = [...loginRoles, ...supabaseManagedRoles];
  const managedPrincipalPrivileges = await queryOne<{ count: number }>(
    transaction,
    `with managed_principals as (
      select role.oid from pg_catalog.pg_roles role
        where role.rolname in (${roleListSql(directAclPrincipals)})
      union all select 0::oid
    )
    select count(*)::integer as count from (
      select 'schema'::text as object_kind, principal.oid, acl.privilege_type
      from pg_catalog.pg_namespace namespace
      cross join lateral pg_catalog.aclexplode(
        coalesce(namespace.nspacl, pg_catalog.acldefault('n', namespace.nspowner))
      ) acl
      join managed_principals principal on principal.oid = acl.grantee
      where namespace.nspname in (
        '${assertIdentifier(names.controlSchema)}', '${assertIdentifier(names.privateSchema)}'
      )
      union all
      select 'table'::text as object_kind, principal.oid, acl.privilege_type
      from pg_catalog.pg_class relation
      join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
      cross join lateral pg_catalog.aclexplode(
        coalesce(relation.relacl, pg_catalog.acldefault('r', relation.relowner))
      ) acl
      join managed_principals principal on principal.oid = acl.grantee
      where namespace.nspname in (
        '${assertIdentifier(names.controlSchema)}', '${assertIdentifier(names.privateSchema)}'
      ) and relation.relkind in ('r', 'p', 'v', 'm', 'f')
      union all
      select 'column'::text as object_kind, principal.oid, acl.privilege_type
      from pg_catalog.pg_attribute attribute
      join pg_catalog.pg_class relation on relation.oid = attribute.attrelid
      join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
      cross join lateral pg_catalog.aclexplode(attribute.attacl) acl
      join managed_principals principal on principal.oid = acl.grantee
      where attribute.attnum > 0 and not attribute.attisdropped
        and namespace.nspname in (
          '${assertIdentifier(names.controlSchema)}', '${assertIdentifier(names.privateSchema)}'
        )
      union all
      select 'sequence'::text as object_kind, principal.oid, acl.privilege_type
      from pg_catalog.pg_class relation
      join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
      cross join lateral pg_catalog.aclexplode(
        coalesce(relation.relacl, pg_catalog.acldefault('S', relation.relowner))
      ) acl
      join managed_principals principal on principal.oid = acl.grantee
      where namespace.nspname in (
        '${assertIdentifier(names.controlSchema)}', '${assertIdentifier(names.privateSchema)}'
      ) and relation.relkind = 'S'
      union all
      select 'routine'::text as object_kind, principal.oid, acl.privilege_type
      from pg_catalog.pg_proc routine
      join pg_catalog.pg_namespace namespace on namespace.oid = routine.pronamespace
      cross join lateral pg_catalog.aclexplode(
        coalesce(routine.proacl, pg_catalog.acldefault('f', routine.proowner))
      ) acl
      join managed_principals principal on principal.oid = acl.grantee
      where namespace.nspname in (
        '${assertIdentifier(names.controlSchema)}', '${assertIdentifier(names.privateSchema)}'
      )
      union all
      select 'default_acl'::text as object_kind, principal.oid, acl.privilege_type
      from pg_catalog.pg_roles default_owner
      join pg_catalog.pg_default_acl defaults on defaults.defaclrole = default_owner.oid
      cross join lateral pg_catalog.aclexplode(defaults.defaclacl) acl
      join managed_principals principal on principal.oid = acl.grantee
      where default_owner.rolname = '${assertIdentifier(names.schemaOwnerRole)}'
        and (defaults.defaclnamespace = 0 or defaults.defaclnamespace in (
          '${assertIdentifier(names.controlSchema)}'::regnamespace,
          '${assertIdentifier(names.privateSchema)}'::regnamespace
        ))
      union all
      select 'type'::text as object_kind, principal.oid, acl.privilege_type
      from pg_catalog.pg_type type
      join pg_catalog.pg_namespace namespace on namespace.oid = type.typnamespace
      -- PostgreSQL derives array-type privileges from the element type. Reading a raw NULL array
      -- typacl through acldefault('T', ...) would invent a PUBLIC USAGE grant that is not effective.
      join pg_catalog.pg_type privilege_source on privilege_source.oid = case
        when type.typelem <> 0 then type.typelem else type.oid
      end
      cross join lateral pg_catalog.aclexplode(
        coalesce(
          privilege_source.typacl,
          pg_catalog.acldefault('T', privilege_source.typowner)
        )
      ) acl
      join managed_principals principal on principal.oid = acl.grantee
      where namespace.nspname in (
        '${assertIdentifier(names.controlSchema)}', '${assertIdentifier(names.privateSchema)}'
      )
    ) privilege`,
  );
  if (managedPrincipalPrivileges.count !== 0) {
    fail("managed_principal_application_authority_found");
  }
  // Table, column, and routine authority for these roles is intentionally allowlisted by the
  // materialized permission matrix. These object classes are never allowlisted: runtime groups
  // may use the application schemas, but cannot create in them, consume sequences or types, or
  // receive latent authority from the schema owner's global/per-schema defaults.
  const forbiddenRuntimeGroupPrivileges = await queryOne<{ count: number }>(
    transaction,
    `with runtime_groups as (
      select role.oid from pg_catalog.pg_roles role
      where role.rolname in (${roleListSql(runtimeGroupRoles)})
    )
    select count(*)::integer as count from (
      select acl.grantee
      from pg_catalog.pg_namespace namespace
      cross join lateral pg_catalog.aclexplode(
        coalesce(namespace.nspacl, pg_catalog.acldefault('n', namespace.nspowner))
      ) acl
      join runtime_groups runtime_group on runtime_group.oid = acl.grantee
      where namespace.nspname in (
        '${assertIdentifier(names.controlSchema)}', '${assertIdentifier(names.privateSchema)}'
      ) and acl.privilege_type = 'CREATE'
      union all
      select acl.grantee
      from pg_catalog.pg_class relation
      join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
      cross join lateral pg_catalog.aclexplode(
        coalesce(relation.relacl, pg_catalog.acldefault('S', relation.relowner))
      ) acl
      join runtime_groups runtime_group on runtime_group.oid = acl.grantee
      where namespace.nspname in (
        '${assertIdentifier(names.controlSchema)}', '${assertIdentifier(names.privateSchema)}'
      ) and relation.relkind = 'S'
      union all
      select acl.grantee
      from pg_catalog.pg_type type
      join pg_catalog.pg_namespace namespace on namespace.oid = type.typnamespace
      join pg_catalog.pg_type privilege_source on privilege_source.oid = case
        when type.typelem <> 0 then type.typelem else type.oid
      end
      cross join lateral pg_catalog.aclexplode(
        coalesce(
          privilege_source.typacl,
          pg_catalog.acldefault('T', privilege_source.typowner)
        )
      ) acl
      join runtime_groups runtime_group on runtime_group.oid = acl.grantee
      where namespace.nspname in (
        '${assertIdentifier(names.controlSchema)}', '${assertIdentifier(names.privateSchema)}'
      )
      union all
      select acl.grantee
      from pg_catalog.pg_roles default_owner
      join pg_catalog.pg_default_acl defaults on defaults.defaclrole = default_owner.oid
      cross join lateral pg_catalog.aclexplode(defaults.defaclacl) acl
      join runtime_groups runtime_group on runtime_group.oid = acl.grantee
      where default_owner.rolname = '${assertIdentifier(names.schemaOwnerRole)}'
        and (defaults.defaclnamespace = 0 or defaults.defaclnamespace in (
          '${assertIdentifier(names.controlSchema)}'::regnamespace,
          '${assertIdentifier(names.privateSchema)}'::regnamespace
        ))
    ) forbidden_privilege`,
  );
  if (forbiddenRuntimeGroupPrivileges.count !== 0) {
    fail("runtime_group_forbidden_authority_found");
  }
  const globalTypeDefault = await queryOne<{
    row_count: number;
    public_usage_count: number;
  }>(
    transaction,
    `select count(distinct defaults.oid)::integer as row_count,
      count(*) filter (
        where acl.grantee = 0 and acl.privilege_type = 'USAGE'
      )::integer as public_usage_count
    from pg_catalog.pg_roles owner
    left join pg_catalog.pg_default_acl defaults
      on defaults.defaclrole = owner.oid
      and defaults.defaclnamespace = 0
      and defaults.defaclobjtype = 'T'
    left join lateral pg_catalog.aclexplode(defaults.defaclacl) acl on true
    where owner.rolname = $1`,
    [names.schemaOwnerRole],
  );
  if (globalTypeDefault.row_count !== 1 || globalTypeDefault.public_usage_count !== 0) {
    fail("schema_owner_global_type_default_acl_missing");
  }
}

async function verifyApplicationObjectOwnership(
  transaction: postgres.TransactionSql,
  environment: CloudDeploymentEnvironment,
): Promise<void> {
  const names = cloudEnvironmentNames(environment);
  const schemaOwnership = await queryRows<{ schema_name: string; owner_name: string }>(
    transaction,
    `select namespace.nspname::text as schema_name, owner.rolname::text as owner_name
      from pg_catalog.pg_namespace namespace
      join pg_catalog.pg_roles owner on owner.oid = namespace.nspowner
      where namespace.nspname in ($1, $2)
      order by namespace.nspname`,
    [names.controlSchema, names.privateSchema],
  );
  if (
    schemaOwnership.length !== 2 ||
    schemaOwnership.some((schema) => schema.owner_name !== names.schemaOwnerRole)
  ) {
    fail("application_schema_ownership_mismatch");
  }
  const objectOwnership = await queryRows<{
    object_kind: string;
    object_identity: string;
    owner_name: string;
  }>(
    transaction,
    `select 'relation'::text as object_kind,
        namespace.nspname || '.' || relation.relname as object_identity,
        owner.rolname::text as owner_name
      from pg_catalog.pg_class relation
      join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
      join pg_catalog.pg_roles owner on owner.oid = relation.relowner
      where namespace.nspname in ($1, $2)
      union all
      select 'routine'::text as object_kind,
        namespace.nspname || '.' || routine.proname || '(' ||
          pg_catalog.pg_get_function_identity_arguments(routine.oid) || ')' as object_identity,
        owner.rolname::text as owner_name
      from pg_catalog.pg_proc routine
      join pg_catalog.pg_namespace namespace on namespace.oid = routine.pronamespace
      join pg_catalog.pg_roles owner on owner.oid = routine.proowner
      where namespace.nspname in ($1, $2)
      union all
      select 'type'::text as object_kind,
        namespace.nspname || '.' || type.typname as object_identity,
        owner.rolname::text as owner_name
      from pg_catalog.pg_type type
      join pg_catalog.pg_namespace namespace on namespace.oid = type.typnamespace
      join pg_catalog.pg_roles owner on owner.oid = type.typowner
      where namespace.nspname in ($1, $2)
      order by object_kind, object_identity`,
    [names.controlSchema, names.privateSchema],
  );
  if (objectOwnership.length === 0) fail("application_object_catalog_empty");
  if (objectOwnership.some((object) => object.owner_name !== names.schemaOwnerRole)) {
    fail("application_object_ownership_mismatch");
  }
}

function normalizePolicyExpression(value: string | null): string | null {
  return value === null ? null : value.replace(/\s+/gu, " ").trim();
}

function expectedPortalPolicies(
  environment: CloudDeploymentEnvironment,
): readonly ExpectedApplicationPolicy[] {
  const names = cloudEnvironmentNames(environment);
  const memberPredicate = (column: string) =>
    `(${column} = ( SELECT ${names.privateSchema}.current_member_id() AS current_member_id))`;
  const selectPolicy = (
    tableName: string,
    policyName: string,
    predicate: string,
    schemaName = names.controlSchema,
  ): ExpectedApplicationPolicy => ({
    tableIdentity: `${schemaName}.${tableName}`,
    policyName,
    command: "SELECT",
    roles: [names.portalRole],
    predicate,
    withCheck: null,
  });
  return [
    selectPolicy("global_controls", "portal_global_controls_select", "true"),
    selectPolicy(
      "quota_profiles",
      "portal_active_quota_profiles_select",
      "(state = 'active'::text)",
    ),
    selectPolicy("members", "portal_member_self_select", memberPredicate("id")),
    selectPolicy("member_profiles", "portal_member_profiles_select", memberPredicate("member_id")),
    {
      ...selectPolicy(
        "member_profiles",
        "portal_member_profiles_update",
        memberPredicate("member_id"),
      ),
      command: "UPDATE",
      withCheck: memberPredicate("member_id"),
    },
    selectPolicy("member_settings", "portal_member_settings_select", memberPredicate("member_id")),
    {
      ...selectPolicy(
        "member_settings",
        "portal_member_settings_update",
        memberPredicate("member_id"),
      ),
      command: "UPDATE",
      withCheck: memberPredicate("member_id"),
    },
    selectPolicy(
      "public_processing_profiles",
      "portal_published_profiles_select",
      "(state = 'published'::text)",
    ),
    selectPolicy(
      "published_source_releases",
      "portal_published_releases_select",
      "(state = 'published'::text)",
    ),
    selectPolicy(
      "published_source_aliases",
      "portal_published_aliases_select",
      `(EXISTS ( SELECT 1 FROM ${names.controlSchema}.published_source_releases release ` +
        "WHERE ((release.id = published_source_aliases.release_id) AND " +
        "(release.state = 'published'::text))))",
    ),
    selectPolicy("station_status", "portal_station_status_select", "true"),
    selectPolicy("uploads", "portal_uploads_select", memberPredicate("member_id")),
    selectPolicy(
      "upload_manifests",
      "portal_upload_manifests_select",
      memberPredicate("member_id"),
    ),
    selectPolicy("jobs", "portal_jobs_select", memberPredicate("member_id")),
    selectPolicy("job_sources", "portal_job_sources_select", memberPredicate("member_id")),
    selectPolicy("job_events", "portal_job_events_select", memberPredicate("member_id")),
    selectPolicy("artifacts", "portal_artifacts_select", memberPredicate("member_id")),
    selectPolicy("memory_index", "portal_memory_index_select", memberPredicate("member_id")),
    selectPolicy(
      "deletion_requests",
      "portal_deletion_requests_select",
      memberPredicate("member_id"),
    ),
    selectPolicy(
      "member_quota_counters",
      "portal_member_quota_counter_select",
      memberPredicate("member_id"),
      names.privateSchema,
    ),
  ];
}

async function verifyExactRlsPolicyCatalog(
  transaction: postgres.TransactionSql,
  environment: CloudDeploymentEnvironment,
): Promise<void> {
  const names = cloudEnvironmentNames(environment);
  const tables = await queryRows<{
    table_identity: string;
    rls_enabled: boolean;
    rls_forced: boolean;
  }>(
    transaction,
    `select namespace.nspname || '.' || relation.relname as table_identity,
        relation.relrowsecurity as rls_enabled, relation.relforcerowsecurity as rls_forced
      from pg_catalog.pg_class relation
      join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
      where namespace.nspname in ($1, $2) and relation.relkind in ('r', 'p')
      order by namespace.nspname, relation.relname`,
    [names.controlSchema, names.privateSchema],
  );
  if (tables.length !== expectedOwnerRlsPolicyCount) {
    fail("application_rls_policy_catalog_mismatch");
  }
  if (tables.some((table) => !table.rls_enabled || !table.rls_forced)) {
    fail("application_table_rls_not_forced");
  }
  const policies = await queryRows<ApplicationPolicyRow>(
    transaction,
    `select policies.schemaname || '.' || policies.tablename as table_identity,
      policies.policyname::text as policy_name, policies.permissive::text as permissive,
      policies.cmd::text as command, policies.roles::text[] as roles,
      policies.qual::text as predicate, policies.with_check::text as with_check
    from pg_catalog.pg_policies policies
    where policies.schemaname in ($1, $2)
    order by policies.schemaname, policies.tablename, policies.policyname`,
    [names.controlSchema, names.privateSchema],
  );
  const ownerPolicies: readonly ExpectedApplicationPolicy[] = tables.map((table) => ({
    tableIdentity: table.table_identity,
    policyName: `${names.schemaOwnerRole}_all`,
    command: "ALL",
    roles: [names.schemaOwnerRole],
    predicate: "true",
    withCheck: "true",
  }));
  const portalPolicies = expectedPortalPolicies(environment);
  if (
    ownerPolicies.length !== expectedOwnerRlsPolicyCount ||
    portalPolicies.length !== expectedPortalRlsPolicyCount
  ) {
    fail("application_rls_policy_catalog_mismatch");
  }
  const expected = [...ownerPolicies, ...portalPolicies].sort((left, right) =>
    compareCatalogText(
      `${left.tableIdentity}\u0000${left.policyName}`,
      `${right.tableIdentity}\u0000${right.policyName}`,
    ),
  );
  if (
    policies.length !== expected.length ||
    expected.some((expectedPolicy, index) => {
      const actual = policies[index];
      return (
        actual === undefined ||
        actual.table_identity !== expectedPolicy.tableIdentity ||
        actual.policy_name !== expectedPolicy.policyName ||
        actual.permissive !== "PERMISSIVE" ||
        actual.command !== expectedPolicy.command ||
        actual.roles.length !== expectedPolicy.roles.length ||
        actual.roles.some((role, roleIndex) => role !== expectedPolicy.roles[roleIndex]) ||
        normalizePolicyExpression(actual.predicate) !== expectedPolicy.predicate ||
        normalizePolicyExpression(actual.with_check) !== expectedPolicy.withCheck
      );
    })
  ) {
    fail("application_rls_policy_catalog_mismatch");
  }
}

export async function verifyLiveCatalogAuthority(
  transaction: postgres.TransactionSql,
  environment: CloudDeploymentEnvironment,
): Promise<void> {
  await verifyRoleCatalog(transaction, environment);
  await verifyApplicationObjectOwnership(transaction, environment);
  await verifyExactRlsPolicyCatalog(transaction, environment);
}

export async function verifyLiveAdminRollbackMatrix(
  client: PostgresClient,
  environment: CloudDeploymentEnvironment,
): Promise<readonly number[]> {
  const names = cloudEnvironmentNames(environment);
  const manifest = await loadCloudMigrationManifest();
  const catalogMatrix = await loadMaterializedLiveCatalogMatrix(environment);
  const memberA = randomUUID();
  const memberB = randomUUID();
  const subjectA = `live-verifier-a-${randomUUID()}`;
  const subjectB = `live-verifier-b-${randomUUID()}`;
  let baselineTableCounts: Readonly<Record<string, number>> | undefined;
  let baselineSequenceStates: Readonly<Record<string, string>> | undefined;

  await beginRollback(client, async (transaction) => {
    await queryRows(transaction, `set local role ${assertIdentifier(names.schemaOwnerRole)}`);
    const ledger = await queryRows<{ version: number; filename: string; sha256: string }>(
      transaction,
      `select version, filename, sha256 from ${assertIdentifier(names.privateSchema)}.schema_migrations order by version`,
    );
    if (
      ledger.length !== manifest.entries.length ||
      manifest.entries.some((entry, index) => {
        const applied = ledger[index];
        return (
          applied === undefined ||
          applied.version !== entry.version ||
          applied.filename !== entry.filename ||
          applied.sha256 !== entry.sha256
        );
      })
    ) {
      fail("cloud_migration_ledger_mismatch");
    }
    const defaults = await queryOne<{
      intake_state: string;
      provider_spend_paused: boolean;
      active_provider_allowances: number;
    }>(
      transaction,
      `select controls.intake_state, controls.provider_spend_paused,
        (select count(*)::integer from ${assertIdentifier(names.controlSchema)}.quota_profiles quota
          where quota.state = 'active' and (
            quota.max_provider_jobs_per_day > 0 or quota.provider_token_limit > 0
            or quota.provider_budget_microusd > 0
          )) as active_provider_allowances
      from ${assertIdentifier(names.controlSchema)}.global_controls controls where controls.singleton`,
    );
    if (
      defaults.intake_state !== "paused" ||
      !defaults.provider_spend_paused ||
      defaults.active_provider_allowances !== 0
    ) {
      fail("cloud_fail_closed_defaults_missing");
    }
    await queryRows(transaction, "reset role");
    await queryRows(transaction, catalogMatrix);
    await verifyLiveCatalogAuthority(transaction, environment);

    await queryRows(transaction, "reset role");
    await assertUnfilteredAdministratorSession(transaction);
    baselineTableCounts = await snapshotApplicationTableCounts(transaction, environment);
    baselineSequenceStates = await snapshotApplicationSequenceStates(transaction, environment);
    await queryRows(transaction, `set local role ${assertIdentifier(names.schemaOwnerRole)}`);
    await assertAndDisableMemberFixtureAuditTrigger(transaction, environment);
    await queryRows(
      transaction,
      `insert into ${assertIdentifier(names.controlSchema)}.members (
        id, account_status, quota_profile_id, privacy_version_accepted,
        terms_version_accepted, policy_accepted_at, approved_at
      ) values
        ($1::uuid, 'active', '00000000-0000-4000-8000-000000000001'::uuid,
          'agng-privacy-v1', 'agng-terms-v1', statement_timestamp(), statement_timestamp()),
        ($2::uuid, 'active', '00000000-0000-4000-8000-000000000001'::uuid,
          'agng-privacy-v1', 'agng-terms-v1', statement_timestamp(), statement_timestamp())`,
      [memberA, memberB],
    );
    await enableMemberFixtureAuditTrigger(transaction, environment);
    await queryRows(
      transaction,
      `insert into ${assertIdentifier(names.controlSchema)}.member_profiles (member_id, display_name)
        values ($1::uuid, 'Verifier A'), ($2::uuid, 'Verifier B')`,
      [memberA, memberB],
    );
    await queryRows(
      transaction,
      `insert into ${assertIdentifier(names.controlSchema)}.member_settings (member_id)
        values ($1::uuid), ($2::uuid)`,
      [memberA, memberB],
    );
    await queryRows(
      transaction,
      `insert into ${assertIdentifier(names.privateSchema)}.identity_mappings (
        member_id, netlify_subject, subject_sha256
      ) values
        ($1::uuid, $3, encode(pg_catalog.sha256(convert_to($3, 'UTF8')), 'hex')),
        ($2::uuid, $4, encode(pg_catalog.sha256(convert_to($4, 'UTF8')), 'hex'))`,
      [memberA, memberB, subjectA, subjectB],
    );

    await queryRows(transaction, "reset role");
    await queryRows(transaction, `set local role ${assertIdentifier(names.portalRole)}`);
    const withoutContext = await queryRows<{ id: string }>(
      transaction,
      `select id::text as id from ${assertIdentifier(names.controlSchema)}.members
        where id in ($1::uuid, $2::uuid) order by id`,
      [memberA, memberB],
    );
    if (withoutContext.length !== 0) fail("portal_missing_context_did_not_fail_closed");
    await queryRows(
      transaction,
      `select ${assertIdentifier(names.privateSchema)}.set_member_context($1::uuid)`,
      [memberA],
    );
    const visibleA = await queryRows<{ id: string }>(
      transaction,
      `select id::text as id from ${assertIdentifier(names.controlSchema)}.members
        where id in ($1::uuid, $2::uuid) order by id`,
      [memberA, memberB],
    );
    if (visibleA.length !== 1 || visibleA[0]?.id !== memberA) fail("member_a_isolation_failed");
    const relatedA = await queryOne<{
      profiles: number;
      settings: number;
      jobs: number;
      artifacts: number;
      memories: number;
      uploads: number;
    }>(
      transaction,
      `select
        (select count(profile.member_id)::integer from ${assertIdentifier(names.controlSchema)}.member_profiles profile
          where profile.member_id in ($1::uuid, $2::uuid)) as profiles,
        (select count(settings.member_id)::integer from ${assertIdentifier(names.controlSchema)}.member_settings settings
          where settings.member_id in ($1::uuid, $2::uuid)) as settings,
        (select count(*)::integer from ${assertIdentifier(names.privateSchema)}.list_member_job_projections(10)) as jobs,
        (select count(*)::integer from ${assertIdentifier(names.privateSchema)}.list_member_artifact_projections(10)) as artifacts,
        (select count(*)::integer from ${assertIdentifier(names.privateSchema)}.list_member_memory_projections(10)) as memories,
        (select count(*)::integer from ${assertIdentifier(names.privateSchema)}.list_member_upload_projections(10)) as uploads`,
      [memberA, memberB],
    );
    if (
      relatedA.profiles !== 1 ||
      relatedA.settings !== 1 ||
      relatedA.jobs !== 0 ||
      relatedA.artifacts !== 0 ||
      relatedA.memories !== 0 ||
      relatedA.uploads !== 0
    ) {
      fail("member_a_related_projection_isolation_failed");
    }
    await queryRows(
      transaction,
      `select ${assertIdentifier(names.privateSchema)}.set_member_context($1::uuid)`,
      [memberB],
    );
    const visibleB = await queryRows<{ id: string }>(
      transaction,
      `select id::text as id from ${assertIdentifier(names.controlSchema)}.members
        where id in ($1::uuid, $2::uuid) order by id`,
      [memberA, memberB],
    );
    if (visibleB.length !== 1 || visibleB[0]?.id !== memberB) fail("member_b_isolation_failed");
    const relatedB = await queryOne<{ profiles: number; settings: number }>(
      transaction,
      `select
        (select count(profile.member_id)::integer from ${assertIdentifier(names.controlSchema)}.member_profiles profile
          where profile.member_id in ($1::uuid, $2::uuid)) as profiles,
        (select count(settings.member_id)::integer from ${assertIdentifier(names.controlSchema)}.member_settings settings
          where settings.member_id in ($1::uuid, $2::uuid)) as settings`,
      [memberA, memberB],
    );
    if (relatedB.profiles !== 1 || relatedB.settings !== 1) {
      fail("member_b_related_projection_isolation_failed");
    }

    await queryRows(transaction, "reset role");
    await queryRows(transaction, "set local role anon");
    const anonymous = await queryOne<{ control_usage: boolean; private_usage: boolean }>(
      transaction,
      `select pg_catalog.has_schema_privilege(current_user, '${assertIdentifier(names.controlSchema)}', 'USAGE') as control_usage,
        pg_catalog.has_schema_privilege(current_user, '${assertIdentifier(names.privateSchema)}', 'USAGE') as private_usage`,
    );
    if (anonymous.control_usage || anonymous.private_usage)
      fail("anonymous_schema_authority_found");

    await queryRows(transaction, "reset role");
    await queryRows(transaction, `set local role ${assertIdentifier(names.bridgeRole)}`);
    const bridge = await queryOne<{ table_select: boolean; routine_execute: boolean }>(
      transaction,
      `select pg_catalog.has_table_privilege(current_user, (
          select relation.oid from pg_catalog.pg_class relation
          join pg_catalog.pg_namespace namespace on namespace.oid = relation.relnamespace
          where namespace.nspname = '${assertIdentifier(names.controlSchema)}'
            and relation.relname = 'jobs'
        ), 'SELECT') as table_select,
        pg_catalog.has_function_privilege(
          current_user, '${assertIdentifier(names.privateSchema)}.lock_active_device_key(uuid,integer)', 'EXECUTE'
        ) as routine_execute`,
    );
    if (bridge.table_select || !bridge.routine_execute) fail("bridge_permission_matrix_failed");

    await queryRows(transaction, "reset role");
    await queryRows(transaction, `set local role ${assertIdentifier(names.migrationRole)}`);
    const migrator = await queryOne<{ owns_membership: boolean; breakglass_execute: boolean }>(
      transaction,
      `select pg_catalog.pg_has_role(current_user, '${assertIdentifier(names.schemaOwnerRole)}', 'member') as owns_membership,
        pg_catalog.has_function_privilege(
          current_user,
          '${assertIdentifier(names.privateSchema)}.admin_create_device_repair_breakglass_v2(uuid,uuid,uuid,uuid,bigint,integer,text,text,text,integer)',
          'EXECUTE'
        ) as breakglass_execute`,
    );
    if (!migrator.owns_membership || !migrator.breakglass_execute) {
      fail("migrator_permission_matrix_failed");
    }
  });

  await beginRollback(client, async (transaction) => {
    // This second transaction intentionally observes a new snapshot. Run live verification in a
    // quiescent window: concurrent legitimate writes can make the equality checks fail closed,
    // but verifier fixture rows still cannot survive the rollback-only transaction above.
    await queryRows(transaction, "reset role");
    await assertUnfilteredAdministratorSession(transaction);
    const afterTableCounts = await snapshotApplicationTableCounts(transaction, environment);
    const afterSequenceStates = await snapshotApplicationSequenceStates(transaction, environment);
    if (
      baselineTableCounts === undefined ||
      !applicationTableCountSnapshotsMatch(baselineTableCounts, afterTableCounts)
    ) {
      fail("live_verification_table_counts_changed");
    }
    if (
      baselineSequenceStates === undefined ||
      !applicationTableCountSnapshotsMatch(baselineSequenceStates, afterSequenceStates)
    ) {
      fail("live_verification_sequence_state_changed");
    }
  });

  return manifest.entries.map((entry) => entry.version);
}

export async function verifyLiveCloudDatabase(
  config: CloudLiveVerificationConfig,
): Promise<CloudLiveVerificationSummary> {
  const manifestIssues = await verifyCloudMigrationManifest();
  if (manifestIssues.length > 0) fail("cloud_migration_manifest_invalid");
  const admin = createClient(config.adminUrl, "agng-cloud-live-verifier-admin");
  let migrationVersions: readonly number[];
  try {
    migrationVersions = await verifyLiveAdminRollbackMatrix(admin, config.environment);
  } catch (error) {
    if (error instanceof CloudLiveVerificationError) throw error;
    fail("admin_live_verification_failed", error);
  } finally {
    await admin.end({ timeout: 5 });
  }

  const specs = cloudRuntimeLoginSpecs(config.environment);
  for (const kind of CloudRuntimeLoginKinds) {
    const client = createClient(
      config.runtimeUrls[kind],
      `agng-cloud-live-verifier-${kind.toLowerCase()}`,
    );
    try {
      await verifyRuntimeRole(client, config.environment, kind);
      if (kind === "portal") await verifyPortalContextReset(client, config.environment);
    } catch (error) {
      if (error instanceof CloudLiveVerificationError) throw error;
      fail(`runtime_live_verification_failed_${kind}`, error);
    } finally {
      await client.end({ timeout: 5 });
    }
  }

  return {
    environment: config.environment,
    migrationVersions,
    runtimeLogins: specs.map((spec) => spec.loginRole),
    checks: [
      "migration-ledger",
      "catalog-authority",
      "rollback-isolation",
      "runtime-logins",
      "portal-context-reset",
    ],
  };
}

export function formatCloudLiveVerificationSummary(summary: CloudLiveVerificationSummary): string {
  return JSON.stringify({
    status: "passed",
    environment: summary.environment,
    migrationVersions: summary.migrationVersions,
    runtimeLogins: summary.runtimeLogins,
    checks: summary.checks,
  });
}
