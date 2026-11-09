-- These are group roles only. Login credentials are created and rotated outside Git.
-- Runtime roles are intentionally unable to own relations or bypass RLS.
-- PostgreSQL 17+ automatically grants a non-superuser CREATEROLE caller ADMIN on roles it creates.
-- The hosted administrator must also retain SET (but never INHERIT) so the controlled runner can
-- assume the schema-owner role. Reset the GUC immediately after the protected group-role bootstrap.
set local createrole_self_grant = 'set';
create role cloud_schema_owner
  nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role cloud_migration
  nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role cloud_portal_runtime
  nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role cloud_bridge_gateway_runtime
  nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
set local createrole_self_grant = '';

-- Supabase's hosted `postgres` is deliberately not a true superuser. Even a redundant
-- ALTER ROLE ... NOSUPERUSER/NOREPLICATION/NOBYPASSRLS requires unavailable superuser authority.
-- Existing name collisions therefore fail closed instead of attempting privileged remediation.
do $role_attribute_contract$
declare
  role_name text;
  administrator_super boolean;
  administrator_createrole boolean;
  administrator_bypassrls boolean;
  creator_edge_count integer;
begin
  if current_user <> session_user then
    raise exception 'cloud migrations require current_user and session_user to match'
      using errcode = '55000';
  end if;
  select rolsuper, rolcreaterole, rolbypassrls
    into strict administrator_super, administrator_createrole, administrator_bypassrls
    from pg_catalog.pg_roles
    where rolname = current_user;
  if not administrator_super and (
    current_user <> 'postgres' or not administrator_createrole or not administrator_bypassrls
  ) then
    raise exception 'hosted cloud migrations require the exact postgres administrator contract'
      using errcode = '55000';
  end if;
  foreach role_name in array array[
    'cloud_schema_owner', 'cloud_migration', 'cloud_portal_runtime',
    'cloud_bridge_gateway_runtime'
  ] loop
    if not exists (
      select 1
      from pg_catalog.pg_roles
      where rolname = role_name
        and not rolcanlogin
        and not rolsuper
        and not rolcreatedb
        and not rolcreaterole
        and not rolreplication
        and not rolbypassrls
    ) then
      raise exception 'cloud group role % is missing or has forbidden attributes', role_name
        using errcode = '55000';
    end if;
    select count(*)::integer into creator_edge_count
    from pg_catalog.pg_auth_members membership
    join pg_catalog.pg_roles granted on granted.oid = membership.roleid
    join pg_catalog.pg_roles recipient on recipient.oid = membership.member
    where granted.rolname = role_name and recipient.rolname = current_user;
    if administrator_super then
      if creator_edge_count <> 0 then
        raise exception 'cloud group role % has an unexpected creator membership', role_name
          using errcode = '55000';
      end if;
    elsif creator_edge_count <> 2
      or not exists (
        select 1
        from pg_catalog.pg_auth_members membership
        join pg_catalog.pg_roles granted on granted.oid = membership.roleid
        join pg_catalog.pg_roles recipient on recipient.oid = membership.member
        join pg_catalog.pg_roles grantor on grantor.oid = membership.grantor
        where granted.rolname = role_name
          and recipient.rolname = current_user
          and grantor.oid = 10
          and grantor.rolsuper
          and membership.admin_option
          and not membership.inherit_option
          and not membership.set_option
      )
      or not exists (
        select 1
        from pg_catalog.pg_auth_members membership
        join pg_catalog.pg_roles granted on granted.oid = membership.roleid
        join pg_catalog.pg_roles recipient on recipient.oid = membership.member
        where granted.rolname = role_name
          and recipient.rolname = current_user
          and membership.grantor = recipient.oid
          and not membership.admin_option
          and not membership.inherit_option
          and membership.set_option
      )
    then
      raise exception 'cloud group role % has an invalid hosted creator membership', role_name
        using errcode = '55000';
    end if;
  end loop;
end
$role_attribute_contract$;

grant cloud_schema_owner to cloud_migration;
do $runtime_membership$
begin
  if pg_catalog.pg_has_role(
    'cloud_portal_runtime', 'cloud_schema_owner', 'member'
  ) then
    revoke cloud_schema_owner from cloud_portal_runtime;
  end if;
  if pg_catalog.pg_has_role(
    'cloud_bridge_gateway_runtime', 'cloud_schema_owner', 'member'
  ) then
    revoke cloud_schema_owner from cloud_bridge_gateway_runtime;
  end if;
end
$runtime_membership$;

create schema if not exists cloud_control authorization cloud_schema_owner;
create schema if not exists cloud_private authorization cloud_schema_owner;
alter schema cloud_control owner to cloud_schema_owner;
alter schema cloud_private owner to cloud_schema_owner;

revoke create on schema public from public;
revoke all on schema cloud_control from public;
revoke all on schema cloud_private from public;

do $managed_roles$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    if exists (select 1 from pg_catalog.pg_roles where rolname = role_name) then
      execute format('revoke all on schema cloud_control from %I', role_name);
      execute format('revoke all on schema cloud_private from %I', role_name);
    end if;
  end loop;
end
$managed_roles$;

set local role cloud_schema_owner;

create table cloud_private.schema_migrations (
  version integer primary key check (version > 0),
  filename text not null unique check (filename ~ '^[0-9]{4}_[a-z0-9_]+[.]sql$'),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  applied_at timestamptz not null default statement_timestamp()
);

create table cloud_control.global_controls (
  singleton boolean primary key default true check (singleton),
  intake_state text not null default 'paused'
    check (intake_state in ('active', 'paused', 'maintenance', 'read_only')),
  global_queue_limit integer not null default 20 check (global_queue_limit between 0 and 1000),
  global_provider_concurrency integer not null default 1
    check (global_provider_concurrency between 0 and 10),
  usage_watermark_percent integer not null default 0
    check (usage_watermark_percent between 0 and 100),
  current_privacy_version text check (
    current_privacy_version is null or char_length(current_privacy_version) between 1 and 64
  ),
  current_terms_version text check (
    current_terms_version is null or char_length(current_terms_version) between 1 and 64
  ),
  updated_at timestamptz not null default statement_timestamp(),
  row_version bigint not null default 1 check (row_version > 0)
);

create table cloud_control.quota_profiles (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[a-z][a-z0-9_]{2,63}$'),
  version integer not null check (version > 0),
  state text not null default 'draft' check (state in ('draft', 'active', 'retired')),
  max_file_bytes bigint not null default 10485760
    check (max_file_bytes between 1 and 10485760),
  max_files_per_job integer not null default 5 check (max_files_per_job between 1 and 20),
  max_pending_ingress_bytes bigint not null default 26214400
    check (max_pending_ingress_bytes between 0 and 104857600),
  max_retained_sources integer not null default 5 check (max_retained_sources between 0 and 100),
  max_active_jobs integer not null default 1 check (max_active_jobs between 0 and 10),
  max_queued_or_running_jobs integer not null default 2
    check (max_queued_or_running_jobs between 0 and 20),
  max_provider_jobs_per_day integer not null default 0
    check (max_provider_jobs_per_day between 0 and 100),
  max_result_bytes bigint not null default 2097152
    check (max_result_bytes between 1024 and 2097152),
  provider_token_limit integer not null default 0 check (provider_token_limit between 0 and 1000000),
  provider_budget_microusd bigint not null default 0
    check (provider_budget_microusd between 0 and 100000000),
  created_at timestamptz not null default statement_timestamp(),
  retired_at timestamptz,
  unique (code, version),
  check ((state = 'retired') = (retired_at is not null))
);

create table cloud_control.members (
  id uuid primary key default gen_random_uuid(),
  account_status text not null default 'pending_owner_approval'
    check (account_status in (
      'pending_owner_approval', 'active', 'suspended', 'deletion_pending', 'deleted'
    )),
  quota_profile_id uuid references cloud_control.quota_profiles(id) on delete restrict,
  privacy_version_accepted text check (
    privacy_version_accepted is null or char_length(privacy_version_accepted) between 1 and 64
  ),
  terms_version_accepted text check (
    terms_version_accepted is null or char_length(terms_version_accepted) between 1 and 64
  ),
  policy_accepted_at timestamptz,
  approved_at timestamptz,
  suspended_at timestamptz,
  deletion_requested_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  deleted_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0),
  unique (id, quota_profile_id),
  check (
    (privacy_version_accepted is null and terms_version_accepted is null and policy_accepted_at is null)
    or
    (privacy_version_accepted is not null and terms_version_accepted is not null and policy_accepted_at is not null)
  ),
  check ((account_status = 'deleted') = (deleted_at is not null))
);

create index members_account_status_idx
  on cloud_control.members (account_status, created_at);
create index members_quota_profile_idx
  on cloud_control.members (quota_profile_id)
  where quota_profile_id is not null;

create table cloud_control.member_profiles (
  member_id uuid primary key references cloud_control.members(id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 120),
  locale text not null default 'en-US' check (locale ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$'),
  timezone text not null default 'UTC' check (char_length(timezone) between 1 and 64),
  accessibility_preferences jsonb not null default '{}'::jsonb
    check (jsonb_typeof(accessibility_preferences) = 'object')
    check (octet_length(accessibility_preferences::text) <= 8192),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  row_version bigint not null default 1 check (row_version > 0)
);

create table cloud_control.member_settings (
  member_id uuid primary key references cloud_control.members(id) on delete cascade,
  conversation_projection_enabled boolean not null default false,
  memory_enabled boolean not null default false,
  default_retention_days integer not null default 30
    check (default_retention_days between 1 and 365),
  preferences jsonb not null default '{}'::jsonb
    check (jsonb_typeof(preferences) = 'object')
    check (octet_length(preferences::text) <= 8192),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  row_version bigint not null default 1 check (row_version > 0)
);

create table cloud_control.public_processing_profiles (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  version integer not null check (version > 0),
  opaque_name text not null check (char_length(opaque_name) between 1 and 120),
  checksum text not null check (checksum ~ '^[0-9a-f]{64}$'),
  state text not null default 'draft' check (state in ('draft', 'published', 'revoked')),
  allowed_source_modes text[] not null default array['member_uploads']::text[]
    check (cardinality(allowed_source_modes) between 1 and 3)
    check (allowed_source_modes <@ array[
      'member_uploads', 'published_corpus', 'published_corpus_and_member_uploads'
    ]::text[]),
  allowed_request_kinds text[] not null
    check (cardinality(allowed_request_kinds) between 1 and 32)
    check (allowed_request_kinds <@ array[
      'chat', 'monograph', 'dictionary_entry', 'summary', 'synthesis',
      'mental_map', 'conceptual_framework', 'schema', 'outline', 'flowchart'
    ]::text[]),
  retrieval_limit integer not null check (retrieval_limit between 1 and 40),
  output_character_limit integer not null check (output_character_limit between 256 and 200000),
  citation_excerpt_limit integer not null check (citation_excerpt_limit between 0 and 4000),
  provider_token_limit integer not null default 0 check (provider_token_limit between 0 and 1000000),
  provider_budget_microusd bigint not null default 0
    check (provider_budget_microusd between 0 and 100000000),
  semantic_processing_allowed boolean not null default false,
  ontology_checksum text not null check (ontology_checksum ~ '^[0-9a-f]{64}$'),
  terminology_checksum text not null check (terminology_checksum ~ '^[0-9a-f]{64}$'),
  reading_protocol_checksum text not null check (reading_protocol_checksum ~ '^[0-9a-f]{64}$'),
  system_prompt_checksum text not null check (system_prompt_checksum ~ '^[0-9a-f]{64}$'),
  effective_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  unique (family_id, version),
  check ((state = 'published') = (effective_at is not null and revoked_at is null)),
  check ((state = 'revoked') = (revoked_at is not null))
);

create index public_processing_profiles_state_idx
  on cloud_control.public_processing_profiles (state, effective_at);

create table cloud_control.published_source_releases (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  version integer not null check (version > 0),
  processing_profile_id uuid not null
    references cloud_control.public_processing_profiles(id) on delete restrict,
  checksum text not null check (checksum ~ '^[0-9a-f]{64}$'),
  state text not null default 'draft' check (state in ('draft', 'published', 'revoked')),
  source_count integer not null default 0 check (source_count between 0 and 100),
  effective_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  unique (family_id, version),
  check ((state = 'published') = (effective_at is not null and revoked_at is null)),
  check ((state = 'revoked') = (revoked_at is not null))
);

create index published_source_releases_profile_idx
  on cloud_control.published_source_releases (processing_profile_id);
create index published_source_releases_state_idx
  on cloud_control.published_source_releases (state, effective_at);

create table cloud_control.published_source_aliases (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null
    references cloud_control.published_source_releases(id) on delete cascade,
  opaque_alias text not null check (opaque_alias ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
  public_title text not null check (char_length(public_title) between 1 and 240),
  revision_checksum text not null check (revision_checksum ~ '^[0-9a-f]{64}$'),
  citation_excerpt_limit integer not null check (citation_excerpt_limit between 0 and 4000),
  created_at timestamptz not null default statement_timestamp(),
  unique (release_id, opaque_alias),
  unique (id, release_id)
);

create index published_source_aliases_release_idx
  on cloud_control.published_source_aliases (release_id);

create table cloud_private.identity_mappings (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null unique references cloud_control.members(id) on delete cascade,
  netlify_subject text not null unique check (char_length(netlify_subject) between 8 and 255),
  subject_sha256 text not null unique check (subject_sha256 ~ '^[0-9a-f]{64}$'),
  bound_at timestamptz not null default statement_timestamp(),
  revoked_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0)
);

create index identity_mappings_active_subject_idx
  on cloud_private.identity_mappings (netlify_subject)
  where revoked_at is null;

create table cloud_private.bridge_devices (
  id uuid primary key,
  public_key bytea not null check (octet_length(public_key) = 32),
  public_key_sha256 text not null unique check (public_key_sha256 ~ '^[0-9a-f]{64}$'),
  protocol_major integer not null check (protocol_major > 0),
  protocol_minor integer not null check (protocol_minor >= 0),
  build_identity text not null check (char_length(build_identity) between 1 and 128),
  status text not null default 'pending'
    check (status in ('pending', 'active', 'revoked', 'rotating')),
  paired_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text check (revoke_reason is null or char_length(revoke_reason) between 1 and 500),
  created_at timestamptz not null default statement_timestamp(),
  row_version bigint not null default 1 check (row_version > 0),
  check (status <> 'active' or (paired_at is not null and revoked_at is null)),
  check (status <> 'pending' or paired_at is null),
  check ((status = 'revoked') = (revoked_at is not null))
);

create unique index bridge_devices_single_active_idx
  on cloud_private.bridge_devices ((status))
  where status = 'active';

create table cloud_private.pairing_operator_bindings (
  id uuid primary key default gen_random_uuid(),
  netlify_subject text not null unique check (char_length(netlify_subject) between 8 and 255),
  subject_sha256 text not null unique check (subject_sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'active' check (state in ('active', 'consumed', 'revoked')),
  created_at timestamptz not null default statement_timestamp(),
  consumed_at timestamptz,
  revoked_at timestamptz,
  check ((state = 'consumed') = (consumed_at is not null)),
  check ((state = 'revoked') = (revoked_at is not null))
);

create table cloud_private.enrollment_codes (
  id uuid primary key default gen_random_uuid(),
  operator_binding_id uuid not null
    references cloud_private.pairing_operator_bindings(id) on delete cascade,
  code_sha256 text not null unique check (code_sha256 ~ '^[0-9a-f]{64}$'),
  challenge_sha256 text not null unique check (challenge_sha256 ~ '^[0-9a-f]{64}$'),
  proposed_device_id uuid not null unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  check (expires_at > created_at)
);

create index enrollment_codes_expiry_idx
  on cloud_private.enrollment_codes (expires_at)
  where consumed_at is null;

create table cloud_private.device_nonces (
  device_id uuid not null references cloud_private.bridge_devices(id) on delete cascade,
  nonce text not null check (char_length(nonce) between 20 and 200),
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  used_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  primary key (device_id, nonce),
  check (expires_at > used_at)
);

create index device_nonces_expiry_idx on cloud_private.device_nonces (expires_at);

create table cloud_private.device_rotation_history (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references cloud_private.bridge_devices(id) on delete cascade,
  prior_public_key_sha256 text not null check (prior_public_key_sha256 ~ '^[0-9a-f]{64}$'),
  next_public_key_sha256 text not null check (next_public_key_sha256 ~ '^[0-9a-f]{64}$'),
  reason text not null check (char_length(reason) between 1 and 500),
  rotated_at timestamptz not null default statement_timestamp(),
  check (prior_public_key_sha256 <> next_public_key_sha256)
);

create index device_rotation_history_device_idx
  on cloud_private.device_rotation_history (device_id, rotated_at desc);

create table cloud_control.station_status (
  singleton boolean primary key default true check (singleton),
  device_id uuid references cloud_private.bridge_devices(id) on delete set null,
  state text not null default 'offline'
    check (state in ('online', 'offline', 'paused', 'degraded', 'incompatible_protocol')),
  last_heartbeat_at timestamptz,
  compatible_contract_major integer check (compatible_contract_major is null or compatible_contract_major > 0),
  compatible_contract_minor integer check (compatible_contract_minor is null or compatible_contract_minor >= 0),
  safe_build_identity text check (
    safe_build_identity is null or char_length(safe_build_identity) between 1 and 128
  ),
  bounded_capacity integer not null default 0 check (bounded_capacity between 0 and 1000),
  bounded_queue_depth integer not null default 0 check (bounded_queue_depth between 0 and 1000),
  updated_at timestamptz not null default statement_timestamp(),
  row_version bigint not null default 1 check (row_version > 0)
);

create index station_status_device_idx
  on cloud_control.station_status (device_id)
  where device_id is not null;

insert into cloud_control.global_controls (singleton, intake_state)
values (true, 'paused')
on conflict (singleton) do nothing;

insert into cloud_control.quota_profiles (
  id,
  code,
  version,
  state,
  max_provider_jobs_per_day,
  provider_token_limit,
  provider_budget_microusd
)
values (
  '00000000-0000-4000-8000-000000000001'::uuid,
  'closed_beta_zero_provider',
  1,
  'active',
  0,
  0,
  0
)
on conflict (id) do nothing;

insert into cloud_control.station_status (singleton, state)
values (true, 'offline')
on conflict (singleton) do nothing;

alter default privileges for role cloud_schema_owner in schema cloud_control
  revoke all on tables from public;
alter default privileges for role cloud_schema_owner in schema cloud_private
  revoke all on tables from public;
alter default privileges for role cloud_schema_owner in schema cloud_control
  revoke execute on functions from public;
alter default privileges for role cloud_schema_owner in schema cloud_private
  revoke execute on functions from public;

reset role;

revoke all on all tables in schema cloud_control from public;
revoke all on all tables in schema cloud_private from public;
revoke all on all sequences in schema cloud_control from public;
revoke all on all sequences in schema cloud_private from public;
