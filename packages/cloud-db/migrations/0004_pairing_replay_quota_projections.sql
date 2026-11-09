-- The retention scheduler has a distinct, non-login role. It can execute one bounded
-- SECURITY DEFINER routine and cannot assume the schema-owner role or read tables directly.
reset role;
set local createrole_self_grant = 'set';
create role cloud_retention_runtime
  nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role cloud_deletion_maintenance_runtime
  nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role cloud_owner_export_runtime
  nologin nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
set local createrole_self_grant = '';
alter role cloud_schema_owner set search_path = pg_catalog;
alter role cloud_migration set search_path = pg_catalog;
alter role cloud_portal_runtime set search_path = pg_catalog;
alter role cloud_bridge_gateway_runtime set search_path = pg_catalog;
alter role cloud_retention_runtime set search_path = pg_catalog;
alter role cloud_deletion_maintenance_runtime set search_path = pg_catalog;
alter role cloud_owner_export_runtime set search_path = pg_catalog;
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
    'cloud_bridge_gateway_runtime', 'cloud_retention_runtime',
    'cloud_deletion_maintenance_runtime', 'cloud_owner_export_runtime'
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
        and rolconfig is not distinct from array['search_path=pg_catalog']::text[]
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
do $runtime_membership$
begin
  if pg_catalog.pg_has_role('cloud_retention_runtime', 'cloud_schema_owner', 'member') then
    revoke cloud_schema_owner from cloud_retention_runtime;
  end if;
  if pg_catalog.pg_has_role('cloud_deletion_maintenance_runtime', 'cloud_schema_owner', 'member') then
    revoke cloud_schema_owner from cloud_deletion_maintenance_runtime;
  end if;
  if pg_catalog.pg_has_role('cloud_owner_export_runtime', 'cloud_schema_owner', 'member') then
    revoke cloud_schema_owner from cloud_owner_export_runtime;
  end if;
end
$runtime_membership$;

set local role cloud_schema_owner;

-- Pairing and device authentication retain versioned keys and hashes only. Existing v1 devices
-- are backfilled without changing their identity or the immutable 0001-0003 migration track.
alter table cloud_private.bridge_devices
  add column current_key_version integer not null default 1 check (current_key_version > 0);

-- Every provider-issued ingress write bearer is fenced durably before it is minted. Deletion
-- cannot declare the exact key gone until the maximum recorded bearer lifetime plus skew has
-- elapsed and a post-barrier exact delete has been acknowledged.
alter table cloud_control.uploads
  add column provider_write_capability_not_after timestamptz,
  add column provider_write_barrier_deleted_at timestamptz,
  add column upload_rights_affirmation text,
  add column upload_rights_evidence_sha256 text,
  add column upload_rights_affirmed_at timestamptz,
  add check (
    provider_write_capability_not_after is null
      or provider_write_capability_not_after > created_at
  ),
  add check (
    provider_write_barrier_deleted_at is null
      or (provider_write_capability_not_after is not null
        and provider_write_barrier_deleted_at >= provider_write_capability_not_after)
  ),
  add check (
    (upload_rights_affirmation is null
      and upload_rights_evidence_sha256 is null
      and upload_rights_affirmed_at is null)
    or
    (upload_rights_affirmation = 'I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT'
      and upload_rights_evidence_sha256 ~ '^[0-9a-f]{64}$'
      and upload_rights_affirmed_at is not null)
  );
create index uploads_provider_write_barrier_idx
  on cloud_control.uploads (provider_write_capability_not_after)
  where provider_write_capability_not_after is not null;

alter table cloud_control.artifacts
  drop constraint artifacts_provenance_summary_check1;
alter table cloud_control.artifacts
  add constraint artifacts_member_safe_detail_size_check
  check (octet_length(provenance_summary::text) <= 262144);

alter table cloud_control.global_controls
  add column provider_spend_paused boolean not null default true,
  add column usage_allocation_units bigint not null default 1 check (usage_allocation_units > 0),
  add column usage_consumed_units bigint not null default 0 check (usage_consumed_units >= 0),
  add column safety_state text not null default 'healthy'
    check (safety_state in ('healthy','informational','warning','intake_paused','exhausted'));

alter table cloud_control.public_processing_profiles
  add column row_version bigint not null default 1 check (row_version > 0),
  add column model_policy_id text not null default 'provider-disabled'
    check (model_policy_id ~ '^[A-Za-z0-9._:-]{3,128}$'),
  add column model_policy_checksum text not null default repeat('0', 64)
    check (model_policy_checksum ~ '^[0-9a-f]{64}$'),
  add column model_name text not null default 'disabled'
    check (model_name ~ '^[A-Za-z0-9._:-]{3,128}$'),
  add column input_microusd_per_million_tokens bigint not null default 0
    check (input_microusd_per_million_tokens between 0 and 100000000),
  add column output_microusd_per_million_tokens bigint not null default 0
    check (output_microusd_per_million_tokens between 0 and 100000000),
  add column max_input_tokens integer not null default 1
    check (max_input_tokens between 1 and 200000),
  add column max_output_tokens integer not null default 1
    check (max_output_tokens between 1 and 100000);
alter table cloud_control.published_source_releases
  add column row_version bigint not null default 1 check (row_version > 0);
alter table cloud_control.quota_profiles
  add column definition_checksum text not null default repeat('0', 64)
    check (definition_checksum ~ '^[0-9a-f]{64}$'),
  add column row_version bigint not null default 1 check (row_version > 0);
alter table cloud_private.cleanup_queue
  add column row_version bigint not null default 1 check (row_version > 0),
  add column storage_bucket text check (storage_bucket in ('ingress','egress')),
  add column storage_object_type text check (
    storage_object_type in ('member_upload','result_artifact','member_export','orphaned_delivery')
  ),
  add column exact_object_key text check (
    exact_object_key is null or (
      char_length(exact_object_key) between 20 and 512
      and exact_object_key ~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
      and exact_object_key !~ '(^|/)[.]{1,2}(/|$)'
    )
  ),
  add column cleanup_reason text check (cleanup_reason in (
    'import_completed','retention_expired','quarantined','owner_requested','orphaned_delivery'
  )),
  add column write_barrier_not_before timestamptz,
  add column prompt_delete_completed_at timestamptz;

-- Normalize any pre-v4 ingress cleanup records. The old quarantine enqueue accidentally stored
-- a content digest in object_key_sha256; the exact private key and its digest are derived here.
update cloud_private.cleanup_queue queue set
  storage_bucket = 'ingress',
  storage_object_type = 'member_upload',
  exact_object_key = upload.storage_object_key,
  object_key_sha256 = encode(pg_catalog.sha256(convert_to(upload.storage_object_key, 'UTF8')), 'hex'),
  cleanup_reason = case
    when upload.state = 'quarantined' then 'quarantined'
    when upload.state = 'imported' then 'import_completed'
    when upload.state = 'deleting' then 'owner_requested'
    else 'retention_expired'
  end,
  write_barrier_not_before = queue.not_before
from cloud_control.uploads upload
where queue.object_kind = 'ingress_object' and queue.object_id = upload.id;

update cloud_private.cleanup_queue queue set
  storage_bucket = 'egress',
  storage_object_type = 'result_artifact',
  exact_object_key = artifact.storage_object_key,
  object_key_sha256 = encode(pg_catalog.sha256(convert_to(artifact.storage_object_key, 'UTF8')), 'hex'),
  cleanup_reason = case when artifact.state = 'quarantined' then 'quarantined'
    else 'retention_expired' end,
  write_barrier_not_before = queue.not_before
from cloud_control.artifacts artifact
where queue.object_kind = 'egress_object' and queue.object_id = artifact.id;

-- Keep one exact target record if older routines enqueued the same object more than once.
delete from cloud_private.cleanup_queue duplicate
using cloud_private.cleanup_queue retained
where duplicate.object_id is not null and duplicate.object_id = retained.object_id
  and duplicate.object_kind = retained.object_kind
  and (duplicate.created_at, duplicate.id) > (retained.created_at, retained.id);

create unique index cleanup_queue_exact_resource_idx
  on cloud_private.cleanup_queue (object_kind, object_id)
  where object_id is not null;
alter table cloud_private.cleanup_queue add constraint cleanup_queue_exact_storage_target_check
  check (
    (
      object_kind in ('ingress_object','egress_object')
      and storage_bucket is not null and storage_object_type is not null
      and exact_object_key is not null and object_key_sha256 is not null
      and cleanup_reason is not null and write_barrier_not_before is not null
    ) or (
      object_kind not in ('ingress_object','egress_object')
      and storage_bucket is null and storage_object_type is null
      and exact_object_key is null and cleanup_reason is null
      and write_barrier_not_before is null and prompt_delete_completed_at is null
    )
  );
create trigger public_processing_profiles_version
before update on cloud_control.public_processing_profiles
for each row execute function cloud_private.bump_row_version();
create trigger published_source_releases_version
before update on cloud_control.published_source_releases
for each row execute function cloud_private.bump_row_version();
create trigger quota_profiles_version
before update on cloud_control.quota_profiles
for each row execute function cloud_private.bump_row_version();
create trigger cleanup_queue_version
before update on cloud_private.cleanup_queue
for each row execute function cloud_private.bump_row_version();

update cloud_control.quota_profiles
set max_file_bytes = 10485760,
    max_files_per_job = 5,
    max_pending_ingress_bytes = 26214400,
    max_retained_sources = 5,
    max_active_jobs = 1,
    max_queued_or_running_jobs = 2,
    max_provider_jobs_per_day = 0,
    max_result_bytes = 2097152,
    provider_token_limit = 0,
    provider_budget_microusd = 0
where id = '00000000-0000-4000-8000-000000000001'::uuid;

-- Public policy labels are deterministic non-secrets. Provider quota remains zero by default.
-- A provider-capable profile is never seeded from the OpenAI project hard limit; only an exact,
-- owner-signed versioned definition can create an assignable allowance.
update cloud_control.global_controls set
  current_privacy_version = 'agng-privacy-v1',
  current_terms_version = 'agng-terms-v1'
where singleton;

insert into cloud_control.quota_profiles (
  id, code, version, state, max_file_bytes, max_files_per_job,
  max_pending_ingress_bytes, max_retained_sources, max_active_jobs,
  max_queued_or_running_jobs, max_provider_jobs_per_day, max_result_bytes,
  provider_token_limit, provider_budget_microusd
) values (
  '00000000-0000-4000-8000-000000000002'::uuid,
  'closed_beta_provider_unapproved', 1, 'draft', 10485760, 5,
  26214400, 5, 1, 2, 0, 2097152, 0, 0
) on conflict (id) do nothing;

update cloud_control.quota_profiles quota set definition_checksum = encode(
  pg_catalog.sha256(convert_to(
    'agng-quota-definition-v1|' || quota.id::text || '|' || quota.code || '|' ||
    quota.version::text || '|' || quota.max_file_bytes::text || '|' ||
    quota.max_files_per_job::text || '|' || quota.max_pending_ingress_bytes::text || '|' ||
    quota.max_retained_sources::text || '|' || quota.max_active_jobs::text || '|' ||
    quota.max_queued_or_running_jobs::text || '|' || quota.max_provider_jobs_per_day::text || '|' ||
    quota.max_result_bytes::text || '|' || quota.provider_token_limit::text || '|' ||
    quota.provider_budget_microusd::text, 'UTF8')), 'hex'
);

insert into cloud_control.public_processing_profiles (
  id, family_id, version, opaque_name, checksum, state, allowed_source_modes,
  allowed_request_kinds, retrieval_limit, output_character_limit,
  citation_excerpt_limit, provider_token_limit, provider_budget_microusd,
  semantic_processing_allowed, ontology_checksum, terminology_checksum,
  reading_protocol_checksum, system_prompt_checksum, model_policy_id,
  model_policy_checksum, model_name, input_microusd_per_million_tokens,
  output_microusd_per_million_tokens, max_input_tokens, max_output_tokens
) values (
  '10000000-0000-4000-8000-000000000001'::uuid,
  '10000000-0000-4000-8000-000000000000'::uuid,
  1, 'Member Upload Chat + Monograph (draft)',
  encode(pg_catalog.sha256(convert_to('agng-draft-member-upload-chat-monograph-v1', 'UTF8')), 'hex'),
  'draft', array['member_uploads']::text[], array['chat','monograph']::text[],
  8, 16000, 1200, 0, 0, false,
  encode(pg_catalog.sha256(convert_to('agng-ontology-runtime-current', 'UTF8')), 'hex'),
  encode(pg_catalog.sha256(convert_to('agng-terminology-runtime-current', 'UTF8')), 'hex'),
  encode(pg_catalog.sha256(convert_to('agng-reading-protocol-current', 'UTF8')), 'hex'),
  encode(pg_catalog.sha256(convert_to('agng-system-prompt-current', 'UTF8')), 'hex'),
  'provider-disabled',
  encode(pg_catalog.sha256(convert_to(
    '{"policyVersion":"agng-model-policy-v1","id":"provider-disabled","model":"disabled","inputMicrousdPerMillionTokens":0,"outputMicrousdPerMillionTokens":0}',
    'UTF8'
  )), 'hex'),
  'disabled', 0, 0, 1, 1
) on conflict (id) do nothing;

update cloud_control.public_processing_profiles profile set checksum = encode(
  pg_catalog.sha256(convert_to(
    'agng-processing-profile-definition-v1|' || profile.id::text || '|' ||
    profile.family_id::text || '|' || profile.version::text || '|' ||
    octet_length(convert_to(profile.opaque_name, 'UTF8'))::text || ':' || profile.opaque_name || '|' ||
    array_to_string(profile.allowed_source_modes, ',') || '|' ||
    array_to_string(profile.allowed_request_kinds, ',') || '|' ||
    profile.retrieval_limit::text || '|' || profile.output_character_limit::text || '|' ||
    profile.citation_excerpt_limit::text || '|' || profile.provider_token_limit::text || '|' ||
    profile.provider_budget_microusd::text || '|' || profile.semantic_processing_allowed::text || '|' ||
    profile.ontology_checksum || '|' || profile.terminology_checksum || '|' ||
    profile.reading_protocol_checksum || '|' || profile.system_prompt_checksum || '|' ||
    profile.model_policy_id || '|' || profile.model_policy_checksum || '|' || profile.model_name || '|' ||
    profile.input_microusd_per_million_tokens::text || '|' ||
    profile.output_microusd_per_million_tokens::text || '|' ||
    profile.max_input_tokens::text || '|' || profile.max_output_tokens::text,
    'UTF8')), 'hex'
);

create table cloud_private.device_key_versions (
  device_id uuid not null references cloud_private.bridge_devices(id) on delete cascade,
  key_version integer not null check (key_version > 0),
  public_key bytea not null check (octet_length(public_key) = 32),
  public_key_sha256 text not null check (public_key_sha256 ~ '^[0-9a-f]{64}$'),
  state text not null check (state in ('active', 'retired', 'revoked')),
  activated_at timestamptz not null default statement_timestamp(),
  retired_at timestamptz,
  revoked_at timestamptz,
  rotation_evidence_sha256 text check (
    rotation_evidence_sha256 is null or rotation_evidence_sha256 ~ '^[0-9a-f]{64}$'
  ),
  primary key (device_id, key_version),
  unique (public_key_sha256),
  check ((state = 'retired') = (retired_at is not null)),
  check ((state = 'revoked') = (revoked_at is not null))
);
create unique index device_key_versions_one_active_idx
  on cloud_private.device_key_versions (device_id) where state = 'active';

insert into cloud_private.device_key_versions (
  device_id, key_version, public_key, public_key_sha256, state, activated_at
)
select device.id, 1, device.public_key, device.public_key_sha256,
  case when device.status = 'revoked' then 'revoked' else 'active' end,
  coalesce(device.paired_at, device.created_at)
from cloud_private.bridge_devices as device
on conflict (device_id, key_version) do nothing;
update cloud_private.device_key_versions as key
set revoked_at = coalesce(device.revoked_at, statement_timestamp())
from cloud_private.bridge_devices as device
where key.device_id = device.id and key.state = 'revoked' and key.revoked_at is null;

create table cloud_private.pairing_sessions (
  id uuid primary key default gen_random_uuid(),
  operator_binding_id uuid not null
    references cloud_private.pairing_operator_bindings(id) on delete restrict,
  proposed_device_id uuid not null unique,
  code_sha256 text not null unique check (code_sha256 ~ '^[0-9a-f]{64}$'),
  public_key bytea not null check (octet_length(public_key) = 32),
  public_key_sha256 text not null unique check (public_key_sha256 ~ '^[0-9a-f]{64}$'),
  key_version integer not null default 1 check (key_version = 1),
  protocol_major integer not null check (protocol_major > 0),
  protocol_minor integer not null check (protocol_minor >= 0),
  build_identity text not null check (char_length(build_identity) between 8 and 128),
  state text not null default 'pending'
    check (state in ('pending', 'challenged', 'consumed', 'expired', 'failed')),
  failed_attempts integer not null default 0 check (failed_attempts between 0 and 5),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  check (expires_at > created_at),
  check ((state = 'consumed') = (consumed_at is not null))
);
create index pairing_sessions_active_idx
  on cloud_private.pairing_sessions (operator_binding_id, expires_at)
  where state in ('pending', 'challenged');

create table cloud_private.pairing_challenges (
  id uuid primary key default gen_random_uuid(),
  pairing_session_id uuid not null
    references cloud_private.pairing_sessions(id) on delete cascade,
  challenge_sha256 text not null unique check (challenge_sha256 ~ '^[0-9a-f]{64}$'),
  proof_sha256 text check (proof_sha256 is null or proof_sha256 ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  check (expires_at > issued_at),
  unique (pairing_session_id, id)
);
create unique index pairing_challenges_one_open_idx
  on cloud_private.pairing_challenges (pairing_session_id) where consumed_at is null;

create table cloud_private.pairing_attempts (
  id uuid primary key default gen_random_uuid(),
  pairing_session_id uuid not null
    references cloud_private.pairing_sessions(id) on delete cascade,
  challenge_id uuid references cloud_private.pairing_challenges(id) on delete set null,
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  outcome text not null check (outcome in (
    'challenge_issued', 'proof_accepted', 'code_rejected', 'proof_rejected',
    'expired', 'consumed', 'operator_rejected'
  )),
  safe_reason_code text not null check (safe_reason_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  attempted_at timestamptz not null default statement_timestamp()
);
create index pairing_attempts_session_idx
  on cloud_private.pairing_attempts (pairing_session_id, attempted_at);

-- A portal ceremony may consume only durable authority created outside the browser:
-- either a command signed by the currently active device, or an explicit migration-
-- administrator break-glass record. The exact Identity station-pairer binding is frozen here.
create table cloud_private.device_key_ceremony_owner_authorities (
  command_id uuid primary key,
  operator_binding_id uuid not null references cloud_private.pairing_operator_bindings(id) on delete restrict,
  ceremony_id uuid not null unique,
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  ceremony_kind text not null check (ceremony_kind in ('rotate','re_pair')),
  authority_kind text not null check (authority_kind in (
    'signed_active_device','identity_station_pairer_recovery','provider_dashboard_break_glass'
  )),
  command_sha256 text not null unique check (command_sha256 ~ '^[0-9a-f]{64}$'),
  owner_confirmation_sha256 text not null check (owner_confirmation_sha256 ~ '^[0-9a-f]{64}$'),
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  expected_device_row_version bigint not null check (expected_device_row_version > 0),
  current_key_version integer not null check (current_key_version > 0),
  reason_code text not null check (reason_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  state text not null default 'pending' check (state in ('pending','consumed','expired')),
  authorized_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  consumed_authorization_id uuid,
  row_version bigint not null default 1 check (row_version > 0),
  unique (device_id, idempotency_key),
  check (expires_at > authorized_at),
  check ((state = 'consumed') = (consumed_at is not null and consumed_authorization_id is not null))
);
create unique index device_key_ceremony_one_pending_owner_authority_idx
  on cloud_private.device_key_ceremony_owner_authorities (device_id)
  where state = 'pending';
create trigger device_key_ceremony_owner_authorities_version
before update on cloud_private.device_key_ceremony_owner_authorities
for each row execute function cloud_private.bump_row_version();

create table cloud_private.device_key_ceremony_authorizations (
  authorization_id uuid primary key,
  operator_binding_id uuid not null references cloud_private.pairing_operator_bindings(id) on delete restrict,
  ceremony_id uuid not null unique,
  command_id uuid not null unique references cloud_private.device_key_ceremony_owner_authorities(command_id) on delete restrict,
  command_sha256 text not null check (command_sha256 ~ '^[0-9a-f]{64}$'),
  owner_confirmation_sha256 text not null check (owner_confirmation_sha256 ~ '^[0-9a-f]{64}$'),
  ceremony_kind text not null check (ceremony_kind in ('rotate','re_pair')),
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  expected_device_row_version bigint not null check (expected_device_row_version > 0),
  current_key_version integer not null check (current_key_version > 0),
  next_key_version integer not null check (next_key_version = current_key_version + 1),
  prior_public_key_sha256 text not null check (prior_public_key_sha256 ~ '^[0-9a-f]{64}$'),
  reason_code text not null check (reason_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  receipt_json jsonb not null check (jsonb_typeof(receipt_json) = 'object'),
  receipt_sha256 text not null unique check (receipt_sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'authorized' check (state in ('authorized','consumed','expired')),
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0),
  check (expires_at > issued_at),
  check ((state = 'consumed') = (consumed_at is not null))
);
create unique index device_key_ceremony_one_active_authorization_idx
  on cloud_private.device_key_ceremony_authorizations (device_id)
  where state = 'authorized';
create trigger device_key_ceremony_authorizations_version
before update on cloud_private.device_key_ceremony_authorizations
for each row execute function cloud_private.bump_row_version();

create table cloud_private.device_key_ceremony_sessions (
  ceremony_id uuid primary key,
  authorization_id uuid not null unique references cloud_private.device_key_ceremony_authorizations(authorization_id) on delete cascade,
  operator_binding_id uuid not null references cloud_private.pairing_operator_bindings(id) on delete restrict,
  operation_id uuid not null unique,
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  ceremony_kind text not null check (ceremony_kind in ('rotate','re_pair')),
  current_key_version integer not null check (current_key_version > 0),
  next_key_version integer not null check (next_key_version = current_key_version + 1),
  prior_public_key_sha256 text not null check (prior_public_key_sha256 ~ '^[0-9a-f]{64}$'),
  new_public_key bytea not null check (octet_length(new_public_key) = 32),
  new_public_key_sha256 text not null unique check (new_public_key_sha256 ~ '^[0-9a-f]{64}$'),
  code_sha256 text not null unique check (code_sha256 ~ '^[0-9a-f]{64}$'),
  build_identity text not null check (char_length(build_identity) between 8 and 128),
  prior_key_signature_sha256 text check (prior_key_signature_sha256 is null or prior_key_signature_sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'pending' check (state in ('pending','challenged','consumed','expired')),
  expires_at timestamptz not null,
  created_at timestamptz not null default statement_timestamp(),
  consumed_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0),
  check (expires_at > created_at),
  check ((ceremony_kind = 'rotate') = (prior_key_signature_sha256 is not null)),
  check ((state = 'consumed') = (consumed_at is not null))
);
create trigger device_key_ceremony_sessions_version
before update on cloud_private.device_key_ceremony_sessions
for each row execute function cloud_private.bump_row_version();

create table cloud_private.device_key_ceremony_challenges (
  challenge_id uuid primary key,
  ceremony_id uuid not null references cloud_private.device_key_ceremony_sessions(ceremony_id) on delete cascade,
  challenge_value text not null check (
    char_length(challenge_value) between 22 and 128
    and challenge_value ~ '^[A-Za-z0-9_-]+$'
  ),
  challenge_sha256 text not null unique check (challenge_sha256 ~ '^[0-9a-f]{64}$'),
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  proof_sha256 text check (proof_sha256 is null or proof_sha256 ~ '^[0-9a-f]{64}$'),
  proof_request_sha256 text check (
    proof_request_sha256 is null or proof_request_sha256 ~ '^[0-9a-f]{64}$'
  ),
  issued_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  check (expires_at > issued_at),
  check ((proof_sha256 is null) = (proof_request_sha256 is null)),
  unique (ceremony_id, request_sha256)
);
create unique index device_key_ceremony_one_open_challenge_idx
  on cloud_private.device_key_ceremony_challenges (ceremony_id)
  where consumed_at is null;

alter table cloud_private.device_nonces
  add column nonce_sha256 text check (nonce_sha256 is null or nonce_sha256 ~ '^[0-9a-f]{64}$'),
  add column key_version integer,
  add column signature_sha256 text check (
    signature_sha256 is null or signature_sha256 ~ '^[0-9a-f]{64}$'
  ),
  add column method text check (method is null or method in ('DELETE','GET','PATCH','POST','PUT')),
  add column canonical_path text check (
    canonical_path is null or (char_length(canonical_path) between 1 and 512
      and canonical_path ~ '^/bridge/v1(/[A-Za-z0-9._~-]+)*$'
      and canonical_path !~ '(^|/)[.]{1,2}(/|$)')
  ),
  add column canonical_query text check (
    canonical_query is null or (char_length(canonical_query) <= 1024
      and canonical_query ~ '^([a-z_]+=[A-Za-z0-9._~-]+(&[a-z_]+=[A-Za-z0-9._~-]+)*)?$')
  ),
  add column body_sha256 text check (body_sha256 is null or body_sha256 ~ '^[0-9a-f]{64}$'),
  add column request_timestamp timestamptz;
update cloud_private.device_nonces
set nonce_sha256 = encode(pg_catalog.sha256(convert_to(nonce, 'UTF8')), 'hex'),
    key_version = 1,
    signature_sha256 = request_sha256,
    method = 'POST', canonical_path = '/bridge/v1/legacy', canonical_query = '',
    body_sha256 = request_sha256, request_timestamp = used_at
where nonce_sha256 is null;
alter table cloud_private.device_nonces
  alter column nonce_sha256 set not null,
  alter column key_version set not null,
  alter column signature_sha256 set not null,
  alter column method set not null,
  alter column canonical_path set not null,
  alter column canonical_query set not null,
  alter column body_sha256 set not null,
  alter column request_timestamp set not null,
  add foreign key (device_id, key_version)
    references cloud_private.device_key_versions(device_id, key_version) on delete cascade;
create unique index device_nonces_hash_once_idx
  on cloud_private.device_nonces (device_id, nonce_sha256);

-- Exact, nonnegative reservation/settlement dimensions. One logical reservation has one row per
-- dimension; uniqueness makes settlement/release/expiry retry-safe.
create table cloud_private.member_quota_counters (
  member_id uuid primary key references cloud_control.members(id) on delete cascade,
  usage_day date not null default (statement_timestamp() at time zone 'UTC')::date,
  usage_month date not null default date_trunc('month', statement_timestamp() at time zone 'UTC')::date,
  pending_ingress_bytes bigint not null default 0 check (pending_ingress_bytes >= 0),
  retained_source_files integer not null default 0 check (retained_source_files >= 0),
  active_jobs integer not null default 0 check (active_jobs >= 0),
  concurrent_ai_jobs integer not null default 0 check (concurrent_ai_jobs >= 0),
  provider_jobs_day integer not null default 0 check (provider_jobs_day >= 0),
  provider_tokens_reserved_day bigint not null default 0 check (provider_tokens_reserved_day >= 0),
  provider_tokens_used_day bigint not null default 0 check (provider_tokens_used_day >= 0),
  provider_microusd_reserved_month bigint not null default 0 check (provider_microusd_reserved_month >= 0),
  provider_microusd_used_month bigint not null default 0 check (provider_microusd_used_month >= 0),
  result_bytes_reserved bigint not null default 0 check (result_bytes_reserved >= 0),
  result_bytes_stored bigint not null default 0 check (result_bytes_stored >= 0),
  storage_bytes_reserved bigint not null default 0 check (storage_bytes_reserved >= 0),
  storage_bytes_stored bigint not null default 0 check (storage_bytes_stored >= 0),
  updated_at timestamptz not null default statement_timestamp(),
  row_version bigint not null default 1 check (row_version > 0)
);

create table cloud_private.global_quota_counters (
  singleton boolean primary key default true check (singleton),
  active_jobs integer not null default 0 check (active_jobs >= 0),
  concurrent_provider_jobs integer not null default 0 check (concurrent_provider_jobs >= 0),
  provider_microusd_reserved bigint not null default 0 check (provider_microusd_reserved >= 0),
  provider_microusd_used bigint not null default 0 check (provider_microusd_used >= 0),
  updated_at timestamptz not null default statement_timestamp(),
  row_version bigint not null default 1 check (row_version > 0)
);
insert into cloud_private.global_quota_counters (singleton) values (true)
on conflict (singleton) do nothing;

create table cloud_private.quota_ledger (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references cloud_control.members(id) on delete cascade,
  resource_kind text not null check (resource_kind in (
    'upload', 'job', 'provider_call', 'result_projection', 'storage_object'
  )),
  resource_id uuid not null,
  dimension text not null check (dimension in (
    'file_bytes', 'file_count', 'pending_ingress_bytes', 'retained_source_files',
    'active_jobs', 'concurrent_ai_jobs', 'provider_jobs', 'provider_tokens',
    'provider_microusd', 'result_bytes', 'storage_bytes'
  )),
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  reserved_amount bigint not null check (reserved_amount >= 0),
  actual_amount bigint check (actual_amount is null or actual_amount >= 0),
  state text not null default 'reserved'
    check (state in ('reserved', 'settled', 'released', 'expired')),
  reserved_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  finalized_at timestamptz,
  unique (member_id, resource_kind, resource_id, dimension),
  unique (member_id, idempotency_key, dimension),
  check (expires_at > reserved_at),
  check ((state = 'reserved') = (finalized_at is null)),
  check ((state = 'settled') = (actual_amount is not null))
);
create index quota_ledger_expiry_idx on cloud_private.quota_ledger (expires_at)
  where state = 'reserved';
create index quota_ledger_member_state_idx
  on cloud_private.quota_ledger (member_id, state, reserved_at);

create table cloud_private.provider_call_guards (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null,
  job_id uuid not null,
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  estimated_tokens bigint not null check (estimated_tokens >= 0),
  estimated_microusd bigint not null check (estimated_microusd >= 0),
  actual_tokens bigint check (actual_tokens is null or actual_tokens >= 0),
  actual_microusd bigint check (actual_microusd is null or actual_microusd >= 0),
  provider_result_sha256 text check (
    provider_result_sha256 is null or provider_result_sha256 ~ '^[0-9a-f]{64}$'
  ),
  uncertainty_reason text check (
    uncertainty_reason is null or uncertainty_reason in (
      'network_or_timeout_after_start','provider_usage_missing',
      'provider_usage_outside_authorization','provider_response_lost_after_start',
      'local_crash_after_provider_response','canonical_persistence_failed_after_response'
    )
  ),
  uncertainty_evidence_sha256 text check (
    uncertainty_evidence_sha256 is null or uncertainty_evidence_sha256 ~ '^[0-9a-f]{64}$'
  ),
  uncertainty_resolution_basis text check (
    uncertainty_resolution_basis is null or uncertainty_resolution_basis in (
      'exact_provider_dashboard','conservative_maximum','conservative_deletion_maximum'
    )
  ),
  uncertainty_resolution_evidence_sha256 text check (
    uncertainty_resolution_evidence_sha256 is null
      or uncertainty_resolution_evidence_sha256 ~ '^[0-9a-f]{64}$'
  ),
  state text not null default 'reserved' check (
    state in ('reserved','settled','released','uncertain','resolved_uncertain')
  ),
  reserved_at timestamptz not null default statement_timestamp(),
  finalized_at timestamptz,
  unique (job_id, idempotency_key),
  foreign key (job_id, member_id) references cloud_control.jobs(id, member_id) on delete cascade,
  check ((state = 'reserved') = (finalized_at is null)),
  check ((state = 'settled') = (provider_result_sha256 is not null)),
  check ((state in ('uncertain','resolved_uncertain')) = (uncertainty_reason is not null)),
  check ((state = 'resolved_uncertain') = (uncertainty_resolution_basis is not null
    and uncertainty_resolution_evidence_sha256 is not null))
);

alter table cloud_private.job_leases
  add column claim_envelope_sha256 text
    check (claim_envelope_sha256 is null or claim_envelope_sha256 ~ '^[0-9a-f]{64}$');

create table cloud_private.provider_execution_authorizations (
  id uuid primary key,
  guard_id uuid not null unique references cloud_private.provider_call_guards(id) on delete restrict,
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  job_id uuid not null,
  member_id uuid not null,
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  lease_token_sha256 text not null check (lease_token_sha256 ~ '^[0-9a-f]{64}$'),
  job_row_version bigint not null check (job_row_version > 0),
  claim_envelope_sha256 text not null check (claim_envelope_sha256 ~ '^[0-9a-f]{64}$'),
  profile_id uuid not null,
  profile_version integer not null check (profile_version > 0),
  profile_checksum text not null check (profile_checksum ~ '^[0-9a-f]{64}$'),
  release_id uuid,
  release_version integer check (release_version is null or release_version > 0),
  release_checksum text check (release_checksum is null or release_checksum ~ '^[0-9a-f]{64}$'),
  request_kind text not null check (request_kind in ('source_bounded_question','artifact_generation')),
  model_policy_id text not null check (model_policy_id ~ '^[A-Za-z0-9._:-]{3,128}$'),
  model_policy_checksum text not null check (model_policy_checksum ~ '^[0-9a-f]{64}$'),
  model_name text not null check (model_name ~ '^[A-Za-z0-9._:-]{3,128}$'),
  input_microusd_per_million_tokens bigint not null
    check (input_microusd_per_million_tokens between 0 and 100000000),
  output_microusd_per_million_tokens bigint not null
    check (output_microusd_per_million_tokens between 0 and 100000000),
  maximum_input_tokens bigint not null check (maximum_input_tokens between 1 and 200000),
  maximum_output_tokens bigint not null check (maximum_output_tokens between 1 and 100000),
  maximum_total_tokens bigint not null check (maximum_total_tokens between 1 and 300000),
  maximum_microusd bigint not null check (maximum_microusd between 1 and 100000000),
  authorization_sha256 text not null unique check (authorization_sha256 ~ '^[0-9a-f]{64}$'),
  -- Account deletion may quarantine an already-issued call for settlement only. It can never
  -- authorize a new provider call or permit result delivery in this state.
  settlement_only boolean not null default false,
  state text not null default 'authorized'
    check (state in ('authorized','settled','released','expired','uncertain','resolved_uncertain')),
  expires_at timestamptz not null,
  provider_request_sha256 text check (
    provider_request_sha256 is null or provider_request_sha256 ~ '^[0-9a-f]{64}$'
  ),
  provider_started_at timestamptz,
  provider_start_reconciled_at timestamptz,
  provider_start_operation_id uuid,
  provider_start_idempotency_key text check (
    provider_start_idempotency_key is null
      or char_length(provider_start_idempotency_key) between 16 and 200
  ),
  provider_start_body_sha256 text check (
    provider_start_body_sha256 is null or provider_start_body_sha256 ~ '^[0-9a-f]{64}$'
  ),
  provider_start_request_sha256 text check (
    provider_start_request_sha256 is null or provider_start_request_sha256 ~ '^[0-9a-f]{64}$'
  ),
  release_reason text check (
    release_reason is null or release_reason in (
      'expired_unused','aborted_before_provider_call','account_deletion','administrative'
    )
  ),
  release_evidence_sha256 text check (
    release_evidence_sha256 is null or release_evidence_sha256 ~ '^[0-9a-f]{64}$'
  ),
  release_operation_id uuid,
  release_idempotency_key text check (
    release_idempotency_key is null or char_length(release_idempotency_key) between 16 and 200
  ),
  release_body_sha256 text check (
    release_body_sha256 is null or release_body_sha256 ~ '^[0-9a-f]{64}$'
  ),
  settlement_job_row_version bigint check (
    settlement_job_row_version is null or settlement_job_row_version > 0
  ),
  settlement_job_status text check (
    settlement_job_status is null or settlement_job_status in (
      'draft','awaiting_upload','queued_cloud','leased','importing_local','accepted_local',
      'running_local','result_pending_delivery','completed','cancel_requested','cancelled',
      'failed_retryable','failed_terminal','expired','quarantined','suspended','deleting','deleted'
    )
  ),
  settlement_operation_id uuid,
  settlement_idempotency_key text check (
    settlement_idempotency_key is null
      or char_length(settlement_idempotency_key) between 16 and 200
  ),
  settlement_body_sha256 text check (
    settlement_body_sha256 is null or settlement_body_sha256 ~ '^[0-9a-f]{64}$'
  ),
  actual_input_tokens bigint check (actual_input_tokens is null or actual_input_tokens >= 0),
  actual_output_tokens bigint check (actual_output_tokens is null or actual_output_tokens >= 0),
  actual_total_tokens bigint check (actual_total_tokens is null or actual_total_tokens >= 0),
  actual_microusd bigint check (actual_microusd is null or actual_microusd >= 0),
  provider_result_sha256 text check (
    provider_result_sha256 is null or provider_result_sha256 ~ '^[0-9a-f]{64}$'
  ),
  uncertainty_reason text check (
    uncertainty_reason is null or uncertainty_reason in (
      'network_or_timeout_after_start','provider_usage_missing',
      'provider_usage_outside_authorization','provider_response_lost_after_start',
      'local_crash_after_provider_response','canonical_persistence_failed_after_response'
    )
  ),
  uncertainty_evidence_sha256 text check (
    uncertainty_evidence_sha256 is null or uncertainty_evidence_sha256 ~ '^[0-9a-f]{64}$'
  ),
  uncertainty_incident_id uuid references cloud_private.incident_records(id) on delete restrict,
  uncertainty_recorded_at timestamptz,
  uncertainty_idempotency_key text check (
    uncertainty_idempotency_key is null
      or char_length(uncertainty_idempotency_key) between 16 and 200
  ),
  uncertainty_body_sha256 text check (
    uncertainty_body_sha256 is null or uncertainty_body_sha256 ~ '^[0-9a-f]{64}$'
  ),
  uncertainty_resolution_basis text check (
    uncertainty_resolution_basis is null or uncertainty_resolution_basis in (
      'exact_provider_dashboard','conservative_maximum','conservative_deletion_maximum'
    )
  ),
  uncertainty_resolution_evidence_sha256 text check (
    uncertainty_resolution_evidence_sha256 is null
      or uncertainty_resolution_evidence_sha256 ~ '^[0-9a-f]{64}$'
  ),
  uncertainty_resolution_command_id uuid,
  uncertainty_resolution_command_sha256 text check (
    uncertainty_resolution_command_sha256 is null
      or uncertainty_resolution_command_sha256 ~ '^[0-9a-f]{64}$'
  ),
  created_at timestamptz not null default statement_timestamp(),
  finalized_at timestamptz,
  unique (device_id, idempotency_key),
  foreign key (job_id, member_id) references cloud_control.jobs(id, member_id) on delete cascade,
  foreign key (profile_id) references cloud_control.public_processing_profiles(id) on delete restrict,
  foreign key (release_id) references cloud_control.published_source_releases(id) on delete restrict,
  check ((release_id is null) = (release_version is null and release_checksum is null)),
  check (maximum_total_tokens = maximum_input_tokens + maximum_output_tokens),
  check (expires_at > created_at),
  check (
    (provider_started_at is null and provider_start_reconciled_at is null
      and provider_start_operation_id is null
      and provider_start_idempotency_key is null and provider_start_body_sha256 is null
      and provider_start_request_sha256 is null)
    or
    ((provider_started_at is not null) <> (provider_start_reconciled_at is not null)
      and provider_start_operation_id is not null
      and provider_start_idempotency_key is not null and provider_start_body_sha256 is not null
      and provider_start_request_sha256 is not null)
  ),
  check (
    (release_reason is null and release_evidence_sha256 is null
      and release_operation_id is null and release_idempotency_key is null
      and release_body_sha256 is null)
    or
    (release_reason is not null and release_evidence_sha256 is not null
      and release_operation_id is not null and release_idempotency_key is not null
      and release_body_sha256 is not null)
  ),
  check (
    settlement_operation_id is null and settlement_idempotency_key is null
      and settlement_body_sha256 is null and settlement_job_status is null
    or
    settlement_operation_id is not null and settlement_idempotency_key is not null
      and settlement_body_sha256 is not null and settlement_job_status is not null
  ),
  check (
    provider_started_at is null or state not in ('released','expired')
      or release_reason = 'aborted_before_provider_call'
  ),
  check ((state = 'authorized') = (finalized_at is null)),
  check ((state = 'settled') = (provider_result_sha256 is not null)),
  check ((state in ('uncertain','resolved_uncertain')) = (
    uncertainty_reason is not null and uncertainty_evidence_sha256 is not null
      and uncertainty_incident_id is not null and uncertainty_recorded_at is not null
      and uncertainty_idempotency_key is not null and uncertainty_body_sha256 is not null
  )),
  check ((state = 'resolved_uncertain') = (
    uncertainty_resolution_basis is not null
      and uncertainty_resolution_evidence_sha256 is not null
  )),
  check ((uncertainty_resolution_command_id is null)
    = (uncertainty_resolution_command_sha256 is null))
);
create index provider_execution_authorizations_expiry_idx
  on cloud_private.provider_execution_authorizations (expires_at)
  where state = 'authorized';
create unique index provider_execution_authorizations_one_callable_job_idx
  on cloud_private.provider_execution_authorizations (job_id)
  where state in ('authorized','settled');

create table cloud_private.delivery_records (
  delivery_id uuid primary key,
  job_id uuid not null,
  member_id uuid not null,
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  acceptance_evidence_sha256 text not null check (acceptance_evidence_sha256 ~ '^[0-9a-f]{64}$'),
  delivery_evidence_sha256 text not null unique check (delivery_evidence_sha256 ~ '^[0-9a-f]{64}$'),
  safe_projection_version text not null check (safe_projection_version = 'agng-result-v1'),
  safe_projection_sha256 text not null check (safe_projection_sha256 ~ '^[0-9a-f]{64}$'),
  result_sha256 text not null check (result_sha256 ~ '^[0-9a-f]{64}$'),
  result_bytes bigint not null check (result_bytes between 1 and 2097152),
  delivered_at timestamptz not null default statement_timestamp(),
  acknowledged_at timestamptz,
  foreign key (job_id, member_id) references cloud_control.jobs(id, member_id) on delete cascade,
  unique (job_id)
);

-- A delivery is prepared durably before any provider object write. The gateway may only create
-- this exact object, inspect an exact pre-existing object after a lost response, and then finalize.
create table cloud_private.egress_delivery_preparations (
  delivery_id uuid primary key,
  job_id uuid not null unique,
  member_id uuid not null,
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  operation_id uuid not null,
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  request_body_sha256 text not null check (request_body_sha256 ~ '^[0-9a-f]{64}$'),
  lease_token_sha256 text not null check (lease_token_sha256 ~ '^[0-9a-f]{64}$'),
  expected_job_row_version bigint not null check (expected_job_row_version > 0),
  artifact_type text not null check (artifact_type in (
    'chat', 'monograph', 'dictionary_entry', 'summary', 'synthesis',
    'mental_map', 'conceptual_framework', 'schema', 'outline', 'flowchart'
  )),
  storage_object_key text not null unique check (
    char_length(storage_object_key) between 20 and 512
    and storage_object_key ~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
    and storage_object_key !~ '(^|/)[.]{1,2}(/|$)'
  ),
  content_type text not null check (content_type = 'text/markdown'),
  result_sha256 text not null check (result_sha256 ~ '^[0-9a-f]{64}$'),
  result_bytes bigint not null check (result_bytes between 1 and 2097152),
  provenance_summary jsonb not null check (
    jsonb_typeof(provenance_summary) = 'object'
    and octet_length(provenance_summary::text) <= 262144
  ),
  acceptance_evidence_sha256 text not null
    check (acceptance_evidence_sha256 ~ '^[0-9a-f]{64}$'),
  delivery_evidence_sha256 text not null unique
    check (delivery_evidence_sha256 ~ '^[0-9a-f]{64}$'),
  safe_projection_version text not null check (safe_projection_version = 'agng-result-v1'),
  safe_projection_sha256 text not null check (safe_projection_sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'pending_write'
    check (state in ('pending_write','finalized','deleting','deleted')),
  inspection_sha256 text check (
    inspection_sha256 is null or inspection_sha256 ~ '^[0-9a-f]{64}$'
  ),
  artifact_id uuid,
  artifact_row_version bigint check (artifact_row_version is null or artifact_row_version > 0),
  prepared_at timestamptz not null default statement_timestamp(),
  write_not_after timestamptz not null,
  finalized_at timestamptz,
  deleted_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0),
  unique (device_id, operation_id),
  unique (device_id, idempotency_key),
  foreign key (job_id, member_id) references cloud_control.jobs(id, member_id) on delete cascade,
  check (write_not_after > prepared_at),
  check (state <> 'finalized' or (artifact_id is not null and artifact_row_version is not null)),
  check ((inspection_sha256 is null) = (artifact_id is null)),
  check ((artifact_id is null) = (artifact_row_version is null)),
  check ((artifact_id is null) = (finalized_at is null)),
  check (artifact_id is null or state in ('finalized','deleting','deleted')),
  check ((state = 'deleted') = (deleted_at is not null)),
  check (artifact_id is null or artifact_id = delivery_id)
);
create index egress_delivery_preparations_member_state_idx
  on cloud_private.egress_delivery_preparations (member_id, state, prepared_at);
create index egress_delivery_preparations_write_barrier_idx
  on cloud_private.egress_delivery_preparations (write_not_after)
  where state = 'pending_write';
create trigger egress_delivery_preparations_version
before update on cloud_private.egress_delivery_preparations
for each row execute function cloud_private.bump_row_version();

create table cloud_private.ingress_download_authorizations (
  id uuid primary key,
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  job_id uuid not null,
  member_id uuid not null,
  upload_id uuid not null,
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  lease_token_sha256 text not null check (lease_token_sha256 ~ '^[0-9a-f]{64}$'),
  job_row_version bigint not null check (job_row_version >= 0),
  storage_object_key text not null check (
    char_length(storage_object_key) between 20 and 512
    and storage_object_key ~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
    and storage_object_key !~ '(^|/)[.]{1,2}(/|$)'
  ),
  expected_bytes bigint not null check (expected_bytes between 1 and 10485760),
  expected_sha256 text not null check (expected_sha256 ~ '^[0-9a-f]{64}$'),
  expected_media_type text not null check (char_length(expected_media_type) between 1 and 100),
  expires_at timestamptz not null,
  created_at timestamptz not null default statement_timestamp(),
  unique (device_id, idempotency_key),
  foreign key (job_id, member_id) references cloud_control.jobs(id, member_id) on delete cascade,
  foreign key (upload_id, member_id) references cloud_control.uploads(id, member_id) on delete cascade,
  check (expires_at > created_at)
);
create index ingress_download_authorizations_expiry_idx
  on cloud_private.ingress_download_authorizations (expires_at);

create table cloud_private.local_control_commands (
  id uuid primary key default gen_random_uuid(),
  command_kind text not null check (command_kind in (
    'reconcile_local_job', 'retry_canonical_delivery', 'cancel_local_job',
    'delete_local_member_data'
  )),
  member_id uuid not null references cloud_control.members(id) on delete restrict,
  job_id uuid references cloud_control.jobs(id) on delete cascade,
  deletion_request_id uuid references cloud_control.deletion_requests(id) on delete cascade,
  command_sha256 text not null unique check (command_sha256 ~ '^[0-9a-f]{64}$'),
  target_row_version bigint check (target_row_version is null or target_row_version > 0),
  request_sha256 text check (request_sha256 is null or request_sha256 ~ '^[0-9a-f]{64}$'),
  event_sequence bigint not null check (event_sequence > 0),
  state text not null default 'pending' check (state in ('pending','leased','acknowledged','expired')),
  leased_device_id uuid references cloud_private.bridge_devices(id) on delete restrict,
  leased_at timestamptz,
  issued_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  acknowledged_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0),
  check (expires_at > issued_at),
  check ((state = 'leased') = (leased_device_id is not null and leased_at is not null)),
  check (
    (command_kind in ('reconcile_local_job','retry_canonical_delivery','cancel_local_job') and job_id is not null
      and deletion_request_id is null)
    or
    (command_kind = 'delete_local_member_data' and job_id is null
      and deletion_request_id is not null)
  )
);
create trigger local_control_commands_version
before update on cloud_private.local_control_commands
for each row execute function cloud_private.bump_row_version();

create table cloud_private.deletion_maintenance_claims (
  id uuid primary key default gen_random_uuid(),
  deletion_request_id uuid not null references cloud_control.deletion_requests(id) on delete cascade,
  member_id uuid not null references cloud_control.members(id) on delete restrict,
  phase text not null check (phase in ('ingress_storage','egress_storage','identity_mapping')),
  object_key text check (
    object_key is null or (char_length(object_key) between 20 and 512
      and object_key ~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
      and object_key !~ '(^|/)[.]{1,2}(/|$)')
  ),
  identity_mapping_id uuid references cloud_private.identity_mappings(id) on delete set null,
  target_sha256 text not null check (target_sha256 ~ '^[0-9a-f]{64}$'),
  claim_token_sha256 text not null unique check (claim_token_sha256 ~ '^[0-9a-f]{64}$'),
  expected_deletion_row_version bigint not null check (expected_deletion_row_version > 0),
  attempt integer not null check (attempt between 1 and 10),
  state text not null default 'leased'
    check (state in ('leased','complete','retry_scheduled','expired')),
  outcome text check (outcome is null or outcome in ('applied','already_absent')),
  safe_code text check (safe_code is null or safe_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  claimed_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  finalized_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0),
  unique (deletion_request_id, phase, target_sha256, attempt),
  check (expires_at > claimed_at),
  check ((phase = 'identity_mapping') = (identity_mapping_id is not null and object_key is null)),
  check ((phase <> 'identity_mapping') = (object_key is not null and identity_mapping_id is null)),
  check ((state = 'leased') = (finalized_at is null))
);
create unique index deletion_maintenance_one_active_target_idx
  on cloud_private.deletion_maintenance_claims (deletion_request_id, phase, target_sha256)
  where state = 'leased';
create trigger deletion_maintenance_claims_version
before update on cloud_private.deletion_maintenance_claims
for each row execute function cloud_private.bump_row_version();

-- Ordinary retention/import cleanup is deliberately separate from account deletion. Claims carry
-- one exact private Storage key; no worker may list a bucket or infer a path from a public record.
create table cloud_private.ordinary_storage_cleanup_claims (
  id uuid primary key default gen_random_uuid(),
  cleanup_id uuid not null references cloud_private.cleanup_queue(id) on delete cascade,
  member_id uuid not null references cloud_control.members(id) on delete restrict,
  resource_id uuid not null,
  storage_bucket text not null check (storage_bucket in ('ingress','egress')),
  storage_object_type text not null check (
    storage_object_type in ('member_upload','result_artifact','member_export','orphaned_delivery')
  ),
  exact_object_key text not null check (
    char_length(exact_object_key) between 20 and 512
    and exact_object_key ~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
    and exact_object_key !~ '(^|/)[.]{1,2}(/|$)'
  ),
  target_sha256 text not null check (target_sha256 ~ '^[0-9a-f]{64}$'),
  claim_token_sha256 text not null unique check (claim_token_sha256 ~ '^[0-9a-f]{64}$'),
  expected_resource_row_version bigint not null check (expected_resource_row_version > 0),
  expected_cleanup_row_version bigint not null check (expected_cleanup_row_version > 0),
  cleanup_pass text not null check (cleanup_pass in ('prompt_delete','barrier_sweep')),
  attempt integer not null check (attempt between 1 and 10),
  state text not null default 'leased'
    check (state in ('leased','complete','retry_scheduled','expired')),
  outcome text check (outcome is null or outcome in ('applied','already_absent')),
  safe_code text check (safe_code is null or safe_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  claimed_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  finalized_at timestamptz,
  canonical_response jsonb check (
    canonical_response is null or (
      jsonb_typeof(canonical_response) = 'object'
      and octet_length(canonical_response::text) <= 4096
    )
  ),
  row_version bigint not null default 1 check (row_version > 0),
  unique (cleanup_id, attempt),
  check (expires_at > claimed_at),
  check ((storage_bucket = 'ingress') = (storage_object_type = 'member_upload')),
  check ((state = 'leased') = (finalized_at is null)),
  check ((canonical_response is not null) = (state in ('complete','retry_scheduled')))
);
create unique index ordinary_storage_cleanup_one_active_target_idx
  on cloud_private.ordinary_storage_cleanup_claims (cleanup_id)
  where state = 'leased';
create trigger ordinary_storage_cleanup_claims_version
before update on cloud_private.ordinary_storage_cleanup_claims
for each row execute function cloud_private.bump_row_version();

create function cloud_private.enqueue_ordinary_storage_cleanup_v2(
  p_storage_bucket text, p_storage_object_type text, p_resource_id uuid,
  p_member_id uuid, p_exact_object_key text, p_cleanup_reason text,
  p_write_barrier_not_before timestamptz
)
returns uuid language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_cleanup_id uuid;
  v_object_kind text;
  v_existing cloud_private.cleanup_queue%rowtype;
begin
  if p_storage_bucket not in ('ingress','egress')
    or p_storage_object_type not in ('member_upload','result_artifact','member_export','orphaned_delivery')
    or (p_storage_bucket = 'ingress') <> (p_storage_object_type = 'member_upload')
    or p_resource_id is null or p_member_id is null
    or char_length(p_exact_object_key) not between 20 and 512
    or p_exact_object_key !~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
    or p_exact_object_key ~ '(^|/)[.]{1,2}(/|$)'
    or p_cleanup_reason not in (
      'import_completed','retention_expired','quarantined','owner_requested','orphaned_delivery'
    ) or p_write_barrier_not_before is null then
    raise exception 'invalid ordinary storage cleanup target' using errcode = '22023';
  end if;
  v_object_kind := case when p_storage_bucket = 'ingress'
    then 'ingress_object' else 'egress_object' end;
  insert into cloud_private.cleanup_queue (
    member_id, object_kind, object_id, object_key_sha256, state, not_before,
    storage_bucket, storage_object_type, exact_object_key, cleanup_reason,
    write_barrier_not_before
  ) values (
    p_member_id, v_object_kind, p_resource_id,
    encode(pg_catalog.sha256(convert_to(p_exact_object_key, 'UTF8')), 'hex'),
    'pending', p_write_barrier_not_before, p_storage_bucket, p_storage_object_type,
    p_exact_object_key, p_cleanup_reason, p_write_barrier_not_before
  ) on conflict (object_kind, object_id) where object_id is not null do nothing
  returning id into v_cleanup_id;
  if v_cleanup_id is null then
    select queue.* into strict v_existing from cloud_private.cleanup_queue queue
    where queue.object_kind = v_object_kind and queue.object_id = p_resource_id
    for update;
    if v_existing.member_id is distinct from p_member_id
      or v_existing.storage_bucket is distinct from p_storage_bucket
      or v_existing.storage_object_type is distinct from p_storage_object_type
      or v_existing.exact_object_key is distinct from p_exact_object_key
      or v_existing.object_key_sha256 is distinct from encode(pg_catalog.sha256(
        convert_to(p_exact_object_key, 'UTF8')), 'hex') then
      raise exception 'ordinary storage cleanup target conflict' using errcode = '23505';
    end if;
    update cloud_private.cleanup_queue queue set
      not_before = greatest(queue.not_before, p_write_barrier_not_before),
      write_barrier_not_before = greatest(
        queue.write_barrier_not_before, p_write_barrier_not_before
      )
    where queue.id = v_existing.id and queue.state <> 'complete'
    returning queue.id into v_cleanup_id;
    v_cleanup_id := coalesce(v_cleanup_id, v_existing.id);
  end if;
  return v_cleanup_id;
end
$function$;

-- Compatibility normalization for older internal enqueue routines. It never trusts a supplied
-- digest: the exact key, bucket, type, reason, and barrier are derived from the locked resource.
create function cloud_private.normalize_storage_cleanup_enqueue_v2()
returns trigger language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_upload cloud_control.uploads%rowtype;
  v_artifact cloud_control.artifacts%rowtype;
begin
  if new.object_kind = 'ingress_object' then
    select upload.* into v_upload from cloud_control.uploads upload
    where upload.id = new.object_id;
    if not found then
      raise exception 'ingress cleanup resource is unavailable' using errcode = '23503';
    end if;
    new.member_id := v_upload.member_id;
    new.storage_bucket := coalesce(new.storage_bucket, 'ingress');
    new.storage_object_type := coalesce(new.storage_object_type, 'member_upload');
    new.exact_object_key := coalesce(new.exact_object_key, v_upload.storage_object_key);
    new.object_key_sha256 := encode(pg_catalog.sha256(
      convert_to(v_upload.storage_object_key, 'UTF8')), 'hex');
    new.cleanup_reason := coalesce(new.cleanup_reason, case
      when v_upload.state = 'quarantined' then 'quarantined'
      when v_upload.state = 'imported' then 'import_completed'
      when v_upload.state = 'deleting' then 'owner_requested'
      else 'retention_expired' end);
    new.write_barrier_not_before := coalesce(new.write_barrier_not_before, new.not_before);
    new.not_before := greatest(new.not_before, new.write_barrier_not_before);
  elsif new.object_kind = 'egress_object' then
    if new.storage_object_type = 'orphaned_delivery' then
      perform 1 from cloud_private.egress_delivery_preparations preparation
      where preparation.delivery_id = new.object_id
        and preparation.member_id = new.member_id
        and preparation.storage_object_key = new.exact_object_key;
      if not found then
        raise exception 'orphaned egress preparation is unavailable' using errcode = '23503';
      end if;
      new.storage_bucket := 'egress';
      new.cleanup_reason := 'orphaned_delivery';
      new.object_key_sha256 := encode(pg_catalog.sha256(
        convert_to(new.exact_object_key, 'UTF8')), 'hex');
    else
      select artifact.* into v_artifact from cloud_control.artifacts artifact
      where artifact.id = new.object_id;
      if not found then
        raise exception 'egress cleanup resource is unavailable' using errcode = '23503';
      end if;
      new.member_id := v_artifact.member_id;
    new.storage_bucket := coalesce(new.storage_bucket, 'egress');
    new.storage_object_type := coalesce(new.storage_object_type, 'result_artifact');
    new.exact_object_key := coalesce(new.exact_object_key, v_artifact.storage_object_key);
      new.object_key_sha256 := encode(pg_catalog.sha256(
        convert_to(v_artifact.storage_object_key, 'UTF8')), 'hex');
      new.cleanup_reason := coalesce(new.cleanup_reason,
        case when v_artifact.state = 'quarantined' then 'quarantined'
          else 'retention_expired' end);
    end if;
    new.write_barrier_not_before := coalesce(new.write_barrier_not_before, new.not_before);
    new.not_before := greatest(new.not_before, new.write_barrier_not_before);
  end if;
  return new;
end
$function$;
create trigger cleanup_queue_normalize_storage_v2
before insert on cloud_private.cleanup_queue
for each row execute function cloud_private.normalize_storage_cleanup_enqueue_v2();

-- A pseudonymous, monotonic change stream makes bounded control pagination lossless.
-- It contains only target IDs and row versions; no identity, display, request, or result body.
create table cloud_private.control_change_log (
  sequence bigint generated always as identity primary key,
  resource_kind text not null check (resource_kind in (
    'member','upload','job','device','quota_profile','processing_profile','source_release','deletion','outbox'
  )),
  resource_id uuid not null,
  row_version bigint not null check (row_version > 0),
  changed_at timestamptz not null default statement_timestamp()
);
create index control_change_log_resource_idx
  on cloud_private.control_change_log (resource_kind, resource_id, sequence desc);

create function cloud_private.record_control_change_v2()
returns trigger language plpgsql volatile security definer set search_path = ''
as $function$
begin
  insert into cloud_private.control_change_log (resource_kind, resource_id, row_version)
  values (tg_argv[0], new.id, new.row_version);
  return new;
end
$function$;
create trigger members_control_change after insert or update on cloud_control.members
for each row execute function cloud_private.record_control_change_v2('member');
create trigger uploads_control_change after insert or update on cloud_control.uploads
for each row execute function cloud_private.record_control_change_v2('upload');
create trigger jobs_control_change after insert or update on cloud_control.jobs
for each row execute function cloud_private.record_control_change_v2('job');
create trigger devices_control_change after insert or update on cloud_private.bridge_devices
for each row execute function cloud_private.record_control_change_v2('device');
create trigger quota_profiles_control_change after insert or update on cloud_control.quota_profiles
for each row execute function cloud_private.record_control_change_v2('quota_profile');
create trigger profiles_control_change after insert or update on cloud_control.public_processing_profiles
for each row execute function cloud_private.record_control_change_v2('processing_profile');
create trigger releases_control_change after insert or update on cloud_control.published_source_releases
for each row execute function cloud_private.record_control_change_v2('source_release');
create trigger deletions_control_change after insert or update on cloud_control.deletion_requests
for each row execute function cloud_private.record_control_change_v2('deletion');
create trigger outbox_control_change after insert or update on cloud_private.local_control_commands
for each row execute function cloud_private.record_control_change_v2('outbox');

insert into cloud_private.control_change_log (resource_kind, resource_id, row_version)
select 'member', id, row_version from cloud_control.members
union all select 'upload', id, row_version from cloud_control.uploads
union all select 'job', id, row_version from cloud_control.jobs
union all select 'device', id, row_version from cloud_private.bridge_devices
union all select 'quota_profile', id, row_version from cloud_control.quota_profiles
union all select 'processing_profile', id, row_version from cloud_control.public_processing_profiles
union all select 'source_release', id, row_version from cloud_control.published_source_releases
union all select 'deletion', id, row_version from cloud_control.deletion_requests
union all select 'outbox', id, row_version from cloud_private.local_control_commands;

create or replace function cloud_private.request_job_cancellation(
  p_job_id uuid, p_expected_row_version bigint, p_request_sha256 text
)
returns table (job_id uuid, status text, row_version bigint)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_job cloud_control.jobs%rowtype;
  v_existing cloud_private.idempotency_records%rowtype;
  v_next_status text;
  v_row_version bigint;
  v_command_sha256 text;
begin
  if v_member_id is null then raise exception 'member context is missing' using errcode = '42501'; end if;
  if p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid request digest' using errcode = '22023';
  end if;
  select record.* into v_existing from cloud_private.idempotency_records record
  where record.member_id = v_member_id and record.operation = 'cancel_job'
    and record.idempotency_key = 'cancel-' || p_request_sha256;
  if found then
    if v_existing.request_sha256 <> p_request_sha256
      or v_existing.resource_id <> p_job_id then
      raise exception 'cancellation idempotency conflict' using errcode = '23505';
    end if;
    return query select job.id, job.status, job.row_version
    from cloud_control.jobs job where job.id = p_job_id and job.member_id = v_member_id;
    return;
  end if;
  select job.* into v_job from cloud_control.jobs job
  where job.id = p_job_id and job.member_id = v_member_id for update;
  if not found or v_job.row_version <> p_expected_row_version then
    raise exception 'job version conflict' using errcode = '40001';
  end if;
  if v_job.status in ('draft','awaiting_upload','queued_cloud') then
    v_next_status := 'cancelled';
  elsif v_job.status in ('leased','importing_local','accepted_local','running_local') then
    v_next_status := 'cancel_requested';
  else
    raise exception 'job cannot be cancelled in current state' using errcode = '55000';
  end if;
  update cloud_control.jobs job set status = v_next_status where job.id = p_job_id
  returning job.row_version into v_row_version;
  insert into cloud_control.job_events (
    job_id, member_id, sequence, event_type, safe_stage
  ) values (
    p_job_id, v_member_id, cloud_private.next_job_event_sequence(p_job_id),
    'cancellation_requested', v_next_status
  );
  if v_next_status = 'cancel_requested' then
    v_command_sha256 := encode(pg_catalog.sha256(convert_to(
      'agng-local-cancel-v1|' || p_job_id::text || '|' || v_member_id::text || '|' ||
      v_row_version::text || '|' || p_request_sha256, 'UTF8')), 'hex');
    insert into cloud_private.local_control_commands (
      command_kind, member_id, job_id, command_sha256, target_row_version,
      request_sha256, event_sequence, expires_at
    ) values (
      'cancel_local_job', v_member_id, p_job_id, v_command_sha256, v_row_version,
      p_request_sha256, v_row_version, statement_timestamp() + interval '7 days'
    );
  end if;
  insert into cloud_private.idempotency_records (
    member_id, operation, idempotency_key, request_sha256, resource_kind,
    resource_id, expires_at
  ) values (
    v_member_id, 'cancel_job', 'cancel-' || p_request_sha256, p_request_sha256,
    'job', p_job_id, statement_timestamp() + interval '30 days'
  );
  insert into cloud_private.audit_events (
    member_id, actor_kind, action, resource_kind, resource_id, request_sha256
  ) values (
    v_member_id, 'member', 'job_cancellation_requested', 'job', p_job_id,
    p_request_sha256
  );
  return query select p_job_id, v_next_status, v_row_version;
end
$function$;

-- Full command evidence is retained independently of the older, narrower owner command
-- table. The device/idempotency uniqueness prevents a command from being re-bound to a
-- different intent while preserving retry-safe receipts.
create table cloud_private.owner_command_evidence_v2 (
  command_id uuid primary key,
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  command_kind text not null check (command_kind ~ '^[a-z][a-z0-9_]{1,63}$'),
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  command_sha256 text not null check (command_sha256 ~ '^[0-9a-f]{64}$'),
  actor_evidence_sha256 text not null check (actor_evidence_sha256 ~ '^[0-9a-f]{64}$'),
  expected_before_sha256 text not null check (expected_before_sha256 ~ '^[0-9a-f]{64}$'),
  intended_after_sha256 text not null check (intended_after_sha256 ~ '^[0-9a-f]{64}$'),
  reason_code text not null check (reason_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  outcome text not null check (outcome in ('applied','idempotent','rejected')),
  resulting_row_version bigint check (resulting_row_version is null or resulting_row_version >= 0),
  created_at timestamptz not null default statement_timestamp(),
  unique (device_id, idempotency_key)
);
create index owner_command_evidence_v2_device_created_idx
  on cloud_private.owner_command_evidence_v2 (device_id, created_at desc);
create table cloud_private.owner_action_requests_v2 (
  id uuid primary key,
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  action_kind text not null check (action_kind in (
    'inspect_bounded_audit','export_member_data','reconcile_cleanup'
  )),
  target_kind text not null check (target_kind ~ '^[a-z][a-z0-9_]{1,63}$'),
  target_id uuid not null,
  expected_target_row_version bigint not null check (expected_target_row_version >= 0),
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  command_sha256 text not null check (command_sha256 ~ '^[0-9a-f]{64}$'),
  state text not null check (state in ('queued','applied','failed_retryable')),
  result_json jsonb check (
    result_json is null or (jsonb_typeof(result_json) = 'object'
      and octet_length(result_json::text) <= 65536)
  ),
  result_sha256 text check (result_sha256 is null or result_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default statement_timestamp(),
  completed_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0),
  unique (device_id, idempotency_key),
  check ((state = 'applied') = (result_json is not null and result_sha256 is not null
    and completed_at is not null))
);
create index owner_action_requests_v2_state_created_idx
  on cloud_private.owner_action_requests_v2 (state, created_at);
create trigger owner_action_requests_v2_version
before update on cloud_private.owner_action_requests_v2
for each row execute function cloud_private.bump_row_version();

create table cloud_private.owner_export_preparations (
  export_id uuid primary key,
  operation_id uuid not null,
  command_id uuid not null unique,
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  member_id uuid not null references cloud_control.members(id) on delete restrict,
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  command_sha256 text not null check (command_sha256 ~ '^[0-9a-f]{64}$'),
  expected_member_row_version bigint not null check (expected_member_row_version > 0),
  storage_object_key text not null unique check (
    char_length(storage_object_key) between 20 and 512
    and storage_object_key ~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
    and storage_object_key !~ '(^|/)[.]{1,2}(/|$)'
  ),
  content_type text not null check (content_type = 'application/json'),
  document_json jsonb check (
    document_json is null or (jsonb_typeof(document_json) = 'object'
    and octet_length(document_json::text) <= 2097152)
  ),
  document_sha256 text not null check (document_sha256 ~ '^[0-9a-f]{64}$'),
  document_bytes bigint not null check (document_bytes between 1 and 2097152),
  record_count integer not null check (record_count between 0 and 10000),
  state text not null default 'prepared'
    check (state in ('prepared','leased','failed_retryable','failed_terminal','finalized','deleting','deleted')),
  claim_id uuid,
  claim_token_sha256 text check (
    claim_token_sha256 is null or claim_token_sha256 ~ '^[0-9a-f]{64}$'
  ),
  claim_attempt integer not null default 0 check (claim_attempt between 0 and 10),
  claim_expires_at timestamptz,
  expected_action_row_version bigint check (
    expected_action_row_version is null or expected_action_row_version > 0
  ),
  safe_failure_code text check (
    safe_failure_code is null or safe_failure_code ~ '^[a-z][a-z0-9_]{1,63}$'
  ),
  prepared_at timestamptz not null default statement_timestamp(),
  write_not_after timestamptz not null,
  finalized_at timestamptz,
  retention_expires_at timestamptz,
  deleted_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0),
  unique (device_id, operation_id),
  unique (device_id, idempotency_key),
  check (write_not_after > prepared_at),
  check ((claim_id is null) = (claim_token_sha256 is null and claim_expires_at is null)),
  check (state <> 'finalized' or (finalized_at is not null
    and retention_expires_at is not null and deleted_at is null)),
  check ((finalized_at is null) = (retention_expires_at is null)),
  check ((state = 'deleted') = (deleted_at is not null))
);
create index owner_export_preparations_member_state_idx
  on cloud_private.owner_export_preparations (member_id, state, prepared_at desc);
create trigger owner_export_preparations_version
before update on cloud_private.owner_export_preparations
for each row execute function cloud_private.bump_row_version();
create table cloud_private.owner_export_claim_receipts (
  claim_id uuid primary key,
  export_id uuid not null references cloud_private.owner_export_preparations(export_id) on delete cascade,
  command_id uuid not null references cloud_private.owner_action_requests_v2(id) on delete cascade,
  claim_token_sha256 text not null check (claim_token_sha256 ~ '^[0-9a-f]{64}$'),
  resolution_kind text not null check (resolution_kind in (
    'finalized','deletion_cleanup_required','retry_scheduled','failed_terminal'
  )),
  observed_object_key text,
  observed_content_type text,
  observed_bytes bigint,
  observed_sha256 text,
  safe_code text check (safe_code is null or safe_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  canonical_response jsonb not null check (
    jsonb_typeof(canonical_response) = 'object'
    and octet_length(canonical_response::text) <= 65536
  ),
  completed_at timestamptz not null default statement_timestamp(),
  check ((resolution_kind in ('finalized','deletion_cleanup_required')) =
    (observed_object_key is not null and observed_content_type is not null
      and observed_bytes is not null and observed_sha256 is not null)),
  check ((resolution_kind in ('retry_scheduled','failed_terminal')) = (safe_code is not null))
);
create index owner_export_claim_receipts_export_idx
  on cloud_private.owner_export_claim_receipts (export_id, completed_at desc);
create index local_control_commands_pending_idx
  on cloud_private.local_control_commands (state, issued_at) where state = 'pending';

-- Transaction-local identity and paired-device seams. Application code verifies Ed25519 with the
-- returned key while the row lock is held, then consumes the nonce in the same transaction.
create function cloud_private.lock_active_device_key(
  p_device_id uuid, p_key_version integer
)
returns table (
  public_key bytea, public_key_sha256 text, protocol_major integer,
  protocol_minor integer, build_identity text
)
language plpgsql volatile security definer set search_path = ''
as $function$
begin
  if p_device_id is null or p_key_version < 1 then
    raise exception 'invalid device key selector' using errcode = '22023';
  end if;
  return query
  select key.public_key, key.public_key_sha256, device.protocol_major,
    device.protocol_minor, device.build_identity
  from cloud_private.bridge_devices as device
  join cloud_private.device_key_versions as key
    on key.device_id = device.id and key.key_version = p_key_version
  where device.id = p_device_id and device.status = 'active' and device.revoked_at is null
    and device.current_key_version = p_key_version and key.state = 'active'
  for update of device, key;
  if not found then
    raise exception 'active device key not found' using errcode = '42501';
  end if;
end
$function$;

create function cloud_private.consume_verified_device_request(
  p_device_id uuid, p_key_version integer, p_nonce_sha256 text,
  p_request_sha256 text, p_signature_sha256 text, p_method text,
  p_canonical_path text, p_canonical_query text, p_body_sha256 text,
  p_request_timestamp timestamptz, p_protocol_major integer
)
returns void
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_device cloud_private.bridge_devices%rowtype;
begin
  select device.* into v_device from cloud_private.bridge_devices as device
  where device.id = p_device_id for update;
  if not found or v_device.status <> 'active' or v_device.revoked_at is not null
    or v_device.current_key_version <> p_key_version
    or v_device.protocol_major <> p_protocol_major then
    raise exception 'device request is not authorized' using errcode = '42501';
  end if;
  if p_nonce_sha256 !~ '^[0-9a-f]{64}$' or p_request_sha256 !~ '^[0-9a-f]{64}$'
    or p_signature_sha256 !~ '^[0-9a-f]{64}$' or p_body_sha256 !~ '^[0-9a-f]{64}$'
    or p_method not in ('DELETE','GET','PATCH','POST','PUT')
    or p_canonical_path !~ '^/bridge/v1(/[A-Za-z0-9._~-]+)*$'
    or p_canonical_path ~ '(^|/)[.]{1,2}(/|$)'
    or p_canonical_query !~ '^([a-z_]+=[A-Za-z0-9._~-]+(&[a-z_]+=[A-Za-z0-9._~-]+)*)?$'
    or abs(extract(epoch from (statement_timestamp() - p_request_timestamp))) > 300 then
    raise exception 'invalid signed request metadata' using errcode = '22023';
  end if;
  insert into cloud_private.device_nonces (
    device_id, nonce, nonce_sha256, request_sha256, key_version, signature_sha256,
    method, canonical_path, canonical_query, body_sha256, request_timestamp, expires_at
  ) values (
    p_device_id, p_nonce_sha256, p_nonce_sha256, p_request_sha256, p_key_version,
    p_signature_sha256, p_method, p_canonical_path, p_canonical_query, p_body_sha256,
    p_request_timestamp, greatest(p_request_timestamp + interval '10 minutes',
      statement_timestamp() + interval '5 minutes')
  );
  perform pg_catalog.set_config('app.current_device_id', p_device_id::text, true);
  perform pg_catalog.set_config('app.current_device_key_version', p_key_version::text, true);
end
$function$;

create function cloud_private.cleanup_expired_device_nonces(p_limit integer default 500)
returns integer
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_count integer; v_more integer;
begin
  if p_limit not between 1 and 5000 then
    raise exception 'invalid cleanup limit' using errcode = '22023';
  end if;
  with expired as (
    select nonce.device_id, nonce.nonce from cloud_private.device_nonces as nonce
    where nonce.expires_at <= statement_timestamp()
    order by nonce.expires_at limit p_limit for update skip locked
  )
  delete from cloud_private.device_nonces as nonce using expired
  where nonce.device_id = expired.device_id and nonce.nonce = expired.nonce;
  get diagnostics v_count = row_count;
  return v_count;
end
$function$;

create function cloud_private.create_pairing_session(
  p_session_id uuid, p_code_sha256 text, p_proposed_device_id uuid, p_public_key bytea,
  p_public_key_sha256 text, p_protocol_major integer, p_protocol_minor integer,
  p_build_identity text, p_expires_at timestamptz
)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_subject_sha256 text := cloud_private.current_pairing_subject_sha256();
  v_binding_id uuid; v_session_id uuid := p_session_id;
  v_existing cloud_private.pairing_sessions%rowtype;
begin
  select binding.id into v_binding_id from cloud_private.pairing_operator_bindings as binding
  where binding.subject_sha256 = v_subject_sha256 and binding.state = 'active' for update;
  if not found or p_session_id is null or p_code_sha256 !~ '^[0-9a-f]{64}$' or octet_length(p_public_key) <> 32
    or p_public_key_sha256 !~ '^[0-9a-f]{64}$'
    or encode(pg_catalog.sha256(p_public_key), 'hex') <> p_public_key_sha256
    or p_protocol_major < 1 or p_protocol_minor < 0
    or char_length(p_build_identity) not between 8 and 128
    or p_expires_at <= statement_timestamp()
    or p_expires_at > statement_timestamp() + interval '15 minutes' then
    raise exception 'invalid or unauthorized pairing session' using errcode = '42501';
  end if;
  select session.* into v_existing from cloud_private.pairing_sessions session
  where session.id = p_session_id for update;
  if found then
    if v_existing.operator_binding_id <> v_binding_id
      or v_existing.proposed_device_id <> p_proposed_device_id
      or v_existing.code_sha256 <> p_code_sha256
      or v_existing.public_key <> p_public_key
      or v_existing.public_key_sha256 <> p_public_key_sha256
      or v_existing.key_version <> 1
      or v_existing.protocol_major <> p_protocol_major
      or v_existing.protocol_minor <> p_protocol_minor
      or v_existing.build_identity <> p_build_identity
      or v_existing.expires_at <> p_expires_at
      or v_existing.state not in ('pending','challenged') then
      raise exception 'pairing session idempotency conflict' using errcode = '23505';
    end if;
    return v_existing.id;
  end if;
  if exists (
    select 1 from cloud_private.pairing_sessions session
    where session.proposed_device_id = p_proposed_device_id
      or session.code_sha256 = p_code_sha256
      or session.public_key_sha256 = p_public_key_sha256
  ) then
    raise exception 'pairing session identity conflict' using errcode = '23505';
  end if;
  if exists (select 1 from cloud_private.pairing_sessions as session
    where session.operator_binding_id = v_binding_id
      and session.state in ('pending','challenged') and session.expires_at > statement_timestamp()) then
    raise exception 'active pairing session already exists' using errcode = '55000';
  end if;
  insert into cloud_private.pairing_sessions (
    id, operator_binding_id, proposed_device_id, code_sha256, public_key,
    public_key_sha256, protocol_major, protocol_minor, build_identity, expires_at
  ) values (
    v_session_id, v_binding_id, p_proposed_device_id, p_code_sha256, p_public_key,
    p_public_key_sha256, p_protocol_major, p_protocol_minor, p_build_identity, p_expires_at
  );
  return v_session_id;
end
$function$;

create function cloud_private.bind_pairing_operator(
  p_netlify_subject text, p_subject_sha256 text, p_authorization_sha256 text
)
returns table (binding_id uuid, created boolean)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_binding_id uuid;
begin
  if cloud_private.current_pairing_subject_sha256() is distinct from p_subject_sha256
    or p_netlify_subject is null or char_length(p_netlify_subject) not between 8 and 255
    or p_subject_sha256 !~ '^[0-9a-f]{64}$' or p_authorization_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'verified station-pairer context required' using errcode = '42501';
  end if;
  select binding.id into v_binding_id from cloud_private.pairing_operator_bindings binding
  where binding.subject_sha256 = p_subject_sha256 for update;
  if found then
    if exists (select 1 from cloud_private.pairing_operator_bindings binding
      where binding.id = v_binding_id and binding.netlify_subject = p_netlify_subject
        and binding.state = 'active') then
      return query select v_binding_id, false; return;
    end if;
    raise exception 'pairing authority is not reusable' using errcode = '42501';
  end if;
  if exists (select 1 from cloud_private.pairing_operator_bindings where state = 'active') then
    raise exception 'an active pairing operator already exists' using errcode = '55000';
  end if;
  v_binding_id := gen_random_uuid();
  insert into cloud_private.pairing_operator_bindings (id, netlify_subject, subject_sha256)
  values (v_binding_id, p_netlify_subject, p_subject_sha256);
  insert into cloud_private.audit_events (actor_kind, action, resource_kind, resource_id, request_sha256)
  values ('identity_event', 'pairing_operator_bound', 'pairing_operator', v_binding_id,
    p_authorization_sha256);
  return query select v_binding_id, true;
end
$function$;

create function cloud_private.issue_pairing_challenge(
  p_session_id uuid, p_code_sha256 text, p_challenge_sha256 text,
  p_request_sha256 text, p_expires_at timestamptz
)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_subject_sha256 text := cloud_private.current_pairing_subject_sha256();
  v_session cloud_private.pairing_sessions%rowtype; v_challenge_id uuid := gen_random_uuid();
begin
  select session.* into v_session from cloud_private.pairing_sessions as session
  join cloud_private.pairing_operator_bindings as binding on binding.id = session.operator_binding_id
  where session.id = p_session_id and binding.subject_sha256 = v_subject_sha256
    and binding.state = 'active' for update of session, binding;
  if not found or v_session.state not in ('pending','challenged')
    or v_session.expires_at <= statement_timestamp() or v_session.failed_attempts >= 5
    or v_session.code_sha256 <> p_code_sha256 or p_challenge_sha256 !~ '^[0-9a-f]{64}$'
    or p_request_sha256 !~ '^[0-9a-f]{64}$' or p_expires_at <= statement_timestamp()
    or p_expires_at > least(v_session.expires_at, statement_timestamp() + interval '5 minutes') then
    if found then
      update cloud_private.pairing_sessions set failed_attempts = least(failed_attempts + 1, 5),
        state = case when failed_attempts + 1 >= 5 then 'failed' else state end
      where id = p_session_id;
    end if;
    raise exception 'pairing challenge denied' using errcode = '42501';
  end if;
  update cloud_private.pairing_challenges set consumed_at = statement_timestamp()
  where pairing_session_id = p_session_id and consumed_at is null;
  insert into cloud_private.pairing_challenges (id, pairing_session_id, challenge_sha256, expires_at)
  values (v_challenge_id, p_session_id, p_challenge_sha256, p_expires_at);
  update cloud_private.pairing_sessions set state = 'challenged' where id = p_session_id;
  insert into cloud_private.pairing_attempts (
    pairing_session_id, challenge_id, request_sha256, outcome, safe_reason_code
  ) values (p_session_id, v_challenge_id, p_request_sha256, 'challenge_issued', 'challenge_issued');
  return v_challenge_id;
end
$function$;

create function cloud_private.consume_verified_pairing_proof(
  p_session_id uuid, p_challenge_id uuid, p_code_sha256 text,
  p_challenge_sha256 text, p_proof_sha256 text, p_request_sha256 text
)
returns table (
  device_id uuid, key_version integer, public_key_sha256 text,
  paired_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_subject_sha256 text := cloud_private.current_pairing_subject_sha256();
  v_session cloud_private.pairing_sessions%rowtype;
  v_binding cloud_private.pairing_operator_bindings%rowtype;
  v_challenge cloud_private.pairing_challenges%rowtype;
  v_device cloud_private.bridge_devices%rowtype;
  v_paired_at timestamptz;
begin
  select session.* into v_session
  from cloud_private.pairing_sessions as session
  join cloud_private.pairing_operator_bindings as binding on binding.id = session.operator_binding_id
  where session.id = p_session_id and binding.subject_sha256 = v_subject_sha256
  for update of session, binding;
  if not found or p_proof_sha256 !~ '^[0-9a-f]{64}$'
    or p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'pairing proof denied' using errcode = '42501';
  end if;
  select binding.* into strict v_binding
  from cloud_private.pairing_operator_bindings binding
  where binding.id = v_session.operator_binding_id;
  if v_session.state = 'consumed' or v_binding.state = 'consumed' then
    select challenge.* into v_challenge from cloud_private.pairing_challenges challenge
    where challenge.id = p_challenge_id
      and challenge.pairing_session_id = p_session_id for update;
    select device.* into v_device from cloud_private.bridge_devices device
    where device.id = v_session.proposed_device_id for update;
    if v_session.state <> 'consumed' or v_binding.state <> 'consumed'
      or v_session.code_sha256 <> p_code_sha256
      or v_challenge.id is null
      or v_challenge.challenge_sha256 <> p_challenge_sha256
      or v_challenge.proof_sha256 <> p_proof_sha256
      or v_challenge.consumed_at is null
      or v_device.id is null or v_device.status <> 'active'
      or v_device.current_key_version <> v_session.key_version
      or v_device.public_key_sha256 <> v_session.public_key_sha256
      or not exists (
        select 1 from cloud_private.pairing_attempts attempt
        where attempt.pairing_session_id = p_session_id
          and attempt.challenge_id = p_challenge_id
          and attempt.outcome = 'proof_accepted'
          and attempt.request_sha256 = p_request_sha256
      ) then
      raise exception 'pairing proof idempotency conflict' using errcode = '23505';
    end if;
    return query select v_device.id, v_session.key_version,
      v_session.public_key_sha256, v_device.paired_at;
    return;
  end if;
  if v_binding.state <> 'active' or v_session.state <> 'challenged'
    or v_session.expires_at <= statement_timestamp()
    or v_session.code_sha256 <> p_code_sha256 then
    raise exception 'pairing proof denied' using errcode = '42501';
  end if;
  update cloud_private.pairing_challenges as challenge
  set consumed_at = statement_timestamp(), proof_sha256 = p_proof_sha256
  where challenge.id = p_challenge_id and challenge.pairing_session_id = p_session_id
    and challenge.challenge_sha256 = p_challenge_sha256 and challenge.consumed_at is null
    and challenge.expires_at > statement_timestamp();
  if not found then raise exception 'pairing challenge invalid or consumed' using errcode = '42501'; end if;
  if exists (select 1 from cloud_private.bridge_devices where status = 'active') then
    raise exception 'active station already paired' using errcode = '55000';
  end if;
  v_paired_at := statement_timestamp();
  insert into cloud_private.bridge_devices (
    id, public_key, public_key_sha256, protocol_major, protocol_minor,
    build_identity, status, paired_at, current_key_version
  ) values (
    v_session.proposed_device_id, v_session.public_key, v_session.public_key_sha256,
    v_session.protocol_major, v_session.protocol_minor, v_session.build_identity,
    'active', v_paired_at, v_session.key_version
  );
  insert into cloud_private.device_key_versions (
    device_id, key_version, public_key, public_key_sha256, state
  ) values (
    v_session.proposed_device_id, v_session.key_version, v_session.public_key,
    v_session.public_key_sha256, 'active'
  );
  update cloud_private.pairing_sessions set state = 'consumed', consumed_at = statement_timestamp()
  where id = p_session_id;
  update cloud_private.pairing_operator_bindings set state = 'consumed', consumed_at = statement_timestamp()
  where id = v_session.operator_binding_id;
  insert into cloud_private.pairing_attempts (
    pairing_session_id, challenge_id, request_sha256, outcome, safe_reason_code
  ) values (p_session_id, p_challenge_id, p_request_sha256, 'proof_accepted', 'proof_accepted');
  insert into cloud_private.audit_events (device_id, actor_kind, action, resource_kind, resource_id, request_sha256)
  values (v_session.proposed_device_id, 'identity_event', 'station_pairing_proof_verified',
    'bridge_device', v_session.proposed_device_id, p_proof_sha256);
  return query select v_session.proposed_device_id, v_session.key_version,
    v_session.public_key_sha256, v_paired_at;
end
$function$;

create function cloud_private.lock_pairing_proof_material(
  p_session_id uuid, p_challenge_id uuid, p_code_sha256 text
)
returns table (
  proposed_device_id uuid, key_version integer, public_key bytea,
  public_key_sha256 text, challenge_sha256 text
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_subject_sha256 text := cloud_private.current_pairing_subject_sha256();
begin
  return query
  select session.proposed_device_id, session.key_version, session.public_key,
    session.public_key_sha256, challenge.challenge_sha256
  from cloud_private.pairing_sessions session
  join cloud_private.pairing_operator_bindings binding on binding.id = session.operator_binding_id
  join cloud_private.pairing_challenges challenge on challenge.pairing_session_id = session.id
  where session.id = p_session_id and challenge.id = p_challenge_id
    and binding.subject_sha256 = v_subject_sha256 and session.code_sha256 = p_code_sha256
    and (
      (binding.state = 'active' and session.state = 'challenged'
        and session.expires_at > statement_timestamp() and session.failed_attempts < 5
        and challenge.consumed_at is null and challenge.expires_at > statement_timestamp())
      or
      (binding.state = 'consumed' and session.state = 'consumed'
        and binding.consumed_at is not null and session.consumed_at is not null
        and challenge.consumed_at is not null and challenge.proof_sha256 is not null
        and exists (
          select 1 from cloud_private.bridge_devices device
          where device.id = session.proposed_device_id and device.status = 'active'
            and device.current_key_version = session.key_version
            and device.public_key_sha256 = session.public_key_sha256
        ))
    )
  for update of session, binding, challenge;
  if not found then raise exception 'pairing proof material unavailable' using errcode = '42501'; end if;
end
$function$;

create function cloud_private.rollover_member_quota_counter(p_member_id uuid)
returns void language plpgsql volatile security definer set search_path = ''
as $function$
declare v_today date := (statement_timestamp() at time zone 'UTC')::date;
  v_month date := date_trunc('month', statement_timestamp() at time zone 'UTC')::date;
begin
  insert into cloud_private.member_quota_counters (member_id) values (p_member_id)
  on conflict (member_id) do nothing;
  update cloud_private.member_quota_counters set
    provider_jobs_day = case when usage_day <> v_today then 0 else provider_jobs_day end,
    -- An unresolved post-start provider call is a durable ceiling hold, not stale daily usage.
    -- Rebuild that hold from the authoritative guards so a UTC rollover cannot make owner or
    -- deletion reconciliation impossible or admit spend against money still in doubt.
    provider_tokens_reserved_day = case when usage_day <> v_today then coalesce((
      select sum(guard.estimated_tokens)
      from cloud_private.provider_call_guards guard
      where guard.member_id = p_member_id and guard.state = 'uncertain'
    ), 0) else provider_tokens_reserved_day end,
    provider_tokens_used_day = case when usage_day <> v_today then 0 else provider_tokens_used_day end,
    provider_microusd_reserved_month = case when usage_month <> v_month then coalesce((
      select sum(guard.estimated_microusd)
      from cloud_private.provider_call_guards guard
      where guard.member_id = p_member_id and guard.state = 'uncertain'
    ), 0) else provider_microusd_reserved_month end,
    provider_microusd_used_month = case when usage_month <> v_month then 0 else provider_microusd_used_month end,
    usage_day = v_today, usage_month = v_month, updated_at = statement_timestamp(),
    row_version = row_version + 1
  where member_id = p_member_id and (usage_day <> v_today or usage_month <> v_month);
end
$function$;

create function cloud_private.reserve_upload_quota_trigger()
returns trigger language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_quota cloud_control.quota_profiles%rowtype;
  v_counter cloud_private.member_quota_counters%rowtype;
  -- Supabase signed-upload URLs do not bind the caller-declared Content-Length. The private
  -- ingress bucket is provider-limited to 10 MiB, so every outstanding bearer reserves that
  -- complete denial-of-wallet capability until exact provider inspection settles or releases it.
  v_provider_capability_bytes constant bigint := 10485760;
begin
  perform cloud_private.rollover_member_quota_counter(new.member_id);
  select quota.* into strict v_quota from cloud_control.members as member
  join cloud_control.quota_profiles as quota on quota.id = member.quota_profile_id
  where member.id = new.member_id and member.account_status = 'active' and quota.state = 'active'
  for update of member, quota;
  select * into strict v_counter from cloud_private.member_quota_counters
  where member_id = new.member_id for update;
  if new.declared_bytes > v_quota.max_file_bytes
    or v_counter.pending_ingress_bytes + v_provider_capability_bytes
      > v_quota.max_pending_ingress_bytes
    or v_counter.retained_source_files + 1 > v_quota.max_retained_sources then
    raise exception 'transactional upload quota exceeded' using errcode = '54000';
  end if;
  update cloud_private.member_quota_counters set
    pending_ingress_bytes = pending_ingress_bytes + v_provider_capability_bytes,
    retained_source_files = retained_source_files + 1,
    storage_bytes_reserved = storage_bytes_reserved + v_provider_capability_bytes,
    updated_at = statement_timestamp(), row_version = row_version + 1
  where member_id = new.member_id;
  insert into cloud_private.quota_ledger (
    member_id, resource_kind, resource_id, dimension, idempotency_key, reserved_amount, expires_at
  ) values
    (new.member_id, 'upload', new.id, 'pending_ingress_bytes', 'upload-' || new.id::text, v_provider_capability_bytes, greatest(new.retention_expires_at, statement_timestamp() + interval '1 second')),
    (new.member_id, 'upload', new.id, 'retained_source_files', 'upload-' || new.id::text, 1, greatest(new.retention_expires_at, statement_timestamp() + interval '1 second')),
    (new.member_id, 'storage_object', new.id, 'storage_bytes', 'upload-' || new.id::text, v_provider_capability_bytes, greatest(new.retention_expires_at, statement_timestamp() + interval '1 second'));
  return new;
end
$function$;
create trigger uploads_reserve_quota_v2 before insert on cloud_control.uploads
for each row execute function cloud_private.reserve_upload_quota_trigger();

create function cloud_private.settle_or_release_upload_quota_trigger()
returns trigger language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_actual bigint := coalesce(new.actual_bytes, new.declared_bytes);
  v_pending_reserved bigint := 0;
  v_retained_reserved bigint := 0;
  v_storage_reserved bigint := 0;
  v_retained_stored bigint := 0;
  v_storage_stored bigint := 0;
begin
  if old.state in ('reserved','uploaded','validating') and new.state = 'ready' then
    with finalized as (
      update cloud_private.quota_ledger ledger set
        state = 'settled',
        actual_amount = case
          when ledger.dimension in ('pending_ingress_bytes','storage_bytes','file_bytes')
            then v_actual
          else ledger.reserved_amount
        end,
        finalized_at = statement_timestamp()
      where ledger.member_id = new.member_id and ledger.resource_id = new.id
        and ledger.state = 'reserved'
        and (
          (ledger.resource_kind = 'upload'
            and ledger.dimension in ('pending_ingress_bytes','retained_source_files'))
          or (ledger.resource_kind = 'storage_object' and ledger.dimension = 'storage_bytes')
        )
      returning ledger.dimension, ledger.reserved_amount
    ) select
      coalesce(sum(finalized.reserved_amount)
        filter (where finalized.dimension = 'pending_ingress_bytes'), 0),
      coalesce(sum(finalized.reserved_amount)
        filter (where finalized.dimension = 'storage_bytes'), 0)
    into v_pending_reserved, v_storage_reserved
    from finalized;
    update cloud_private.member_quota_counters set
      pending_ingress_bytes = pending_ingress_bytes - v_pending_reserved,
      storage_bytes_reserved = storage_bytes_reserved - v_storage_reserved,
      storage_bytes_stored = storage_bytes_stored + v_actual,
      updated_at = statement_timestamp(), row_version = row_version + 1
    where member_id = new.member_id;
  elsif old.state in ('reserved','uploaded','validating')
    and new.state in ('quarantined','expired','deleting','deleted') then
    with finalized as (
      update cloud_private.quota_ledger ledger set
        state = 'released', finalized_at = statement_timestamp()
      where ledger.member_id = new.member_id and ledger.resource_id = new.id
        and ledger.state = 'reserved'
        and (
          (ledger.resource_kind = 'upload'
            and ledger.dimension in ('pending_ingress_bytes','retained_source_files'))
          or (ledger.resource_kind = 'storage_object' and ledger.dimension = 'storage_bytes')
        )
      returning ledger.dimension, ledger.reserved_amount
    ) select
      coalesce(sum(finalized.reserved_amount)
        filter (where finalized.dimension = 'pending_ingress_bytes'), 0),
      coalesce(sum(finalized.reserved_amount)
        filter (where finalized.dimension = 'retained_source_files'), 0),
      coalesce(sum(finalized.reserved_amount)
        filter (where finalized.dimension = 'storage_bytes'), 0)
    into v_pending_reserved, v_retained_reserved, v_storage_reserved
    from finalized;
    update cloud_private.member_quota_counters set
      pending_ingress_bytes = pending_ingress_bytes - v_pending_reserved,
      retained_source_files = retained_source_files - v_retained_reserved::integer,
      storage_bytes_reserved = storage_bytes_reserved - v_storage_reserved,
      updated_at = statement_timestamp(), row_version = row_version + 1
    where member_id = new.member_id;
  elsif old.state not in ('expired','deleting','deleted')
    and new.state in ('expired','deleting','deleted') then
    select
      coalesce(sum(ledger.actual_amount)
        filter (where ledger.dimension = 'retained_source_files'), 0),
      coalesce(sum(ledger.actual_amount)
        filter (where ledger.dimension = 'storage_bytes'), 0)
    into v_retained_stored, v_storage_stored
    from cloud_private.quota_ledger ledger
    where ledger.member_id = new.member_id and ledger.resource_id = new.id
      and ledger.state = 'settled'
      and (
        (ledger.resource_kind = 'upload' and ledger.dimension = 'retained_source_files')
        or (ledger.resource_kind = 'storage_object' and ledger.dimension = 'storage_bytes')
      );
    update cloud_private.member_quota_counters set
      retained_source_files = retained_source_files - v_retained_stored::integer,
      storage_bytes_stored = storage_bytes_stored - v_storage_stored,
      updated_at = statement_timestamp(), row_version = row_version + 1
    where member_id = new.member_id;
  end if;
  return new;
end
$function$;
create trigger uploads_settle_release_quota_v2 after update on cloud_control.uploads
for each row execute function cloud_private.settle_or_release_upload_quota_trigger();

create function cloud_private.enforce_job_source_count_quota()
returns trigger language plpgsql volatile security definer set search_path = ''
as $function$
declare v_limit integer; v_count integer;
begin
  select quota.max_files_per_job into strict v_limit
  from cloud_control.jobs job join cloud_control.members member on member.id = job.member_id
  join cloud_control.quota_profiles quota on quota.id = member.quota_profile_id
  where job.id = new.job_id and job.member_id = new.member_id for update of job, member, quota;
  select count(*) into v_count from cloud_control.job_sources source where source.job_id = new.job_id;
  if v_count + 1 > v_limit then raise exception 'files per job quota exceeded' using errcode = '54000'; end if;
  return new;
end
$function$;
create trigger job_sources_enforce_quota before insert on cloud_control.job_sources
for each row execute function cloud_private.enforce_job_source_count_quota();

create function cloud_private.reserve_job_quota_trigger()
returns trigger language plpgsql volatile security definer set search_path = ''
as $function$
declare v_quota cloud_control.quota_profiles%rowtype; v_counter cloud_private.member_quota_counters%rowtype;
  v_controls cloud_control.global_controls%rowtype; v_global cloud_private.global_quota_counters%rowtype;
begin
  perform cloud_private.rollover_member_quota_counter(new.member_id);
  select quota.* into strict v_quota from cloud_control.members as member
  join cloud_control.quota_profiles as quota on quota.id = member.quota_profile_id
  where member.id = new.member_id and member.account_status = 'active' and quota.state = 'active'
  for update of member, quota;
  select * into strict v_controls from cloud_control.global_controls where singleton for update;
  select * into strict v_counter from cloud_private.member_quota_counters where member_id = new.member_id for update;
  select * into strict v_global from cloud_private.global_quota_counters where singleton for update;
  if v_controls.intake_state <> 'active' or v_counter.active_jobs + 1 > v_quota.max_queued_or_running_jobs
    or v_global.active_jobs + 1 > v_controls.global_queue_limit then
    raise exception 'transactional job quota exceeded' using errcode = '54000';
  end if;
  if new.provider_bearing and (v_quota.max_provider_jobs_per_day = 0
    or v_quota.provider_token_limit = 0 or v_quota.provider_budget_microusd = 0
    or v_counter.provider_jobs_day + 1 > v_quota.max_provider_jobs_per_day) then
    raise exception 'provider allowance is zero or exhausted' using errcode = '42501';
  end if;
  update cloud_private.member_quota_counters set active_jobs = active_jobs + 1,
    provider_jobs_day = provider_jobs_day + case when new.provider_bearing then 1 else 0 end,
    updated_at = statement_timestamp(), row_version = row_version + 1
  where member_id = new.member_id;
  update cloud_private.global_quota_counters set active_jobs = active_jobs + 1,
    updated_at = statement_timestamp(), row_version = row_version + 1 where singleton;
  insert into cloud_private.quota_ledger (
    member_id, resource_kind, resource_id, dimension, idempotency_key, reserved_amount, expires_at
  ) values (new.member_id, 'job', new.id, 'active_jobs', 'job-' || new.id::text, 1, new.expires_at);
  if new.provider_bearing then
    insert into cloud_private.quota_ledger (
      member_id, resource_kind, resource_id, dimension, idempotency_key, reserved_amount, expires_at
    ) values (new.member_id, 'job', new.id, 'provider_jobs', 'job-' || new.id::text, 1, new.expires_at);
  end if;
  return new;
end
$function$;
create trigger jobs_reserve_quota_v2 before insert on cloud_control.jobs
for each row execute function cloud_private.reserve_job_quota_trigger();

create function cloud_private.release_terminal_job_quota_trigger()
returns trigger language plpgsql volatile security definer set search_path = ''
as $function$
begin
  if old.status not in ('completed','cancelled','failed_terminal','expired','deleted')
    and new.status in ('completed','cancelled','failed_terminal','expired','deleted') then
    update cloud_private.quota_ledger set state = case when new.status = 'completed' then 'settled' else 'released' end,
      actual_amount = case when new.status = 'completed' then reserved_amount else null end,
      finalized_at = statement_timestamp()
    where resource_kind = 'job' and resource_id = new.id and state = 'reserved';
    if found then
      update cloud_private.member_quota_counters set active_jobs = greatest(active_jobs - 1, 0),
        updated_at = statement_timestamp(), row_version = row_version + 1 where member_id = new.member_id;
      update cloud_private.global_quota_counters set active_jobs = greatest(active_jobs - 1, 0),
        updated_at = statement_timestamp(), row_version = row_version + 1 where singleton;
    end if;
  end if;
  return new;
end
$function$;
create trigger jobs_release_quota_v2 after update on cloud_control.jobs
for each row execute function cloud_private.release_terminal_job_quota_trigger();

create function cloud_private.authorize_provider_call_v2(
  p_job_id uuid, p_idempotency_key text, p_request_sha256 text,
  p_estimated_tokens bigint, p_estimated_microusd bigint
)
returns table (guard_id uuid, created boolean)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_job cloud_control.jobs%rowtype; v_member cloud_control.members%rowtype;
  v_quota cloud_control.quota_profiles%rowtype; v_controls cloud_control.global_controls%rowtype;
  v_counter cloud_private.member_quota_counters%rowtype; v_global cloud_private.global_quota_counters%rowtype;
  v_guard_id uuid;
begin
  select guard.id into v_guard_id from cloud_private.provider_call_guards as guard
  where guard.job_id = p_job_id and guard.idempotency_key = p_idempotency_key;
  if found then return query select v_guard_id, false; return; end if;
  if p_request_sha256 !~ '^[0-9a-f]{64}$' or p_estimated_tokens < 1 or p_estimated_microusd < 0 then
    raise exception 'invalid provider reservation' using errcode = '22023';
  end if;
  select * into v_job from cloud_control.jobs where id = p_job_id for update;
  if not found or not v_job.provider_bearing or v_job.status not in ('accepted_local','running_local') then
    raise exception 'job is not provider-call eligible' using errcode = '42501';
  end if;
  select * into strict v_member from cloud_control.members where id = v_job.member_id for update;
  select * into strict v_quota from cloud_control.quota_profiles where id = v_member.quota_profile_id and state = 'active' for update;
  select * into strict v_controls from cloud_control.global_controls where singleton for update;
  perform cloud_private.rollover_member_quota_counter(v_job.member_id);
  select * into strict v_counter from cloud_private.member_quota_counters where member_id = v_job.member_id for update;
  select * into strict v_global from cloud_private.global_quota_counters where singleton for update;
  if v_member.account_status <> 'active' or v_controls.intake_state <> 'active'
    or v_controls.provider_spend_paused
    or v_job.status = 'cancel_requested'
    or v_counter.concurrent_ai_jobs + 1 > v_quota.max_active_jobs
    or v_global.concurrent_provider_jobs + 1 > v_controls.global_provider_concurrency
    or v_counter.provider_tokens_reserved_day + v_counter.provider_tokens_used_day + p_estimated_tokens > v_quota.provider_token_limit
    or v_counter.provider_microusd_reserved_month + v_counter.provider_microusd_used_month + p_estimated_microusd > v_quota.provider_budget_microusd
    or not exists (select 1 from cloud_private.quota_ledger where resource_kind = 'job'
      and resource_id = p_job_id and dimension = 'provider_jobs' and state = 'reserved')
    or not exists (select 1 from cloud_control.public_processing_profiles profile
      where profile.id = v_job.processing_profile_id
        and profile.version = v_job.processing_profile_version and profile.state = 'published')
    or (v_job.source_release_id is not null and not exists (
      select 1 from cloud_control.published_source_releases release
      where release.id = v_job.source_release_id and release.version = v_job.source_release_version
        and release.state = 'published'))
    or exists (select 1 from cloud_control.deletion_requests where member_id = v_job.member_id and completed_at is null) then
    raise exception 'provider pre-call guard denied' using errcode = '42501';
  end if;
  v_guard_id := gen_random_uuid();
  insert into cloud_private.provider_call_guards (
    id, member_id, job_id, idempotency_key, request_sha256, estimated_tokens, estimated_microusd
  ) values (v_guard_id, v_job.member_id, p_job_id, p_idempotency_key,
    p_request_sha256, p_estimated_tokens, p_estimated_microusd);
  update cloud_private.member_quota_counters set
    concurrent_ai_jobs = concurrent_ai_jobs + 1,
    provider_tokens_reserved_day = provider_tokens_reserved_day + p_estimated_tokens,
    provider_microusd_reserved_month = provider_microusd_reserved_month + p_estimated_microusd,
    updated_at = statement_timestamp(), row_version = row_version + 1
  where member_id = v_job.member_id;
  update cloud_private.global_quota_counters set
    concurrent_provider_jobs = concurrent_provider_jobs + 1,
    provider_microusd_reserved = provider_microusd_reserved + p_estimated_microusd,
    updated_at = statement_timestamp(), row_version = row_version + 1 where singleton;
  return query select v_guard_id, true;
end
$function$;

create function cloud_private.settle_provider_call_v2(
  p_guard_id uuid, p_actual_tokens bigint, p_actual_microusd bigint,
  p_provider_result_sha256 text
)
returns boolean
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_guard cloud_private.provider_call_guards%rowtype;
begin
  select * into v_guard from cloud_private.provider_call_guards where id = p_guard_id for update;
  if not found then raise exception 'provider guard not found' using errcode = '42501'; end if;
  if v_guard.state = 'settled' then
    return v_guard.actual_tokens = p_actual_tokens and v_guard.actual_microusd = p_actual_microusd
      and v_guard.provider_result_sha256 = p_provider_result_sha256;
  end if;
  if v_guard.state <> 'reserved' or p_actual_tokens < 0 or p_actual_microusd < 0
    or p_provider_result_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid provider settlement' using errcode = '22023';
  end if;
  update cloud_private.provider_call_guards set state = 'settled', actual_tokens = p_actual_tokens,
    actual_microusd = p_actual_microusd, provider_result_sha256 = p_provider_result_sha256,
    finalized_at = statement_timestamp() where id = p_guard_id;
  update cloud_private.member_quota_counters set
    concurrent_ai_jobs = greatest(concurrent_ai_jobs - 1, 0),
    provider_tokens_reserved_day = greatest(provider_tokens_reserved_day - v_guard.estimated_tokens, 0),
    provider_tokens_used_day = provider_tokens_used_day + p_actual_tokens,
    provider_microusd_reserved_month = greatest(provider_microusd_reserved_month - v_guard.estimated_microusd, 0),
    provider_microusd_used_month = provider_microusd_used_month + p_actual_microusd,
    updated_at = statement_timestamp(), row_version = row_version + 1
  where member_id = v_guard.member_id;
  update cloud_private.global_quota_counters set
    concurrent_provider_jobs = greatest(concurrent_provider_jobs - 1, 0),
    provider_microusd_reserved = greatest(provider_microusd_reserved - v_guard.estimated_microusd, 0),
    provider_microusd_used = provider_microusd_used + p_actual_microusd,
    updated_at = statement_timestamp(), row_version = row_version + 1 where singleton;
  return true;
end
$function$;

create function cloud_private.release_provider_call_v2(p_guard_id uuid)
returns boolean language plpgsql volatile security definer set search_path = ''
as $function$
declare v_guard cloud_private.provider_call_guards%rowtype;
begin
  select * into v_guard from cloud_private.provider_call_guards where id = p_guard_id for update;
  if not found then return false; end if;
  if v_guard.state = 'released' then return true; end if;
  if v_guard.state <> 'reserved' then raise exception 'settled provider guard cannot release' using errcode = '55000'; end if;
  update cloud_private.provider_call_guards set state = 'released', finalized_at = statement_timestamp() where id = p_guard_id;
  update cloud_private.member_quota_counters set
    concurrent_ai_jobs = greatest(concurrent_ai_jobs - 1, 0),
    provider_tokens_reserved_day = greatest(provider_tokens_reserved_day - v_guard.estimated_tokens, 0),
    provider_microusd_reserved_month = greatest(provider_microusd_reserved_month - v_guard.estimated_microusd, 0),
    updated_at = statement_timestamp(), row_version = row_version + 1 where member_id = v_guard.member_id;
  update cloud_private.global_quota_counters set
    concurrent_provider_jobs = greatest(concurrent_provider_jobs - 1, 0),
    provider_microusd_reserved = greatest(provider_microusd_reserved - v_guard.estimated_microusd, 0),
    updated_at = statement_timestamp(), row_version = row_version + 1 where singleton;
  return true;
end
$function$;

create function cloud_private.release_provider_execution_authorization_v2(
  p_authorization_id uuid, p_expired boolean default false
)
returns boolean language plpgsql volatile security definer set search_path = ''
as $function$
declare v_authorization cloud_private.provider_execution_authorizations%rowtype;
begin
  select * into v_authorization from cloud_private.provider_execution_authorizations
  where id = p_authorization_id for update;
  if not found then return false; end if;
  if v_authorization.provider_started_at is not null then return false; end if;
  if v_authorization.state in ('released','expired') then return true; end if;
  if v_authorization.state = 'settled' then return false; end if;
  perform cloud_private.release_provider_call_v2(v_authorization.guard_id);
  update cloud_private.provider_execution_authorizations set
    state = case when p_expired then 'expired' else 'released' end,
    finalized_at = statement_timestamp()
  where id = p_authorization_id and state = 'authorized';
  return found;
end
$function$;

create function cloud_private.authorize_provider_execution_v2(
  p_device_id uuid, p_authorization_id uuid, p_idempotency_key text,
  p_job_id uuid, p_lease_token_sha256 text, p_expected_job_row_version bigint,
  p_claim_envelope_sha256 text, p_profile_id uuid, p_profile_version integer,
  p_profile_checksum text, p_release_id uuid, p_release_version integer,
  p_release_checksum text, p_request_kind text, p_model_policy_id text,
  p_model_policy_checksum text, p_maximum_input_tokens bigint,
  p_maximum_output_tokens bigint, p_maximum_total_tokens bigint,
  p_maximum_microusd bigint, p_lifetime_seconds integer
)
returns table (
  authorization_id uuid, device_id uuid, job_id uuid, member_id uuid,
  lease_token_sha256 text, authorized_job_row_version bigint,
  claim_envelope_sha256 text, profile_id uuid, profile_version integer,
  profile_checksum text, release_id uuid, release_version integer,
  release_checksum text, request_kind text, model_policy_id text,
  model_policy_checksum text, model_name text,
  input_microusd_per_million_tokens bigint,
  output_microusd_per_million_tokens bigint, maximum_input_tokens bigint,
  maximum_output_tokens bigint, maximum_total_tokens bigint,
  maximum_microusd bigint, authorization_sha256 text, expires_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_job cloud_control.jobs%rowtype;
  v_member cloud_control.members%rowtype;
  v_profile cloud_control.public_processing_profiles%rowtype;
  v_release cloud_control.published_source_releases%rowtype;
  v_lease cloud_private.job_leases%rowtype;
  v_existing cloud_private.provider_execution_authorizations%rowtype;
  v_guard_id uuid;
  v_expires_at timestamptz;
  v_authorization_sha256 text;
  v_request_kind text;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_authorization_id is null or p_job_id is null
    or char_length(p_idempotency_key) not between 16 and 200
    or p_lease_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_claim_envelope_sha256 !~ '^[0-9a-f]{64}$'
    or p_profile_checksum !~ '^[0-9a-f]{64}$'
    or p_model_policy_checksum !~ '^[0-9a-f]{64}$'
    or p_request_kind not in ('source_bounded_question','artifact_generation')
    or p_maximum_input_tokens not between 1 and 200000
    or p_maximum_output_tokens not between 1 and 100000
    or p_maximum_total_tokens <> p_maximum_input_tokens + p_maximum_output_tokens
    or p_maximum_microusd not between 1 and 100000000
    or p_lifetime_seconds not between 30 and 120 then
    raise exception 'invalid provider execution authorization request' using errcode = '22023';
  end if;

  select * into v_job from cloud_control.jobs where id = p_job_id for update;
  if not found then raise exception 'provider job not found' using errcode = '42501'; end if;
  select * into v_lease from cloud_private.job_leases lease
  where lease.job_id = p_job_id and lease.member_id = v_job.member_id
    and lease.device_id = p_device_id and lease.released_at is null
  for update;
  if not found or v_lease.lease_token_sha256 <> p_lease_token_sha256
    or v_lease.expires_at <= statement_timestamp()
    or v_lease.claim_envelope_sha256 is null
    or v_lease.claim_envelope_sha256 <> p_claim_envelope_sha256
    or v_job.row_version <> p_expected_job_row_version
    or v_job.status not in ('accepted_local','running_local')
    or not v_job.provider_bearing
    or exists (select 1 from cloud_private.delivery_records delivery where delivery.job_id = p_job_id)
    or exists (select 1 from cloud_control.deletion_requests deletion
      where deletion.member_id = v_job.member_id and deletion.completed_at is null) then
    raise exception 'provider execution lease is not eligible' using errcode = '42501';
  end if;

  select * into v_existing from cloud_private.provider_execution_authorizations provider_auth
  where provider_auth.id = p_authorization_id
    or (provider_auth.device_id = p_device_id and provider_auth.idempotency_key = p_idempotency_key)
  for update;
  if found then
    if v_existing.id <> p_authorization_id
      or v_existing.device_id <> p_device_id
      or v_existing.job_id <> p_job_id
      or v_existing.lease_token_sha256 <> p_lease_token_sha256
      or v_existing.job_row_version <> p_expected_job_row_version
      or v_existing.claim_envelope_sha256 <> p_claim_envelope_sha256
      or v_existing.profile_id <> p_profile_id
      or v_existing.profile_version <> p_profile_version
      or v_existing.profile_checksum <> p_profile_checksum
      or v_existing.release_id is distinct from p_release_id
      or v_existing.release_version is distinct from p_release_version
      or v_existing.release_checksum is distinct from p_release_checksum
      or v_existing.request_kind <> p_request_kind
      or v_existing.model_policy_id <> p_model_policy_id
      or v_existing.model_policy_checksum <> p_model_policy_checksum
      or v_existing.maximum_input_tokens <> p_maximum_input_tokens
      or v_existing.maximum_output_tokens <> p_maximum_output_tokens
      or v_existing.maximum_total_tokens <> p_maximum_total_tokens
      or v_existing.maximum_microusd <> p_maximum_microusd then
      raise exception 'provider authorization idempotency conflict' using errcode = '23505';
    end if;
    if v_existing.state <> 'authorized' or v_existing.expires_at <= statement_timestamp() then
      raise exception 'provider authorization is no longer callable' using errcode = '42501';
    end if;
    if not exists (
      select 1 from cloud_control.members member
      join cloud_control.public_processing_profiles profile on profile.id = v_existing.profile_id
      join cloud_control.jobs job on job.id = v_existing.job_id
      cross join cloud_control.global_controls controls
      where member.id = v_existing.member_id and member.account_status = 'active'
        and job.status in ('accepted_local','running_local')
        and not v_existing.settlement_only
        and profile.state = 'published' and profile.version = v_existing.profile_version
        and profile.checksum = v_existing.profile_checksum
        and profile.model_policy_checksum = v_existing.model_policy_checksum
        and controls.singleton and controls.intake_state = 'active'
        and not controls.provider_spend_paused
        and not exists (select 1 from cloud_control.deletion_requests deletion
          where deletion.member_id = v_existing.member_id and deletion.completed_at is null)
    ) then
      raise exception 'provider authorization was administratively disabled' using errcode = '42501';
    end if;
    return query select v_existing.id, v_existing.device_id, v_existing.job_id,
      v_existing.member_id, v_existing.lease_token_sha256, v_existing.job_row_version,
      v_existing.claim_envelope_sha256, v_existing.profile_id,
      v_existing.profile_version, v_existing.profile_checksum, v_existing.release_id,
      v_existing.release_version, v_existing.release_checksum, v_existing.request_kind,
      v_existing.model_policy_id, v_existing.model_policy_checksum, v_existing.model_name,
      v_existing.input_microusd_per_million_tokens,
      v_existing.output_microusd_per_million_tokens,
      v_existing.maximum_input_tokens, v_existing.maximum_output_tokens,
      v_existing.maximum_total_tokens, v_existing.maximum_microusd,
      v_existing.authorization_sha256, v_existing.expires_at;
    return;
  end if;

  if exists (
    select 1 from cloud_private.provider_execution_authorizations prior
    where prior.job_id = p_job_id and (
      prior.state in ('authorized','settled','expired')
      or prior.state = 'released' and not (
        prior.release_reason in ('expired_unused','aborted_before_provider_call')
        and prior.release_evidence_sha256 is not null
        and (
          (prior.release_reason = 'expired_unused' and prior.provider_started_at is null)
          or
          (prior.release_reason = 'aborted_before_provider_call'
            and prior.provider_started_at is not null
            and prior.provider_result_sha256 is null)
        )
      )
    )
  ) then
    raise exception 'provider job is not eligible for reauthorization' using errcode = '42501';
  end if;

  select * into strict v_member from cloud_control.members where id = v_job.member_id for update;
  select * into v_profile from cloud_control.public_processing_profiles profile
  where profile.id = v_job.processing_profile_id for update;
  if not found or v_member.account_status <> 'active' or v_profile.state <> 'published'
    or not v_profile.semantic_processing_allowed
    or v_profile.id <> p_profile_id or v_profile.version <> p_profile_version
    or v_profile.checksum <> p_profile_checksum
    or v_profile.model_policy_id <> p_model_policy_id
    or v_profile.model_policy_checksum <> p_model_policy_checksum
    or v_profile.model_policy_checksum <> encode(pg_catalog.sha256(convert_to(
      '{"policyVersion":"agng-model-policy-v1","id":"' || v_profile.model_policy_id ||
      '","model":"' || v_profile.model_name ||
      '","inputMicrousdPerMillionTokens":' || v_profile.input_microusd_per_million_tokens::text ||
      ',"outputMicrousdPerMillionTokens":' || v_profile.output_microusd_per_million_tokens::text || '}',
      'UTF8')), 'hex')
    or v_profile.input_microusd_per_million_tokens <= 0
    or v_profile.output_microusd_per_million_tokens <= 0
    or p_maximum_input_tokens > v_profile.max_input_tokens
    or p_maximum_output_tokens > v_profile.max_output_tokens
    or p_maximum_total_tokens > v_profile.provider_token_limit
    or p_maximum_microusd < (
      p_maximum_input_tokens * v_profile.input_microusd_per_million_tokens
      + p_maximum_output_tokens * v_profile.output_microusd_per_million_tokens
      + 999999
    ) / 1000000
    or p_maximum_microusd > v_profile.provider_budget_microusd then
    raise exception 'provider processing profile mismatch' using errcode = '42501';
  end if;
  v_request_kind := case when v_job.request_kind = 'chat'
    then 'source_bounded_question' else 'artifact_generation' end;
  if v_request_kind <> p_request_kind
    or not (v_job.request_kind = any(v_profile.allowed_request_kinds)) then
    raise exception 'provider request kind is not permitted' using errcode = '42501';
  end if;
  if v_job.source_release_id is null then
    if p_release_id is not null or p_release_version is not null or p_release_checksum is not null then
      raise exception 'unexpected provider source release' using errcode = '42501';
    end if;
  else
    select * into v_release from cloud_control.published_source_releases release
    where release.id = v_job.source_release_id for update;
    if not found or v_release.state <> 'published'
      or v_release.id <> p_release_id or v_release.version <> p_release_version
      or v_release.checksum <> p_release_checksum then
      raise exception 'provider source release mismatch' using errcode = '42501';
    end if;
  end if;

  select guard_id into strict v_guard_id from cloud_private.authorize_provider_call_v2(
    p_job_id, 'provider-auth-' || replace(p_authorization_id::text, '-', ''),
    p_claim_envelope_sha256, p_maximum_total_tokens, p_maximum_microusd
  );
  v_expires_at := least(
    v_lease.expires_at,
    statement_timestamp() + make_interval(secs => p_lifetime_seconds)
  );
  if v_expires_at <= statement_timestamp() + interval '5 seconds' then
    raise exception 'provider authorization would expire immediately' using errcode = '42501';
  end if;
  v_authorization_sha256 := encode(pg_catalog.sha256(convert_to(
    'agng-provider-execution-authorization-v1|' || p_authorization_id::text || '|' ||
    p_device_id::text || '|' || p_job_id::text || '|' || v_job.member_id::text || '|' ||
    p_lease_token_sha256 || '|' || p_expected_job_row_version::text || '|' ||
    p_claim_envelope_sha256 || '|' || p_profile_id::text || '|' || p_profile_version::text || '|' ||
    p_profile_checksum || '|' || coalesce(p_release_id::text, '') || '|' ||
    coalesce(p_release_version::text, '') || '|' || coalesce(p_release_checksum, '') || '|' ||
    p_request_kind || '|' || p_model_policy_id || '|' || p_model_policy_checksum || '|' ||
    v_profile.model_name || '|' || v_profile.input_microusd_per_million_tokens::text || '|' ||
    v_profile.output_microusd_per_million_tokens::text || '|' ||
    p_maximum_input_tokens::text || '|' || p_maximum_output_tokens::text || '|' ||
    p_maximum_total_tokens::text || '|' || p_maximum_microusd::text || '|' ||
    v_expires_at::text, 'UTF8')), 'hex');
  insert into cloud_private.provider_execution_authorizations (
    id, guard_id, device_id, job_id, member_id, idempotency_key,
    lease_token_sha256, job_row_version, claim_envelope_sha256,
    profile_id, profile_version, profile_checksum, release_id, release_version,
    release_checksum, request_kind, model_policy_id, model_policy_checksum,
    model_name, input_microusd_per_million_tokens,
    output_microusd_per_million_tokens,
    maximum_input_tokens, maximum_output_tokens, maximum_total_tokens,
    maximum_microusd, authorization_sha256, expires_at
  ) values (
    p_authorization_id, v_guard_id, p_device_id, p_job_id, v_job.member_id,
    p_idempotency_key, p_lease_token_sha256, p_expected_job_row_version,
    p_claim_envelope_sha256, p_profile_id, p_profile_version, p_profile_checksum,
    p_release_id, p_release_version, p_release_checksum, p_request_kind,
    p_model_policy_id, p_model_policy_checksum, v_profile.model_name,
    v_profile.input_microusd_per_million_tokens,
    v_profile.output_microusd_per_million_tokens, p_maximum_input_tokens,
    p_maximum_output_tokens, p_maximum_total_tokens, p_maximum_microusd,
    v_authorization_sha256, v_expires_at
  );
  return query select p_authorization_id, p_device_id, p_job_id, v_job.member_id,
    p_lease_token_sha256, p_expected_job_row_version, p_claim_envelope_sha256,
    p_profile_id, p_profile_version, p_profile_checksum,
    p_release_id, p_release_version, p_release_checksum, p_request_kind,
    p_model_policy_id, p_model_policy_checksum, v_profile.model_name,
    v_profile.input_microusd_per_million_tokens,
    v_profile.output_microusd_per_million_tokens, p_maximum_input_tokens,
    p_maximum_output_tokens, p_maximum_total_tokens, p_maximum_microusd,
    v_authorization_sha256, v_expires_at;
end
$function$;

create function cloud_private.begin_provider_execution_v2(
  p_device_id uuid, p_operation_id uuid, p_idempotency_key text,
  p_operation_body_sha256 text, p_job_id uuid, p_lease_token_sha256 text,
  p_expected_job_row_version bigint, p_authorization_id uuid,
  p_authorization_sha256 text, p_provider_request_sha256 text
)
returns table (
  authorization_id uuid, job_id uuid, outcome text,
  provider_request_sha256 text, started_at timestamptz, resolved_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_authorization cloud_private.provider_execution_authorizations%rowtype;
  v_job cloud_control.jobs%rowtype;
  v_member cloud_control.members%rowtype;
  v_profile cloud_control.public_processing_profiles%rowtype;
  v_release cloud_control.published_source_releases%rowtype;
  v_controls cloud_control.global_controls%rowtype;
  v_guard cloud_private.provider_call_guards%rowtype;
  v_lease cloud_private.job_leases%rowtype;
  v_started_at timestamptz;
  v_resolved_at timestamptz;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_operation_id is null or char_length(p_idempotency_key) not between 16 and 200
    or p_operation_body_sha256 !~ '^[0-9a-f]{64}$'
    or p_authorization_sha256 !~ '^[0-9a-f]{64}$'
    or p_provider_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid provider start binding' using errcode = '22023';
  end if;
  select provider_auth.* into v_authorization
  from cloud_private.provider_execution_authorizations provider_auth
  where provider_auth.id = p_authorization_id for update;
  if not found or v_authorization.device_id <> p_device_id
    or v_authorization.job_id <> p_job_id
    or v_authorization.lease_token_sha256 <> p_lease_token_sha256
    or v_authorization.job_row_version <> p_expected_job_row_version
    or v_authorization.authorization_sha256 <> p_authorization_sha256 then
    raise exception 'provider start authorization mismatch' using errcode = '42501';
  end if;
  if v_authorization.provider_started_at is not null then
    if v_authorization.provider_start_operation_id <> p_operation_id
      or v_authorization.provider_start_idempotency_key <> p_idempotency_key
      or v_authorization.provider_start_body_sha256 <> p_operation_body_sha256
      or v_authorization.provider_start_request_sha256 <> p_provider_request_sha256 then
      raise exception 'provider start idempotency conflict' using errcode = '23505';
    end if;
    return query select v_authorization.id, v_authorization.job_id,
      'idempotent'::text, v_authorization.provider_start_request_sha256,
      v_authorization.provider_started_at, null::timestamptz;
    return;
  end if;
  if v_authorization.provider_start_reconciled_at is not null then
    if v_authorization.provider_start_operation_id <> p_operation_id
      or v_authorization.provider_start_idempotency_key <> p_idempotency_key
      or v_authorization.provider_start_body_sha256 <> p_operation_body_sha256
      or v_authorization.provider_start_request_sha256 <> p_provider_request_sha256 then
      raise exception 'provider start reconciliation idempotency conflict' using errcode = '23505';
    end if;
    return query select v_authorization.id, v_authorization.job_id,
      'expired_unused'::text, v_authorization.provider_start_request_sha256,
      null::timestamptz, v_authorization.provider_start_reconciled_at;
    return;
  end if;
  if v_authorization.state in ('released','expired')
    or v_authorization.expires_at <= statement_timestamp() then
    v_resolved_at := statement_timestamp();
    update cloud_private.provider_execution_authorizations provider_auth set
      provider_start_reconciled_at = v_resolved_at,
      provider_start_operation_id = p_operation_id,
      provider_start_idempotency_key = p_idempotency_key,
      provider_start_body_sha256 = p_operation_body_sha256,
      provider_start_request_sha256 = p_provider_request_sha256
    where provider_auth.id = p_authorization_id
      and provider_auth.provider_started_at is null
      and provider_auth.provider_start_reconciled_at is null;
    if not found then
      raise exception 'provider start reconciliation raced another mutation'
        using errcode = '40001';
    end if;
    return query select p_authorization_id, p_job_id, 'expired_unused'::text,
      p_provider_request_sha256, null::timestamptz, v_resolved_at;
    return;
  end if;
  select job.* into v_job from cloud_control.jobs job
  where job.id = p_job_id for update;
  if not found then
    raise exception 'provider execution cannot start' using errcode = '42501';
  end if;
  select member.* into v_member from cloud_control.members member
  where member.id = v_authorization.member_id for update;
  if not found then
    raise exception 'provider execution cannot start' using errcode = '42501';
  end if;
  select profile.* into v_profile from cloud_control.public_processing_profiles profile
  where profile.id = v_authorization.profile_id for update;
  if not found then
    raise exception 'provider execution cannot start' using errcode = '42501';
  end if;
  select controls.* into v_controls from cloud_control.global_controls controls
  where controls.singleton for update;
  if not found then
    raise exception 'provider execution cannot start' using errcode = '42501';
  end if;
  select guard.* into v_guard from cloud_private.provider_call_guards guard
  where guard.id = v_authorization.guard_id for update;
  if not found then
    raise exception 'provider execution cannot start' using errcode = '42501';
  end if;
  select lease.* into v_lease from cloud_private.job_leases lease
  where lease.job_id = p_job_id and lease.device_id = p_device_id
    and lease.released_at is null for update;
  if not found then
    raise exception 'provider execution cannot start' using errcode = '42501';
  end if;
  perform 1 from cloud_private.quota_ledger ledger
  where ledger.member_id = v_authorization.member_id
    and ledger.resource_kind = 'job' and ledger.resource_id = p_job_id
    and ledger.dimension = 'provider_jobs' and ledger.state = 'reserved'
    and ledger.expires_at > statement_timestamp()
  for update;
  if not found then
    raise exception 'provider execution cannot start' using errcode = '42501';
  end if;
  if v_authorization.release_id is not null then
    select release.* into v_release from cloud_control.published_source_releases release
    where release.id = v_authorization.release_id for update;
    if not found or v_release.state <> 'published'
      or v_release.version <> v_authorization.release_version
      or v_release.checksum <> v_authorization.release_checksum then
      raise exception 'provider execution cannot start' using errcode = '42501';
    end if;
  end if;
  if v_authorization.state <> 'authorized'
    or v_authorization.expires_at <= statement_timestamp()
    or v_authorization.settlement_only
    or v_job.member_id <> v_authorization.member_id
    or v_job.row_version <> p_expected_job_row_version
    or v_job.status not in ('accepted_local','running_local')
    or not v_job.provider_bearing
    or v_job.processing_profile_id <> v_authorization.profile_id
    or v_job.processing_profile_version <> v_authorization.profile_version
    or v_member.account_status <> 'active'
    or v_controls.intake_state <> 'active'
    or v_controls.provider_spend_paused
    or v_profile.state <> 'published'
    or not v_profile.semantic_processing_allowed
    or v_profile.version <> v_authorization.profile_version
    or v_profile.checksum <> v_authorization.profile_checksum
    or v_profile.model_policy_id <> v_authorization.model_policy_id
    or v_profile.model_policy_checksum <> v_authorization.model_policy_checksum
    or v_profile.model_name <> v_authorization.model_name
    or v_profile.input_microusd_per_million_tokens
      <> v_authorization.input_microusd_per_million_tokens
    or v_profile.output_microusd_per_million_tokens
      <> v_authorization.output_microusd_per_million_tokens
    or v_authorization.maximum_input_tokens > v_profile.max_input_tokens
    or v_authorization.maximum_output_tokens > v_profile.max_output_tokens
    or v_authorization.maximum_total_tokens > v_profile.provider_token_limit
    or v_authorization.maximum_microusd > v_profile.provider_budget_microusd
    or not (v_job.request_kind = any(v_profile.allowed_request_kinds))
    or v_authorization.request_kind <> (case when v_job.request_kind = 'chat'
      then 'source_bounded_question' else 'artifact_generation' end)
    or v_guard.member_id <> v_authorization.member_id
    or v_guard.job_id <> p_job_id
    or v_guard.request_sha256 <> v_authorization.claim_envelope_sha256
    or v_guard.estimated_tokens <> v_authorization.maximum_total_tokens
    or v_guard.estimated_microusd <> v_authorization.maximum_microusd
    or v_guard.state <> 'reserved' or v_guard.finalized_at is not null
    or v_lease.lease_token_sha256 <> p_lease_token_sha256
    or v_lease.expires_at <= statement_timestamp()
    or exists (select 1 from cloud_control.deletion_requests deletion
      where deletion.member_id = v_authorization.member_id and deletion.completed_at is null)
    or exists (select 1 from cloud_private.delivery_records delivery
      where delivery.job_id = p_job_id) then
    raise exception 'provider execution cannot start' using errcode = '42501';
  end if;
  v_started_at := statement_timestamp();
  update cloud_private.provider_execution_authorizations provider_auth set
    provider_started_at = v_started_at,
    provider_start_operation_id = p_operation_id,
    provider_start_idempotency_key = p_idempotency_key,
    provider_start_body_sha256 = p_operation_body_sha256,
    provider_start_request_sha256 = p_provider_request_sha256
  where provider_auth.id = p_authorization_id
    and provider_auth.state = 'authorized'
    and provider_auth.provider_started_at is null;
  if not found then
    raise exception 'provider execution start raced another mutation' using errcode = '40001';
  end if;
  return query select p_authorization_id, p_job_id, 'started'::text,
    p_provider_request_sha256, v_started_at, null::timestamptz;
end
$function$;

create function cloud_private.release_unused_provider_authorization_v2(
  p_device_id uuid, p_operation_id uuid, p_idempotency_key text,
  p_operation_body_sha256 text, p_job_id uuid, p_lease_token_sha256 text,
  p_expected_job_row_version bigint, p_authorization_id uuid,
  p_authorization_sha256 text, p_release_evidence_sha256 text
)
returns table (
  authorization_id uuid, job_id uuid, outcome text, release_reason text,
  release_evidence_sha256 text, released_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_authorization cloud_private.provider_execution_authorizations%rowtype;
  v_released_at timestamptz;
  v_outcome text;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_operation_id is null or char_length(p_idempotency_key) not between 16 and 200
    or p_operation_body_sha256 !~ '^[0-9a-f]{64}$'
    or p_authorization_sha256 !~ '^[0-9a-f]{64}$'
    or p_release_evidence_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid provider release binding' using errcode = '22023';
  end if;
  select provider_auth.* into v_authorization
  from cloud_private.provider_execution_authorizations provider_auth
  where provider_auth.id = p_authorization_id for update;
  if not found or v_authorization.device_id <> p_device_id
    or v_authorization.job_id <> p_job_id
    or v_authorization.lease_token_sha256 <> p_lease_token_sha256
    or v_authorization.job_row_version <> p_expected_job_row_version
    or v_authorization.authorization_sha256 <> p_authorization_sha256 then
    raise exception 'provider release authorization mismatch' using errcode = '42501';
  end if;
  if v_authorization.release_reason is not null then
    if v_authorization.state <> 'released'
      or v_authorization.release_reason <> 'expired_unused'
      or v_authorization.release_operation_id <> p_operation_id
      or v_authorization.release_idempotency_key <> p_idempotency_key
      or v_authorization.release_body_sha256 <> p_operation_body_sha256
      or v_authorization.release_evidence_sha256 <> p_release_evidence_sha256 then
      raise exception 'provider release idempotency conflict' using errcode = '23505';
    end if;
    return query select v_authorization.id, v_authorization.job_id,
      'idempotent'::text, v_authorization.release_reason,
      v_authorization.release_evidence_sha256, v_authorization.finalized_at;
    return;
  end if;
  if v_authorization.provider_started_at is not null
    or v_authorization.state not in ('authorized','released','expired')
    or (v_authorization.state = 'authorized'
      and v_authorization.expires_at > statement_timestamp()) then
    raise exception 'provider authorization is not releasable as unused' using errcode = '42501';
  end if;
  v_outcome := case when v_authorization.state = 'authorized'
    then 'released' else 'already_released_unused' end;
  if v_authorization.state = 'authorized' then
    if not cloud_private.release_provider_execution_authorization_v2(
      p_authorization_id, true
    ) then
      raise exception 'provider authorization release raced another mutation'
        using errcode = '40001';
    end if;
  end if;
  v_released_at := coalesce(v_authorization.finalized_at, statement_timestamp());
  update cloud_private.provider_execution_authorizations provider_auth set
    state = 'released', finalized_at = coalesce(provider_auth.finalized_at, v_released_at),
    release_reason = 'expired_unused',
    release_evidence_sha256 = p_release_evidence_sha256,
    release_operation_id = p_operation_id,
    release_idempotency_key = p_idempotency_key,
    release_body_sha256 = p_operation_body_sha256
  where provider_auth.id = p_authorization_id;
  return query select provider_auth.id, provider_auth.job_id, v_outcome,
    provider_auth.release_reason, provider_auth.release_evidence_sha256,
    provider_auth.finalized_at
  from cloud_private.provider_execution_authorizations provider_auth
  where provider_auth.id = p_authorization_id;
end
$function$;

create function cloud_private.abort_provider_execution_before_call_v2(
  p_device_id uuid, p_operation_id uuid, p_idempotency_key text,
  p_operation_body_sha256 text, p_job_id uuid, p_lease_token_sha256 text,
  p_authorized_job_row_version bigint, p_authorization_id uuid,
  p_authorization_sha256 text, p_provider_request_sha256 text,
  p_abort_evidence_sha256 text
)
returns table (
  authorization_id uuid, job_id uuid, outcome text, abort_reason text,
  abort_evidence_sha256 text, aborted_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_authorization cloud_private.provider_execution_authorizations%rowtype;
  v_aborted_at timestamptz;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_operation_id is null or char_length(p_idempotency_key) not between 16 and 200
    or p_operation_body_sha256 !~ '^[0-9a-f]{64}$'
    or p_authorization_sha256 !~ '^[0-9a-f]{64}$'
    or p_provider_request_sha256 !~ '^[0-9a-f]{64}$'
    or p_abort_evidence_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid provider abort binding' using errcode = '22023';
  end if;
  select provider_auth.* into v_authorization
  from cloud_private.provider_execution_authorizations provider_auth
  where provider_auth.id = p_authorization_id for update;
  if not found or v_authorization.device_id <> p_device_id
    or v_authorization.job_id <> p_job_id
    or v_authorization.lease_token_sha256 <> p_lease_token_sha256
    or v_authorization.job_row_version <> p_authorized_job_row_version
    or v_authorization.authorization_sha256 <> p_authorization_sha256
    or v_authorization.provider_start_request_sha256 <> p_provider_request_sha256 then
    raise exception 'provider abort authorization mismatch' using errcode = '42501';
  end if;
  if v_authorization.state = 'released'
    and v_authorization.release_reason = 'aborted_before_provider_call' then
    if v_authorization.release_operation_id <> p_operation_id
      or v_authorization.release_idempotency_key <> p_idempotency_key
      or v_authorization.release_body_sha256 <> p_operation_body_sha256
      or v_authorization.release_evidence_sha256 <> p_abort_evidence_sha256 then
      raise exception 'provider abort idempotency conflict' using errcode = '23505';
    end if;
    return query select v_authorization.id, v_authorization.job_id,
      'idempotent'::text, v_authorization.release_reason,
      v_authorization.release_evidence_sha256, v_authorization.finalized_at;
    return;
  end if;
  if v_authorization.state <> 'authorized'
    or v_authorization.provider_started_at is null
    or v_authorization.provider_start_reconciled_at is not null
    or v_authorization.provider_request_sha256 is not null
    or v_authorization.provider_result_sha256 is not null
    or v_authorization.settlement_operation_id is not null then
    raise exception 'provider execution cannot be aborted before call'
      using errcode = '42501';
  end if;
  if not cloud_private.release_provider_call_v2(v_authorization.guard_id) then
    raise exception 'provider abort guard was not releasable' using errcode = '42501';
  end if;
  v_aborted_at := statement_timestamp();
  update cloud_private.provider_execution_authorizations provider_auth set
    state = 'released', finalized_at = v_aborted_at,
    release_reason = 'aborted_before_provider_call',
    release_evidence_sha256 = p_abort_evidence_sha256,
    release_operation_id = p_operation_id,
    release_idempotency_key = p_idempotency_key,
    release_body_sha256 = p_operation_body_sha256
  where provider_auth.id = p_authorization_id
    and provider_auth.state = 'authorized'
    and provider_auth.provider_started_at is not null
    and provider_auth.provider_result_sha256 is null;
  if not found then
    raise exception 'provider abort raced another mutation' using errcode = '40001';
  end if;
  return query select p_authorization_id, p_job_id, 'aborted'::text,
    'aborted_before_provider_call'::text, p_abort_evidence_sha256, v_aborted_at;
end
$function$;

create function cloud_private.report_provider_execution_uncertain_v2(
  p_device_id uuid, p_operation_id uuid, p_idempotency_key text,
  p_operation_body_sha256 text, p_job_id uuid, p_lease_token_sha256 text,
  p_expected_job_row_version bigint, p_authorized_job_row_version bigint,
  p_authorization_id uuid, p_authorization_sha256 text,
  p_provider_request_sha256 text, p_uncertainty_reason text,
  p_uncertainty_evidence_sha256 text
)
returns table (
  authorization_id uuid, job_id uuid, incident_id uuid, outcome text,
  uncertainty_reason text, uncertainty_evidence_sha256 text,
  job_row_version bigint, recorded_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_authorization cloud_private.provider_execution_authorizations%rowtype;
  v_guard cloud_private.provider_call_guards%rowtype;
  v_job cloud_control.jobs%rowtype;
  v_recorded_at timestamptz;
  v_job_row_version bigint;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_operation_id is null or char_length(p_idempotency_key) not between 16 and 200
    or p_operation_body_sha256 !~ '^[0-9a-f]{64}$'
    or p_authorization_sha256 !~ '^[0-9a-f]{64}$'
    or p_provider_request_sha256 !~ '^[0-9a-f]{64}$'
    or p_uncertainty_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or p_uncertainty_reason not in (
      'network_or_timeout_after_start','provider_usage_missing',
      'provider_usage_outside_authorization','provider_response_lost_after_start',
      'local_crash_after_provider_response','canonical_persistence_failed_after_response'
    ) then
    raise exception 'invalid provider uncertainty binding' using errcode = '22023';
  end if;
  select provider_auth.* into v_authorization
  from cloud_private.provider_execution_authorizations provider_auth
  where provider_auth.id = p_authorization_id for update;
  if not found or v_authorization.device_id <> p_device_id
    or v_authorization.job_id <> p_job_id
    or v_authorization.lease_token_sha256 <> p_lease_token_sha256
    or v_authorization.job_row_version <> p_authorized_job_row_version
    or v_authorization.authorization_sha256 <> p_authorization_sha256
    or v_authorization.provider_started_at is null
    or v_authorization.provider_start_request_sha256 <> p_provider_request_sha256 then
    raise exception 'provider uncertainty authorization mismatch' using errcode = '42501';
  end if;
  if v_authorization.state in ('uncertain','resolved_uncertain') then
    if v_authorization.uncertainty_incident_id <> p_operation_id
      or v_authorization.uncertainty_idempotency_key <> p_idempotency_key
      or v_authorization.uncertainty_body_sha256 <> p_operation_body_sha256
      or v_authorization.uncertainty_reason <> p_uncertainty_reason
      or v_authorization.uncertainty_evidence_sha256 <> p_uncertainty_evidence_sha256 then
      raise exception 'provider uncertainty idempotency conflict' using errcode = '23505';
    end if;
    return query select v_authorization.id, v_authorization.job_id,
      v_authorization.uncertainty_incident_id, 'idempotent'::text,
      v_authorization.uncertainty_reason, v_authorization.uncertainty_evidence_sha256,
      (select job.row_version from cloud_control.jobs job
        where job.id = v_authorization.job_id), v_authorization.uncertainty_recorded_at;
    return;
  end if;
  if v_authorization.state <> 'authorized' then
    raise exception 'provider execution cannot become uncertain' using errcode = '42501';
  end if;
  select job.* into v_job from cloud_control.jobs job where job.id = p_job_id for update;
  if not found or v_job.member_id <> v_authorization.member_id
    or v_job.row_version <> p_expected_job_row_version
    or p_expected_job_row_version < p_authorized_job_row_version
    or v_job.status not in ('accepted_local','running_local','cancel_requested') then
    raise exception 'provider uncertainty job binding mismatch' using errcode = '42501';
  end if;
  select guard.* into v_guard from cloud_private.provider_call_guards guard
  where guard.id = v_authorization.guard_id for update;
  if not found or v_guard.state <> 'reserved' or v_guard.finalized_at is not null then
    raise exception 'provider uncertainty guard mismatch' using errcode = '42501';
  end if;
  perform 1 from cloud_private.member_quota_counters counter
  where counter.member_id = v_authorization.member_id and counter.concurrent_ai_jobs > 0
  for update;
  if not found then
    raise exception 'provider uncertainty member counter mismatch' using errcode = '23514';
  end if;
  perform 1 from cloud_private.global_quota_counters counter
  where counter.singleton and counter.concurrent_provider_jobs > 0 for update;
  if not found then
    raise exception 'provider uncertainty global counter mismatch' using errcode = '23514';
  end if;
  v_recorded_at := statement_timestamp();
  insert into cloud_private.incident_records (
    id, incident_class, severity, member_id, device_id, safe_code,
    evidence_sha256, state, created_at
  ) values (
    p_operation_id, 'quota', 'high', v_authorization.member_id, p_device_id,
    'provider_execution_uncertain', p_uncertainty_evidence_sha256, 'open', v_recorded_at
  );
  update cloud_private.provider_call_guards guard set
    state = 'uncertain', finalized_at = v_recorded_at,
    uncertainty_reason = p_uncertainty_reason,
    uncertainty_evidence_sha256 = p_uncertainty_evidence_sha256
  where guard.id = v_authorization.guard_id and guard.state = 'reserved';
  update cloud_private.provider_execution_authorizations provider_auth set
    state = 'uncertain', finalized_at = v_recorded_at,
    uncertainty_reason = p_uncertainty_reason,
    uncertainty_evidence_sha256 = p_uncertainty_evidence_sha256,
    uncertainty_incident_id = p_operation_id,
    uncertainty_recorded_at = v_recorded_at,
    uncertainty_idempotency_key = p_idempotency_key,
    uncertainty_body_sha256 = p_operation_body_sha256
  where provider_auth.id = p_authorization_id and provider_auth.state = 'authorized';
  update cloud_private.member_quota_counters counter set
    concurrent_ai_jobs = counter.concurrent_ai_jobs - 1,
    updated_at = v_recorded_at, row_version = counter.row_version + 1
  where counter.member_id = v_authorization.member_id;
  update cloud_private.global_quota_counters counter set
    concurrent_provider_jobs = counter.concurrent_provider_jobs - 1,
    updated_at = v_recorded_at, row_version = counter.row_version + 1
  where counter.singleton;
  update cloud_control.global_controls controls set provider_spend_paused = true
  where controls.singleton and not controls.provider_spend_paused;
  update cloud_control.jobs job set
    status = 'failed_terminal', safe_error_code = 'provider_execution_uncertain',
    safe_error_message = 'Provider execution requires owner reconciliation.'
  where job.id = p_job_id and job.row_version = p_expected_job_row_version
  returning job.row_version into v_job_row_version;
  if not found then
    raise exception 'provider uncertainty job transition raced another mutation'
      using errcode = '40001';
  end if;
  update cloud_private.job_leases lease set
    released_at = coalesce(lease.released_at, v_recorded_at),
    release_reason = coalesce(lease.release_reason, 'failed')
  where lease.job_id = p_job_id and lease.released_at is null;
  insert into cloud_control.job_events (
    job_id, member_id, sequence, event_type, safe_stage, safe_payload
  ) values (
    p_job_id, v_authorization.member_id, cloud_private.next_job_event_sequence(p_job_id),
    'provider_execution_uncertain', 'failed_terminal',
    jsonb_build_object('reason', p_uncertainty_reason, 'incidentId', p_operation_id)
  );
  return query select p_authorization_id, p_job_id, p_operation_id, 'recorded'::text,
    p_uncertainty_reason, p_uncertainty_evidence_sha256, v_job_row_version, v_recorded_at;
end
$function$;

-- Internal terminalizer shared by the signed owner command and the already-authorized account
-- deletion acknowledgement. Exact mode uses dashboard evidence; conservative modes book the
-- authorization ceiling explicitly and never present it as observed provider usage.
create function cloud_private.resolve_provider_uncertainty_accounting_v2(
  p_authorization_id uuid, p_resolution_basis text,
  p_input_tokens bigint, p_output_tokens bigint, p_total_tokens bigint,
  p_accounted_microusd bigint, p_resolution_evidence_sha256 text,
  p_command_id uuid, p_command_sha256 text
)
returns boolean language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_authorization cloud_private.provider_execution_authorizations%rowtype;
  v_guard cloud_private.provider_call_guards%rowtype;
  v_input bigint;
  v_output bigint;
  v_total bigint;
  v_microusd bigint;
begin
  if p_resolution_basis not in (
      'exact_provider_dashboard','conservative_maximum','conservative_deletion_maximum'
    ) or p_resolution_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or ((p_command_id is null) <> (p_command_sha256 is null))
    or (p_command_sha256 is not null and p_command_sha256 !~ '^[0-9a-f]{64}$') then
    raise exception 'invalid provider uncertainty resolution' using errcode = '22023';
  end if;
  select provider_auth.* into v_authorization
  from cloud_private.provider_execution_authorizations provider_auth
  where provider_auth.id = p_authorization_id for update;
  if not found then return false; end if;
  if v_authorization.state = 'resolved_uncertain' then
    return v_authorization.uncertainty_resolution_basis = p_resolution_basis
      and v_authorization.uncertainty_resolution_evidence_sha256 = p_resolution_evidence_sha256
      and v_authorization.uncertainty_resolution_command_id is not distinct from p_command_id
      and v_authorization.uncertainty_resolution_command_sha256 is not distinct from p_command_sha256
      and (
        (p_resolution_basis = 'exact_provider_dashboard'
          and v_authorization.actual_input_tokens is not distinct from p_input_tokens
          and v_authorization.actual_output_tokens is not distinct from p_output_tokens
          and v_authorization.actual_total_tokens is not distinct from p_total_tokens
          and v_authorization.actual_microusd is not distinct from p_accounted_microusd)
        or
        (p_resolution_basis in ('conservative_maximum','conservative_deletion_maximum')
          and p_input_tokens is null and p_output_tokens is null
          and p_total_tokens is null and p_accounted_microusd is null)
      );
  end if;
  if v_authorization.state <> 'uncertain' then
    raise exception 'provider uncertainty is not open' using errcode = '42501';
  end if;
  if p_resolution_basis = 'exact_provider_dashboard' then
    v_input := p_input_tokens; v_output := p_output_tokens;
    v_total := p_total_tokens; v_microusd := p_accounted_microusd;
    if v_input is null or v_output is null or v_total is null or v_microusd is null
      or v_input < 0 or v_output < 0 or v_total <> v_input + v_output
      or v_input > v_authorization.maximum_input_tokens
      or v_output > v_authorization.maximum_output_tokens
      or v_total > v_authorization.maximum_total_tokens
      or v_microusd > v_authorization.maximum_microusd
      or v_microusd <> (
        (v_input * v_authorization.input_microusd_per_million_tokens
          + v_output * v_authorization.output_microusd_per_million_tokens
          + 999999) / 1000000
      ) then
      raise exception 'exact provider uncertainty resolution exceeds authorization'
        using errcode = '42501';
    end if;
  else
    if p_input_tokens is not null or p_output_tokens is not null
      or p_total_tokens is not null or p_accounted_microusd is not null then
      raise exception 'conservative provider resolution cannot claim observed usage'
        using errcode = '22023';
    end if;
    v_input := v_authorization.maximum_input_tokens;
    v_output := v_authorization.maximum_output_tokens;
    v_total := v_authorization.maximum_total_tokens;
    v_microusd := v_authorization.maximum_microusd;
  end if;
  select guard.* into v_guard from cloud_private.provider_call_guards guard
  where guard.id = v_authorization.guard_id for update;
  if not found or v_guard.state <> 'uncertain'
    or v_guard.estimated_tokens <> v_authorization.maximum_total_tokens
    or v_guard.estimated_microusd <> v_authorization.maximum_microusd then
    raise exception 'provider uncertainty guard is inconsistent' using errcode = '23514';
  end if;
  perform 1 from cloud_private.member_quota_counters counter
  where counter.member_id = v_authorization.member_id
    and counter.provider_tokens_reserved_day >= v_guard.estimated_tokens
    and counter.provider_microusd_reserved_month >= v_guard.estimated_microusd
  for update;
  if not found then raise exception 'member uncertainty reservation is inconsistent' using errcode='23514'; end if;
  perform 1 from cloud_private.global_quota_counters counter
  where counter.singleton and counter.provider_microusd_reserved >= v_guard.estimated_microusd
  for update;
  if not found then raise exception 'global uncertainty reservation is inconsistent' using errcode='23514'; end if;
  update cloud_private.provider_call_guards guard set
    state = 'resolved_uncertain', actual_tokens = v_total, actual_microusd = v_microusd,
    uncertainty_resolution_basis = p_resolution_basis,
    uncertainty_resolution_evidence_sha256 = p_resolution_evidence_sha256
  where guard.id = v_guard.id and guard.state = 'uncertain';
  update cloud_private.member_quota_counters counter set
    provider_tokens_reserved_day = counter.provider_tokens_reserved_day - v_guard.estimated_tokens,
    provider_tokens_used_day = counter.provider_tokens_used_day + v_total,
    provider_microusd_reserved_month = counter.provider_microusd_reserved_month - v_guard.estimated_microusd,
    provider_microusd_used_month = counter.provider_microusd_used_month + v_microusd,
    updated_at = statement_timestamp(), row_version = counter.row_version + 1
  where counter.member_id = v_authorization.member_id;
  update cloud_private.global_quota_counters counter set
    provider_microusd_reserved = counter.provider_microusd_reserved - v_guard.estimated_microusd,
    provider_microusd_used = counter.provider_microusd_used + v_microusd,
    updated_at = statement_timestamp(), row_version = counter.row_version + 1
  where counter.singleton;
  update cloud_private.provider_execution_authorizations provider_auth set
    state = 'resolved_uncertain', actual_input_tokens = v_input,
    actual_output_tokens = v_output, actual_total_tokens = v_total,
    actual_microusd = v_microusd,
    uncertainty_resolution_basis = p_resolution_basis,
    uncertainty_resolution_evidence_sha256 = p_resolution_evidence_sha256,
    uncertainty_resolution_command_id = p_command_id,
    uncertainty_resolution_command_sha256 = p_command_sha256
  where provider_auth.id = p_authorization_id and provider_auth.state = 'uncertain';
  update cloud_private.incident_records incident set
    state = 'resolved', resolved_at = coalesce(incident.resolved_at, statement_timestamp())
  where incident.id = v_authorization.uncertainty_incident_id and incident.state <> 'resolved';
  return true;
end
$function$;

create function cloud_private.settle_provider_execution_v2(
  p_device_id uuid, p_operation_id uuid, p_idempotency_key text,
  p_operation_body_sha256 text, p_job_id uuid, p_lease_token_sha256 text,
  p_expected_job_row_version bigint, p_authorized_job_row_version bigint,
  p_authorization_id uuid,
  p_authorization_sha256 text, p_provider_request_sha256 text,
  p_model_policy_checksum text, p_input_tokens bigint, p_output_tokens bigint,
  p_total_tokens bigint, p_actual_microusd bigint, p_provider_result_sha256 text
)
returns table (
  authorization_id uuid, job_id uuid, authorization_sha256 text, outcome text,
  authorized_job_row_version bigint, settlement_job_row_version bigint,
  authoritative_job_status text,
  input_tokens bigint, output_tokens bigint, total_tokens bigint,
  actual_microusd bigint, provider_result_sha256 text, settled_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_authorization cloud_private.provider_execution_authorizations%rowtype;
  v_job cloud_control.jobs%rowtype;
  v_outcome text := 'settled';
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_operation_id is null or char_length(p_idempotency_key) not between 16 and 200
    or p_operation_body_sha256 !~ '^[0-9a-f]{64}$'
    or p_expected_job_row_version < 1 or p_authorized_job_row_version < 1
    or p_authorization_sha256 !~ '^[0-9a-f]{64}$'
    or p_provider_request_sha256 !~ '^[0-9a-f]{64}$'
    or p_model_policy_checksum !~ '^[0-9a-f]{64}$'
    or p_provider_result_sha256 !~ '^[0-9a-f]{64}$'
    or p_input_tokens < 0 or p_output_tokens < 0
    or p_total_tokens <> p_input_tokens + p_output_tokens or p_actual_microusd < 0 then
    raise exception 'invalid provider settlement request' using errcode = '22023';
  end if;
  select * into v_authorization from cloud_private.provider_execution_authorizations
  where id = p_authorization_id for update;
  if not found or v_authorization.device_id <> p_device_id
    or v_authorization.job_id <> p_job_id
    or v_authorization.lease_token_sha256 <> p_lease_token_sha256
    or v_authorization.job_row_version <> p_authorized_job_row_version
    or v_authorization.authorization_sha256 <> p_authorization_sha256
    or v_authorization.model_policy_checksum <> p_model_policy_checksum
    or v_authorization.provider_started_at is null
    or v_authorization.provider_start_request_sha256 <> p_provider_request_sha256 then
    raise exception 'provider settlement binding mismatch' using errcode = '42501';
  end if;
  if v_authorization.state = 'settled' then
    if v_authorization.settlement_operation_id <> p_operation_id
      or v_authorization.settlement_idempotency_key <> p_idempotency_key
      or v_authorization.settlement_body_sha256 <> p_operation_body_sha256
      or v_authorization.provider_request_sha256 <> p_provider_request_sha256
      or v_authorization.actual_input_tokens <> p_input_tokens
      or v_authorization.actual_output_tokens <> p_output_tokens
      or v_authorization.actual_total_tokens <> p_total_tokens
      or v_authorization.actual_microusd <> p_actual_microusd
      or v_authorization.provider_result_sha256 <> p_provider_result_sha256 then
      raise exception 'provider settlement idempotency conflict' using errcode = '23505';
    end if;
    v_outcome := 'idempotent';
  elsif v_authorization.state <> 'authorized'
    or p_input_tokens > v_authorization.maximum_input_tokens
    or p_output_tokens > v_authorization.maximum_output_tokens
    or p_total_tokens > v_authorization.maximum_total_tokens
    or p_actual_microusd > v_authorization.maximum_microusd
    or p_actual_microusd <> (
      (p_input_tokens * v_authorization.input_microusd_per_million_tokens
        + p_output_tokens * v_authorization.output_microusd_per_million_tokens
        + 999999) / 1000000
    ) then
    raise exception 'provider settlement denied' using errcode = '42501';
  else
    select * into v_job from cloud_control.jobs where id = p_job_id for update;
    if not found or v_job.member_id <> v_authorization.member_id
      or p_expected_job_row_version < p_authorized_job_row_version
      or p_expected_job_row_version > v_job.row_version
      or exists (select 1 from cloud_private.delivery_records delivery where delivery.job_id = p_job_id) then
      raise exception 'provider settlement job binding is invalid' using errcode = '42501';
    end if;
    if not cloud_private.settle_provider_call_v2(
      v_authorization.guard_id, p_total_tokens, p_actual_microusd,
      p_provider_result_sha256
    ) then
      raise exception 'provider call settlement mismatch' using errcode = '23505';
    end if;
    update cloud_private.provider_execution_authorizations set
      state = 'settled', provider_request_sha256 = p_provider_request_sha256,
      settlement_job_row_version = v_job.row_version,
      settlement_job_status = v_job.status,
      settlement_operation_id = p_operation_id,
      settlement_idempotency_key = p_idempotency_key,
      settlement_body_sha256 = p_operation_body_sha256,
      actual_input_tokens = p_input_tokens, actual_output_tokens = p_output_tokens,
      actual_total_tokens = p_total_tokens, actual_microusd = p_actual_microusd,
      provider_result_sha256 = p_provider_result_sha256,
      finalized_at = statement_timestamp()
    where id = p_authorization_id;
  end if;
  select * into strict v_authorization from cloud_private.provider_execution_authorizations
  where id = p_authorization_id;
  return query select v_authorization.id, v_authorization.job_id,
    v_authorization.authorization_sha256, v_outcome, v_authorization.job_row_version,
    v_authorization.settlement_job_row_version, v_authorization.settlement_job_status,
    v_authorization.actual_input_tokens, v_authorization.actual_output_tokens,
    v_authorization.actual_total_tokens, v_authorization.actual_microusd,
    v_authorization.provider_result_sha256, v_authorization.finalized_at;
end
$function$;

create function cloud_private.expire_provider_execution_authorizations_v2(p_limit integer default 100)
returns integer language plpgsql volatile security definer set search_path = ''
as $function$
declare v_id uuid; v_count integer := 0;
begin
  if p_limit not between 1 and 500 then raise exception 'invalid provider expiry limit' using errcode = '22023'; end if;
  for v_id in select provider_auth.id
    from cloud_private.provider_execution_authorizations provider_auth
    where provider_auth.state = 'authorized'
      and provider_auth.provider_started_at is null
      and provider_auth.expires_at <= statement_timestamp()
    order by provider_auth.expires_at limit p_limit for update skip locked
  loop
    if cloud_private.release_provider_execution_authorization_v2(v_id, true) then
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end
$function$;

create function cloud_private.release_provider_execution_on_job_state_trigger()
returns trigger language plpgsql volatile security definer set search_path = ''
as $function$
declare v_authorization_id uuid;
begin
  if new.status in ('cancelled','failed_retryable','failed_terminal','expired','suspended','deleting','deleted')
    and new.status is distinct from old.status then
    select provider_auth.id into v_authorization_id
    from cloud_private.provider_execution_authorizations provider_auth
    where provider_auth.job_id = new.id and provider_auth.state = 'authorized'
      and provider_auth.provider_started_at is null
    for update;
    if found then perform cloud_private.release_provider_execution_authorization_v2(v_authorization_id, false); end if;
  end if;
  return new;
end
$function$;
create trigger jobs_release_provider_execution_v2
after update on cloud_control.jobs
for each row execute function cloud_private.release_provider_execution_on_job_state_trigger();

create function cloud_private.expire_quota_reservations_v2(p_limit integer default 500)
returns integer language plpgsql volatile security definer set search_path = ''
as $function$
declare v_entry cloud_private.quota_ledger%rowtype; v_count integer := 0;
begin
  if p_limit not between 1 and 5000 then raise exception 'invalid expiry limit' using errcode = '22023'; end if;
  for v_entry in select ledger.* from cloud_private.quota_ledger ledger
    where ledger.state = 'reserved' and ledger.expires_at <= statement_timestamp()
      and (
        ledger.resource_kind <> 'job'
        or exists (
          select 1 from cloud_control.jobs job
          where job.id = ledger.resource_id and job.status in (
            'completed','cancelled','failed_terminal','expired','deleting','deleted'
          )
        )
      )
    order by ledger.expires_at limit p_limit for update skip locked
  loop
    update cloud_private.quota_ledger set state = 'expired', finalized_at = statement_timestamp()
    where id = v_entry.id and state = 'reserved';
    if found then
      update cloud_private.member_quota_counters set
        pending_ingress_bytes = case when v_entry.dimension = 'pending_ingress_bytes'
          then pending_ingress_bytes - v_entry.reserved_amount else pending_ingress_bytes end,
        retained_source_files = case when v_entry.dimension = 'retained_source_files'
          then retained_source_files - v_entry.reserved_amount::integer else retained_source_files end,
        active_jobs = case when v_entry.dimension = 'active_jobs'
          then greatest(active_jobs - v_entry.reserved_amount::integer, 0) else active_jobs end,
        provider_tokens_reserved_day = case when v_entry.dimension = 'provider_tokens'
          then greatest(provider_tokens_reserved_day - v_entry.reserved_amount, 0) else provider_tokens_reserved_day end,
        provider_microusd_reserved_month = case when v_entry.dimension = 'provider_microusd'
          then greatest(provider_microusd_reserved_month - v_entry.reserved_amount, 0) else provider_microusd_reserved_month end,
        result_bytes_reserved = case when v_entry.dimension = 'result_bytes'
          then greatest(result_bytes_reserved - v_entry.reserved_amount, 0) else result_bytes_reserved end,
        storage_bytes_reserved = case when v_entry.dimension = 'storage_bytes'
          then storage_bytes_reserved - v_entry.reserved_amount else storage_bytes_reserved end,
        updated_at = statement_timestamp(), row_version = row_version + 1
      where member_id = v_entry.member_id;
      if v_entry.dimension = 'active_jobs' then
        update cloud_private.global_quota_counters set active_jobs = greatest(active_jobs - v_entry.reserved_amount::integer, 0),
          updated_at = statement_timestamp(), row_version = row_version + 1 where singleton;
      end if;
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end
$function$;

create function cloud_private.evaluate_global_safety_state(
  p_usage_consumed_units bigint, p_usage_allocation_units bigint
)
returns text language plpgsql volatile security definer set search_path = ''
as $function$
declare v_percent numeric; v_state text;
begin
  if p_usage_consumed_units < 0 or p_usage_allocation_units <= 0 then
    raise exception 'invalid allocation usage' using errcode = '22023';
  end if;
  v_percent := (p_usage_consumed_units::numeric * 100) / p_usage_allocation_units;
  v_state := case when v_percent >= 100 then 'exhausted'
    when v_percent >= 90 then 'intake_paused'
    when v_percent >= 75 then 'warning'
    when v_percent >= 50 then 'informational' else 'healthy' end;
  update cloud_control.global_controls set
    usage_consumed_units = p_usage_consumed_units,
    usage_allocation_units = p_usage_allocation_units,
    usage_watermark_percent = least(100, floor(v_percent)::integer),
    safety_state = v_state,
    provider_spend_paused = provider_spend_paused or v_percent >= 90,
    intake_state = case when v_percent >= 90 then 'paused' else intake_state end
  where singleton;
  return v_state;
end
$function$;

-- Correct the immediate pre-execution cancellation transition used by request_job_cancellation.
create or replace function cloud_private.enforce_job_transition()
returns trigger language plpgsql volatile security invoker set search_path = ''
as $function$
declare transition_allowed boolean := false;
begin
  if new.id is distinct from old.id or new.member_id is distinct from old.member_id
    or new.request_kind is distinct from old.request_kind
    or new.processing_profile_id is distinct from old.processing_profile_id
    or new.processing_profile_version is distinct from old.processing_profile_version
    or new.source_release_id is distinct from old.source_release_id
    or new.source_release_version is distinct from old.source_release_version
    or new.provider_bearing is distinct from old.provider_bearing
    or new.created_at is distinct from old.created_at then
    raise exception 'job envelope identity is immutable' using errcode = '23514';
  end if;
  transition_allowed := new.status = old.status
    or (old.status = 'draft' and new.status in ('awaiting_upload','queued_cloud','cancel_requested','cancelled','expired','deleting'))
    or (old.status = 'awaiting_upload' and new.status in ('queued_cloud','cancel_requested','cancelled','expired','quarantined','suspended','deleting'))
    or (old.status = 'queued_cloud' and new.status in ('leased','cancel_requested','cancelled','expired','failed_retryable','failed_terminal','quarantined','suspended','deleting'))
    or (old.status = 'leased' and new.status in ('importing_local','queued_cloud','cancel_requested','failed_retryable','failed_terminal','suspended','deleting'))
    or (old.status = 'importing_local' and new.status in ('accepted_local','cancel_requested','failed_retryable','failed_terminal','quarantined','suspended','deleting'))
    or (old.status = 'accepted_local' and new.status in ('running_local','cancel_requested','failed_retryable','failed_terminal','suspended','deleting'))
    or (old.status = 'running_local' and new.status in ('result_pending_delivery','cancel_requested','failed_retryable','failed_terminal','suspended','deleting'))
    or (old.status = 'result_pending_delivery' and new.status in ('completed','deleting'))
    or (old.status = 'cancel_requested' and new.status in ('cancelled','accepted_local','running_local','result_pending_delivery','completed','failed_retryable','failed_terminal','deleting'))
    or (old.status = 'failed_retryable' and new.status in ('queued_cloud','cancel_requested','failed_terminal','expired','suspended','deleting'))
    or (old.status = 'quarantined' and new.status in ('queued_cloud','failed_terminal','expired','deleting'))
    or (old.status = 'suspended' and new.status in ('queued_cloud','cancel_requested','failed_terminal','expired','deleting'))
    or (old.status in ('completed','cancelled','failed_terminal','expired') and new.status = 'deleting')
    or (old.status = 'deleting' and new.status = 'deleted');
  if not transition_allowed then
    raise exception 'illegal job state transition: % -> %', old.status, new.status using errcode = '23514';
  end if;
  if new.status = 'completed' and old.status <> 'completed' then new.completed_at := coalesce(new.completed_at, statement_timestamp());
  elsif new.status = 'deleted' then new.deleted_at := coalesce(new.deleted_at, statement_timestamp()); end if;
  new.row_version := old.row_version + 1; new.updated_at := statement_timestamp(); return new;
end
$function$;

create function cloud_private.complete_job_delivery_v2(
  p_device_id uuid, p_job_id uuid, p_lease_token_sha256 text,
  p_expected_row_version bigint, p_delivery_id uuid, p_artifact_type text,
  p_result_sha256 text, p_result_bytes bigint, p_provenance_summary jsonb,
  p_acceptance_evidence_sha256 text, p_delivery_evidence_sha256 text,
  p_safe_projection_version text, p_safe_projection_sha256 text
)
returns table (artifact_id uuid, row_version bigint, created boolean)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_member_id uuid; v_provider_bearing boolean; v_object_key text; v_result record;
begin
  if p_safe_projection_version <> 'agng-result-v1'
    or p_safe_projection_sha256 !~ '^[0-9a-f]{64}$'
    or p_acceptance_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or p_delivery_evidence_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid typed delivery evidence' using errcode = '22023';
  end if;
  select job.member_id, job.provider_bearing into v_member_id, v_provider_bearing
  from cloud_control.jobs job
  where job.id = p_job_id for update;
  if not found then raise exception 'job not found' using errcode = '42501'; end if;
  if v_provider_bearing and not exists (
    select 1 from cloud_private.provider_execution_authorizations provider_auth
    where provider_auth.job_id = p_job_id and provider_auth.device_id = p_device_id
      and provider_auth.lease_token_sha256 = p_lease_token_sha256
      and provider_auth.state = 'settled'
  ) then
    raise exception 'provider-bearing delivery requires one settled authorization' using errcode = '42501';
  end if;
  v_object_key := v_member_id::text || '/' || p_job_id::text || '/' || p_delivery_id::text || '/result';
  select * into v_result from cloud_private.complete_job_delivery(
    p_device_id, p_job_id, p_lease_token_sha256, p_expected_row_version,
    p_delivery_id, p_artifact_type, v_object_key, p_result_sha256,
    p_result_bytes, p_provenance_summary, p_delivery_evidence_sha256
  );
  insert into cloud_private.delivery_records (
    delivery_id, job_id, member_id, device_id, acceptance_evidence_sha256,
    delivery_evidence_sha256, safe_projection_version, safe_projection_sha256,
    result_sha256, result_bytes, acknowledged_at
  ) values (
    p_delivery_id, p_job_id, v_member_id, p_device_id, p_acceptance_evidence_sha256,
    p_delivery_evidence_sha256, p_safe_projection_version, p_safe_projection_sha256,
    p_result_sha256, p_result_bytes, statement_timestamp()
  ) on conflict (delivery_id) do update set
    acknowledged_at = coalesce(cloud_private.delivery_records.acknowledged_at, statement_timestamp())
  where cloud_private.delivery_records.job_id = excluded.job_id
    and cloud_private.delivery_records.result_sha256 = excluded.result_sha256
    and cloud_private.delivery_records.safe_projection_sha256 = excluded.safe_projection_sha256;
  return query select v_result.artifact_id::uuid, v_result.row_version::bigint, v_result.created::boolean;
end
$function$;

create function cloud_private.claim_next_job_v2(
  p_device_id uuid, p_lease_token_sha256 text, p_lease_seconds integer,
  p_contract_major integer
)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_claim record;
  v_payload jsonb;
  v_uploads jsonb;
  v_aliases jsonb;
  v_lease record;
  v_job record;
  v_export cloud_private.owner_export_preparations%rowtype;
  v_upload_count integer;
  v_alias_count integer;
  v_source_scope text;
  v_request_kind text;
  v_frozen_profile jsonb;
  v_claim_envelope jsonb;
  v_claim_envelope_sha256 text;
  v_idempotency_key text;
begin
  select * into v_claim from cloud_private.claim_next_job(
    p_device_id, p_lease_token_sha256, p_lease_seconds, p_contract_major
  );
  if not found then return null; end if;
  select payload.payload into strict v_payload from cloud_private.job_payloads payload
  where payload.job_id = v_claim.job_id and payload.member_id = v_claim.member_id;
  select job.request_kind, job.processing_profile_id, job.processing_profile_version,
    job.source_release_id, job.source_release_version, profile.checksum as profile_checksum,
    release.checksum as release_checksum
  into strict v_job
  from cloud_control.jobs job
  join cloud_control.public_processing_profiles profile
    on profile.id = job.processing_profile_id and profile.version = job.processing_profile_version
  left join cloud_control.published_source_releases release
    on release.id = job.source_release_id and release.version = job.source_release_version
  where job.id = v_claim.job_id and job.member_id = v_claim.member_id;
  select record.idempotency_key into strict v_idempotency_key
  from cloud_private.idempotency_records record
  where record.member_id = v_claim.member_id and record.operation = 'submit_job'
    and record.resource_id = v_claim.job_id;
  select lease.claimed_at, lease.heartbeat_at into strict v_lease
  from cloud_private.job_leases lease where lease.job_id = v_claim.job_id
    and lease.device_id = p_device_id and lease.released_at is null;
  select coalesce(jsonb_agg(jsonb_build_object(
    'uploadId', upload.id, 'objectId', upload.id,
    'opaqueObjectKey', upload.storage_object_key,
    'displayName', upload.original_display_name,
    'expectedBytes', manifest.expected_bytes,
    'expectedSha256', manifest.expected_sha256,
    'declaredMediaType', upload.declared_media_type,
    'detectedMediaType', upload.detected_media_type
  ) order by source.ordinal), '[]'::jsonb) into v_uploads
  from cloud_control.job_sources source
  join cloud_control.uploads upload on upload.id = source.upload_id and upload.member_id = source.member_id
  join cloud_control.upload_manifests manifest on manifest.upload_id = upload.id and manifest.member_id = upload.member_id
  where source.job_id = v_claim.job_id and source.source_kind = 'member_upload';
  select coalesce(jsonb_agg(alias.opaque_alias order by source.ordinal), '[]'::jsonb)
    into v_aliases
  from cloud_control.job_sources source
  join cloud_control.published_source_aliases alias
    on alias.id = source.source_alias_id and alias.release_id = source.source_release_id
  where source.job_id = v_claim.job_id and source.source_kind = 'published_alias';
  v_upload_count := jsonb_array_length(v_uploads);
  v_alias_count := jsonb_array_length(v_aliases);
  v_source_scope := case
    when v_upload_count > 0 and v_alias_count = 0 then 'member_uploads'
    when v_upload_count = 0 and v_alias_count > 0 then 'published_corpus'
    when v_upload_count > 0 and v_alias_count > 0 then 'published_corpus_and_member_uploads'
    else null
  end;
  if v_source_scope is null then
    raise exception 'claimed job has no authoritative sources' using errcode = '23514';
  end if;
  v_request_kind := case when v_job.request_kind = 'chat'
    then 'source_bounded_question' else 'artifact_generation' end;
  v_frozen_profile := jsonb_build_object(
    'profileId', v_job.processing_profile_id,
    'profileVersion', v_job.processing_profile_version,
    'profileChecksum', v_job.profile_checksum
  );
  if v_job.source_release_id is not null then
    v_frozen_profile := v_frozen_profile || jsonb_build_object(
      'releaseId', v_job.source_release_id,
      'releaseVersion', v_job.source_release_version,
      'releaseChecksum', v_job.release_checksum
    );
  end if;
  v_claim_envelope := jsonb_build_object(
    'protocolVersion', '1.0.0',
    'jobId', v_claim.job_id,
    'internalMemberId', v_claim.member_id,
    'idempotencyKey', v_idempotency_key,
    'canonicalRequestSha256', (select request_sha256 from cloud_private.job_payloads where job_id = v_claim.job_id),
    'requestKind', v_request_kind,
    'sourceScope', v_source_scope,
    'frozenProfile', v_frozen_profile,
    'selectedPublicSourceAliases', v_aliases,
    'uploads', v_uploads,
    'privateRequestText', v_payload ->> 'requestText',
    'sourceHandling', 'untrusted_evidence',
    'lexicalOccurrencePolicy', 'occurrence_only',
    'contextualPosturePolicy', 'truth_neutral'
  ) || case when v_job.request_kind <> 'chat'
    then jsonb_build_object('artifactType', v_job.request_kind) else '{}'::jsonb end;
  v_claim_envelope_sha256 := encode(
    pg_catalog.sha256(convert_to(v_claim_envelope::text, 'UTF8')), 'hex'
  );
  update cloud_private.job_leases lease set claim_envelope_sha256 = v_claim_envelope_sha256
  where lease.job_id = v_claim.job_id and lease.device_id = p_device_id
    and lease.released_at is null;
  return v_claim_envelope || jsonb_build_object(
    'claimEnvelopeSha256', v_claim_envelope_sha256,
    'lease', jsonb_build_object(
      'jobId', v_claim.job_id, 'deviceId', p_device_id,
      'attempt', v_claim.attempt_number, 'rowVersion', v_claim.row_version,
      'leasedAt', v_lease.claimed_at, 'expiresAt', v_claim.lease_expires_at,
      'heartbeatAt', v_lease.heartbeat_at
    )
  );
end
$function$;

create function cloud_private.claim_mailbox_v2(
  p_device_id uuid, p_lease_token_sha256 text, p_lease_seconds integer,
  p_contract_major integer
)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_claim jsonb;
  v_owner_commands jsonb := '[]'::jsonb;
  v_deletion_commands jsonb := '[]'::jsonb;
begin
  v_claim := cloud_private.claim_next_job_v2(
    p_device_id, p_lease_token_sha256, p_lease_seconds, p_contract_major
  );

  update cloud_private.local_control_commands command set
    state = 'pending', leased_device_id = null, leased_at = null
  where command.state = 'leased'
    and command.leased_at <= statement_timestamp() - interval '5 minutes'
    and command.expires_at > statement_timestamp();
  update cloud_private.local_control_commands command set
    state = 'expired', leased_device_id = null, leased_at = null
  where command.state in ('pending','leased')
    and command.expires_at <= statement_timestamp();
  -- Re-arm the same durable local operation after a long offline interval. The operation ID,
  -- command digest, target row version, request digest, and event sequence remain unchanged;
  -- only its delivery window is renewed while the exact target is still eligible.
  update cloud_private.local_control_commands command set
    state = 'pending', expires_at = statement_timestamp() + interval '7 days'
  from cloud_control.jobs job
  join cloud_control.members member on member.id = job.member_id
  where command.job_id = job.id and command.state = 'expired'
    and (
      (command.command_kind = 'cancel_local_job' and job.status = 'cancel_requested')
      or (command.command_kind = 'reconcile_local_job'
        and member.account_status = 'active'
        and job.status in (
          'leased','importing_local','accepted_local','running_local',
          'result_pending_delivery','cancel_requested'
        )
        and not exists (
          select 1 from cloud_control.deletion_requests deletion
          where deletion.member_id = job.member_id and deletion.completed_at is null
        ))
      or (command.command_kind = 'retry_canonical_delivery'
        and member.account_status = 'active'
        and job.status = 'result_pending_delivery'
        and not exists (
          select 1 from cloud_control.deletion_requests deletion
          where deletion.member_id = job.member_id and deletion.completed_at is null
        ))
    );
  update cloud_private.local_control_commands command set
    state = 'pending', issued_at = statement_timestamp(),
    expires_at = statement_timestamp() + interval '7 days',
    event_sequence = command.event_sequence + 1
  from cloud_control.deletion_requests deletion
  where command.deletion_request_id = deletion.id
    and command.command_kind = 'delete_local_member_data'
    and command.state = 'expired'
    and deletion.local_state in ('pending','failed_retryable');

  insert into cloud_private.local_control_commands (
    id, command_kind, member_id, deletion_request_id, command_sha256,
    event_sequence, issued_at, expires_at
  )
  select gen_random_uuid(), 'delete_local_member_data', deletion.member_id, deletion.id,
    encode(pg_catalog.sha256(convert_to(
      'agng-local-deletion-command-v1|' || deletion.id::text || '|' || deletion.member_id::text,
      'UTF8'
    )), 'hex'), deletion.row_version, statement_timestamp(),
    statement_timestamp() + interval '7 days'
  from cloud_control.deletion_requests deletion
  where deletion.local_state in ('pending','failed_retryable')
    and deletion.completed_at is null
    and not exists (
      select 1 from cloud_private.local_control_commands command
      where command.deletion_request_id = deletion.id
        and command.state in ('pending','leased','acknowledged')
    )
  order by deletion.requested_at, deletion.id
  limit 8;

  with candidates as (
    select command.id from cloud_private.local_control_commands command
    where command.command_kind in ('reconcile_local_job','retry_canonical_delivery','cancel_local_job')
      and command.state = 'pending' and command.expires_at > statement_timestamp()
    order by command.issued_at, command.id
    limit 8 for update skip locked
  ), leased as (
    update cloud_private.local_control_commands command set
      state = 'leased', leased_device_id = p_device_id, leased_at = statement_timestamp()
    from candidates where command.id = candidates.id
    returning command.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'commandVersion', 'agng-local-mailbox-command-v1',
    'commandId', leased.id, 'commandKind', leased.command_kind,
    'jobId', leased.job_id, 'commandSha256', leased.command_sha256,
    'eventSequence', leased.event_sequence, 'issuedAt', leased.issued_at,
    'expiresAt', leased.expires_at
  ) || case when leased.command_kind = 'cancel_local_job' then jsonb_build_object(
    'expectedJobRowVersion', leased.target_row_version,
    'requestSha256', leased.request_sha256
  ) else '{}'::jsonb end order by leased.issued_at, leased.id), '[]'::jsonb)
  into v_owner_commands from leased;

  with candidates as (
    select command.id from cloud_private.local_control_commands command
    where command.command_kind = 'delete_local_member_data'
      and command.state = 'pending' and command.expires_at > statement_timestamp()
    order by command.issued_at, command.id
    limit 8 for update skip locked
  ), leased as (
    update cloud_private.local_control_commands command set
      state = 'leased', leased_device_id = p_device_id, leased_at = statement_timestamp()
    from candidates where command.id = candidates.id
    returning command.*
  ), marked as (
    update cloud_control.deletion_requests deletion set local_state = 'sent'
    from leased where deletion.id = leased.deletion_request_id
      and deletion.local_state in ('pending','failed_retryable')
    returning deletion.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'commandVersion', 'agng-local-deletion-command-v1',
    'protocolVersion', '1.0.0', 'operation', 'delete_local_member_data',
    'deletionId', leased.deletion_request_id,
    'internalMemberId', leased.member_id,
    'idempotencyKey', 'local-delete-' || replace(leased.deletion_request_id::text, '-', ''),
    'eventSequence', leased.event_sequence, 'commandSha256', leased.command_sha256,
    'requestedAt', leased.issued_at, 'expiresAt', leased.expires_at
  ) order by leased.issued_at, leased.id), '[]'::jsonb)
  into v_deletion_commands from leased;

  return jsonb_build_object(
    'protocolVersion', '1.0.0', 'serverTime', statement_timestamp(),
    'claimedJob', v_claim, 'ownerCommands', v_owner_commands,
    'deletionCommands', v_deletion_commands
  );
end
$function$;

create function cloud_private.authorize_ingress_download_v2(
  p_device_id uuid, p_authorization_id uuid, p_idempotency_key text,
  p_job_id uuid, p_lease_token_sha256 text, p_expected_job_row_version bigint,
  p_upload_id uuid, p_object_id uuid, p_storage_object_key text,
  p_expected_bytes bigint, p_expected_sha256 text, p_expected_media_type text,
  p_lifetime_seconds integer
)
returns table (
  authorization_id uuid, device_id uuid, job_id uuid, upload_id uuid,
  object_id uuid, storage_object_key text, expected_bytes bigint,
  expected_sha256 text, expected_media_type text, expires_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_member_id uuid;
  v_storage_object_key text;
  v_expected_bytes bigint;
  v_expected_sha256 text;
  v_expected_media_type text;
  v_lease_expires_at timestamptz;
  v_retention_expires_at timestamptz;
  v_expires_at timestamptz;
  v_existing cloud_private.ingress_download_authorizations%rowtype;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_authorization_id is null or p_upload_id is null or p_object_id <> p_upload_id
    or char_length(p_idempotency_key) not between 16 and 200
    or p_lease_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_expected_sha256 !~ '^[0-9a-f]{64}$'
    or p_expected_bytes not between 1 and 10485760
    or char_length(p_expected_media_type) not between 1 and 100
    or p_lifetime_seconds not between 30 and 120 then
    raise exception 'invalid ingress download authorization request' using errcode = '22023';
  end if;
  select job.member_id, upload.storage_object_key, manifest.expected_bytes,
    manifest.expected_sha256, upload.declared_media_type, lease.expires_at,
    upload.retention_expires_at
  into v_member_id, v_storage_object_key, v_expected_bytes, v_expected_sha256,
    v_expected_media_type, v_lease_expires_at, v_retention_expires_at
  from cloud_control.jobs job
  join cloud_control.members member on member.id = job.member_id
  join cloud_private.job_leases lease on lease.job_id = job.id
    and lease.member_id = job.member_id
  join cloud_control.job_sources source on source.job_id = job.id
    and source.member_id = job.member_id and source.source_kind = 'member_upload'
  join cloud_control.uploads upload on upload.id = source.upload_id
    and upload.member_id = source.member_id
  join cloud_control.upload_manifests manifest on manifest.upload_id = upload.id
    and manifest.member_id = upload.member_id
  where job.id = p_job_id and job.row_version = p_expected_job_row_version
    and job.status in ('leased','importing_local','accepted_local','running_local','result_pending_delivery')
    and member.account_status = 'active'
    and lease.device_id = p_device_id and lease.lease_token_sha256 = p_lease_token_sha256
    and lease.released_at is null and lease.expires_at > statement_timestamp()
    and upload.id = p_upload_id and upload.state in ('ready','importing')
    and upload.retention_expires_at > statement_timestamp()
    and manifest.validation_state = 'valid'
  for update of job, lease, upload;
  if not found then
    raise exception 'ingress download is not authorized for this lease' using errcode = '42501';
  end if;
  if p_storage_object_key <> v_storage_object_key
    or p_expected_bytes <> v_expected_bytes
    or p_expected_sha256 <> v_expected_sha256
    or p_expected_media_type <> v_expected_media_type then
    raise exception 'ingress download metadata mismatch' using errcode = '42501';
  end if;
  select ingress_auth.* into v_existing
  from cloud_private.ingress_download_authorizations ingress_auth
  where ingress_auth.device_id = p_device_id
    and ingress_auth.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.id <> p_authorization_id or v_existing.job_id <> p_job_id
      or v_existing.upload_id <> p_upload_id
      or v_existing.lease_token_sha256 <> p_lease_token_sha256
      or v_existing.job_row_version <> p_expected_job_row_version
      or v_existing.storage_object_key <> p_storage_object_key
      or v_existing.expected_bytes <> p_expected_bytes
      or v_existing.expected_sha256 <> p_expected_sha256
      or v_existing.expected_media_type <> p_expected_media_type
      or v_existing.expires_at <= statement_timestamp() then
      raise exception 'ingress download idempotency conflict' using errcode = '23505';
    end if;
    return query select v_existing.id, v_existing.device_id, v_existing.job_id,
      v_existing.upload_id, v_existing.upload_id, v_existing.storage_object_key,
      v_existing.expected_bytes, v_existing.expected_sha256,
      v_existing.expected_media_type, v_existing.expires_at;
    return;
  end if;
  v_expires_at := least(
    statement_timestamp() + make_interval(secs => p_lifetime_seconds),
    v_lease_expires_at, v_retention_expires_at
  );
  if v_expires_at <= statement_timestamp() + interval '5 seconds' then
    raise exception 'ingress download authorization would expire immediately' using errcode = '42501';
  end if;
  insert into cloud_private.ingress_download_authorizations (
    id, device_id, job_id, member_id, upload_id, idempotency_key,
    lease_token_sha256, job_row_version, storage_object_key, expected_bytes,
    expected_sha256, expected_media_type, expires_at
  ) values (
    p_authorization_id, p_device_id, p_job_id, v_member_id, p_upload_id,
    p_idempotency_key, p_lease_token_sha256, p_expected_job_row_version,
    p_storage_object_key, p_expected_bytes, p_expected_sha256,
    p_expected_media_type, v_expires_at
  );
  insert into cloud_private.audit_events (
    member_id, device_id, actor_kind, action, resource_kind, resource_id,
    request_sha256, safe_details
  ) values (
    v_member_id, p_device_id, 'owner_device', 'ingress_download_authorized',
    'upload', p_upload_id, p_expected_sha256,
    jsonb_build_object('job_id', p_job_id, 'expected_bytes', p_expected_bytes)
  );
  return query select p_authorization_id, p_device_id, p_job_id, p_upload_id,
    p_object_id, p_storage_object_key, p_expected_bytes, p_expected_sha256,
    p_expected_media_type, v_expires_at;
end
$function$;

create function cloud_private.finalize_deletion_if_ready_v2(p_deletion_id uuid)
returns boolean language plpgsql volatile security definer set search_path = ''
as $function$
declare v_deletion cloud_control.deletion_requests%rowtype;
begin
  select * into v_deletion from cloud_control.deletion_requests
  where id = p_deletion_id for update;
  if not found then return false; end if;
  if v_deletion.cloud_state = 'complete' and v_deletion.storage_state = 'complete'
    and v_deletion.identity_state in ('not_applicable','complete')
    and v_deletion.local_state in ('not_applicable','acknowledged') then
    update cloud_control.deletion_requests set tombstone_state = 'reconciled',
      completed_at = coalesce(completed_at, statement_timestamp())
    where id = p_deletion_id;
    update cloud_private.retention_tombstones set
      reconciled_at = coalesce(reconciled_at, statement_timestamp())
    where deletion_request_id = p_deletion_id;
    update cloud_control.members set account_status = 'deleted'
    where id = v_deletion.member_id and account_status = 'deletion_pending';
    return true;
  end if;
  return false;
end
$function$;

create function cloud_private.claim_deletion_maintenance_v2(
  p_claim_token_sha256 text, p_lifetime_seconds integer
)
returns table (
  claim_id uuid, deletion_id uuid, member_id uuid, phase text,
  opaque_object_key text, immutable_identity_subject text,
  expected_row_version bigint, attempt integer, expires_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_deletion cloud_control.deletion_requests%rowtype;
  v_phase text; v_object_key text; v_mapping_id uuid; v_subject text;
  v_target_sha256 text; v_attempt integer; v_claim_id uuid := gen_random_uuid();
  v_expires_at timestamptz; v_row_version bigint;
begin
  if p_claim_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_lifetime_seconds not between 30 and 300 then
    raise exception 'invalid deletion maintenance claim' using errcode = '22023';
  end if;
  update cloud_private.deletion_maintenance_claims claim set
    state = 'expired', finalized_at = statement_timestamp(), safe_code = 'claim_expired'
  where claim.state = 'leased' and claim.expires_at <= statement_timestamp();

  select deletion.* into v_deletion
  from cloud_control.deletion_requests deletion
  join cloud_control.members member on member.id = deletion.member_id
  where deletion.completed_at is null and member.account_status = 'deletion_pending'
    and deletion.request_kind = 'account'
    and (
      deletion.cloud_state in ('pending','running','failed_retryable')
      or deletion.storage_state in ('pending','running','failed_retryable')
      or deletion.identity_state in ('pending','running','failed_retryable')
    )
  order by deletion.requested_at, deletion.id
  limit 1 for update of deletion skip locked;
  if not found then return; end if;

  -- Account initiation already performs this scrub. Repeat idempotently here so deletion rows
  -- created by an older migration cannot expose a target before their cloud PII is removed.
  perform cloud_private.scrub_member_cloud_pii_v2(v_deletion.member_id);
  update cloud_control.deletion_requests set cloud_state = 'complete',
    cloud_completed_at = coalesce(cloud_completed_at, statement_timestamp())
  where id = v_deletion.id and cloud_state <> 'complete';

  -- Identity removal has independent priority and cannot be starved by a large Storage backlog.
  select 'identity_mapping', null::text, mapping.id, mapping.netlify_subject
  into v_phase, v_object_key, v_mapping_id, v_subject
  from cloud_private.identity_mappings mapping
  where mapping.member_id = v_deletion.member_id
    and not exists (
      select 1 from cloud_private.deletion_maintenance_claims claim
      where claim.deletion_request_id = v_deletion.id and claim.phase = 'identity_mapping'
        and claim.target_sha256 = encode(pg_catalog.sha256(convert_to(
          'identity_mapping|' || mapping.id::text, 'UTF8')), 'hex')
        and claim.state = 'leased'
    )
  order by mapping.id limit 1;
  if not found then
    select 'ingress_storage', upload.storage_object_key, null::uuid, null::text
    into v_phase, v_object_key, v_mapping_id, v_subject
    from cloud_control.uploads upload
    where upload.member_id = v_deletion.member_id
      and (
        upload.state <> 'deleted'
        or (
          upload.provider_write_capability_not_after is not null
          and coalesce(upload.provider_write_barrier_deleted_at, '-infinity'::timestamptz)
            < upload.provider_write_capability_not_after + interval '5 minutes'
        )
      )
      and (
        upload.provider_write_capability_not_after is null
        or upload.provider_write_capability_not_after + interval '5 minutes'
          <= statement_timestamp()
      )
      and not exists (
        select 1 from cloud_private.deletion_maintenance_claims claim
        where claim.deletion_request_id = v_deletion.id and claim.phase = 'ingress_storage'
          and claim.target_sha256 = encode(pg_catalog.sha256(convert_to(
            'ingress_storage|' || upload.storage_object_key, 'UTF8')), 'hex')
          and claim.state = 'leased'
      )
    order by upload.created_at, upload.id limit 1;
  end if;
  if not found then
    select 'egress_storage', target.storage_object_key, null::uuid, null::text
    into v_phase, v_object_key, v_mapping_id, v_subject
    from (
      select artifact.storage_object_key, artifact.created_at as target_created_at
      from cloud_control.artifacts artifact
      where artifact.member_id = v_deletion.member_id and artifact.state <> 'deleted'
      union all
      select preparation.storage_object_key,
        preparation.prepared_at as target_created_at
      from cloud_private.egress_delivery_preparations preparation
      where preparation.member_id = v_deletion.member_id
        and preparation.state <> 'deleted'
        and preparation.write_not_after + interval '5 minutes'
          <= statement_timestamp()
      union all
      select export.storage_object_key, export.prepared_at as target_created_at
      from cloud_private.owner_export_preparations export
      where export.member_id = v_deletion.member_id
        and export.state <> 'deleted'
        and export.write_not_after + interval '5 minutes' <= statement_timestamp()
    ) target
    where true
      and not exists (
        select 1 from cloud_private.egress_delivery_preparations barrier
        where barrier.member_id = v_deletion.member_id
          and barrier.storage_object_key = target.storage_object_key
          and barrier.write_not_after + interval '5 minutes' > statement_timestamp()
      )
      and not exists (
        select 1 from cloud_private.owner_export_preparations barrier
        where barrier.member_id = v_deletion.member_id
          and barrier.storage_object_key = target.storage_object_key
          and barrier.write_not_after + interval '5 minutes' > statement_timestamp()
      )
      and not exists (
        select 1 from cloud_private.deletion_maintenance_claims claim
        where claim.deletion_request_id = v_deletion.id and claim.phase = 'egress_storage'
          and claim.target_sha256 = encode(pg_catalog.sha256(convert_to(
            'egress_storage|' || target.storage_object_key, 'UTF8')), 'hex')
          and claim.state = 'leased'
      )
    group by target.storage_object_key
    order by min(target.target_created_at), target.storage_object_key limit 1;
  end if;
  if not found then
    if not exists (select 1 from cloud_control.uploads upload
      where upload.member_id = v_deletion.member_id and (
        upload.state <> 'deleted'
        or (upload.provider_write_capability_not_after is not null and (
          upload.provider_write_barrier_deleted_at is null
          or upload.provider_write_barrier_deleted_at
            < upload.provider_write_capability_not_after + interval '5 minutes'
        ))
      ))
      and not exists (select 1 from cloud_control.artifacts artifact
        where artifact.member_id = v_deletion.member_id and artifact.state <> 'deleted')
      and not exists (select 1 from cloud_private.egress_delivery_preparations preparation
        where preparation.member_id = v_deletion.member_id
          and (preparation.state <> 'deleted'
            or preparation.deleted_at is null
            or preparation.deleted_at < preparation.write_not_after + interval '5 minutes'))
      and not exists (select 1 from cloud_private.owner_export_preparations export
        where export.member_id = v_deletion.member_id
          and (export.state <> 'deleted'
            or export.deleted_at is null
            or export.deleted_at < export.write_not_after + interval '5 minutes')) then
      update cloud_control.deletion_requests set storage_state = 'complete'
      where id = v_deletion.id and storage_state <> 'complete';
    end if;
    if not exists (select 1 from cloud_private.identity_mappings mapping
      where mapping.member_id = v_deletion.member_id) then
      update cloud_control.deletion_requests set identity_state = 'complete'
      where id = v_deletion.id and identity_state <> 'not_applicable'
        and identity_state <> 'complete';
    end if;
    perform cloud_private.finalize_deletion_if_ready_v2(v_deletion.id);
    return;
  end if;
  v_target_sha256 := encode(pg_catalog.sha256(convert_to(
    v_phase || '|' || coalesce(v_object_key, v_mapping_id::text), 'UTF8')), 'hex');
  select coalesce(max(claim.attempt), 0) + 1 into v_attempt
  from cloud_private.deletion_maintenance_claims claim
  where claim.deletion_request_id = v_deletion.id and claim.phase = v_phase
    and claim.target_sha256 = v_target_sha256;
  if v_attempt > 10 then
    raise exception 'deletion maintenance retry limit reached' using errcode = '54000';
  end if;
  v_expires_at := statement_timestamp() + make_interval(secs => p_lifetime_seconds);
  update cloud_control.deletion_requests set
    storage_state = case when v_phase in ('ingress_storage','egress_storage') then 'running' else storage_state end,
    identity_state = case when v_phase = 'identity_mapping' then 'running' else identity_state end
  where id = v_deletion.id returning row_version into v_row_version;
  insert into cloud_private.deletion_maintenance_claims (
    id, deletion_request_id, member_id, phase, object_key, identity_mapping_id,
    target_sha256, claim_token_sha256, expected_deletion_row_version,
    attempt, expires_at
  ) values (
    v_claim_id, v_deletion.id, v_deletion.member_id, v_phase, v_object_key,
    v_mapping_id, v_target_sha256, p_claim_token_sha256, v_row_version,
    v_attempt, v_expires_at
  );
  if v_phase = 'egress_storage' then
    update cloud_private.egress_delivery_preparations preparation
    set state = 'deleting'
    where preparation.member_id = v_deletion.member_id
      and preparation.storage_object_key = v_object_key
      and preparation.state in ('pending_write','finalized');
    update cloud_private.owner_export_preparations export set
      state = 'deleting', document_json = null,
      safe_failure_code = coalesce(export.safe_failure_code, 'member_deletion_active')
    where export.member_id = v_deletion.member_id
      and export.storage_object_key = v_object_key
      and export.state <> 'deleted';
  end if;
  return query select v_claim_id, v_deletion.id, v_deletion.member_id, v_phase,
    v_object_key, v_subject, v_row_version, v_attempt, v_expires_at;
end
$function$;

create function cloud_private.acknowledge_deletion_maintenance_v2(
  p_claim_id uuid, p_claim_token_sha256 text, p_outcome text, p_safe_code text
)
returns table (
  claim_id uuid, deletion_id uuid, phase text, outcome text, safe_code text,
  row_version bigint, completed_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_claim cloud_private.deletion_maintenance_claims%rowtype;
  v_deletion cloud_control.deletion_requests%rowtype;
begin
  if p_claim_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_outcome not in ('applied','already_absent')
    or p_safe_code !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'invalid deletion maintenance acknowledgement' using errcode = '22023';
  end if;
  select * into v_claim from cloud_private.deletion_maintenance_claims
  where id = p_claim_id for update;
  if not found or v_claim.claim_token_sha256 <> p_claim_token_sha256 then
    raise exception 'deletion maintenance claim mismatch' using errcode = '42501';
  end if;
  if v_claim.state = 'complete' then
    if v_claim.outcome <> p_outcome or v_claim.safe_code <> p_safe_code then
      raise exception 'deletion acknowledgement idempotency conflict' using errcode = '23505';
    end if;
    select * into strict v_deletion from cloud_control.deletion_requests
      where id = v_claim.deletion_request_id;
    return query select v_claim.id, v_claim.deletion_request_id, v_claim.phase,
      'idempotent'::text, v_claim.safe_code, v_deletion.row_version, v_deletion.completed_at;
    return;
  end if;
  if v_claim.state <> 'leased' or v_claim.expires_at <= statement_timestamp() then
    raise exception 'deletion maintenance claim is stale' using errcode = '42501';
  end if;
  if v_claim.phase = 'ingress_storage' then
    perform 1 from cloud_control.uploads upload
    where upload.member_id = v_claim.member_id
      and upload.storage_object_key = v_claim.object_key
      and (
        upload.provider_write_capability_not_after is null
        or upload.provider_write_capability_not_after + interval '5 minutes'
          <= statement_timestamp()
      )
    for update;
    if not found then
      raise exception 'ingress provider write barrier has not elapsed'
        using errcode = '42501';
    end if;
    update cloud_control.uploads set state = 'deleted', original_display_name = 'deleted-upload',
      detected_media_type = null, actual_bytes = null, sha256 = null,
      imported_at = null, deleted_at = coalesce(deleted_at, statement_timestamp()),
      provider_write_barrier_deleted_at = case
        when provider_write_capability_not_after is null
          then provider_write_barrier_deleted_at
        else statement_timestamp()
      end
    where member_id = v_claim.member_id and storage_object_key = v_claim.object_key;
  elsif v_claim.phase = 'egress_storage' then
    update cloud_control.artifacts set state = 'deleted', provenance_summary = '{}'::jsonb,
      deleted_at = coalesce(deleted_at, statement_timestamp())
    where member_id = v_claim.member_id and storage_object_key = v_claim.object_key
      and state <> 'deleted';
    update cloud_private.egress_delivery_preparations preparation set
      state = 'deleted', deleted_at = coalesce(preparation.deleted_at, statement_timestamp())
    where preparation.member_id = v_claim.member_id
      and preparation.storage_object_key = v_claim.object_key
      and preparation.state <> 'deleted';
    update cloud_private.owner_export_preparations export set
      state = 'deleted', document_json = null,
      deleted_at = coalesce(export.deleted_at, statement_timestamp())
    where export.member_id = v_claim.member_id
      and export.storage_object_key = v_claim.object_key
      and export.state <> 'deleted';
  else
    delete from cloud_private.identity_mappings mapping
    where mapping.id = v_claim.identity_mapping_id and mapping.member_id = v_claim.member_id;
  end if;
  update cloud_private.deletion_maintenance_claims set state = 'complete',
    outcome = p_outcome, safe_code = p_safe_code, finalized_at = statement_timestamp()
  where id = p_claim_id;
  select * into strict v_deletion from cloud_control.deletion_requests
  where id = v_claim.deletion_request_id for update;
  if v_claim.phase in ('ingress_storage','egress_storage')
    and not exists (select 1 from cloud_control.uploads upload
      where upload.member_id = v_claim.member_id and (
        upload.state <> 'deleted'
        or (upload.provider_write_capability_not_after is not null and (
          upload.provider_write_barrier_deleted_at is null
          or upload.provider_write_barrier_deleted_at
            < upload.provider_write_capability_not_after + interval '5 minutes'
        ))
    ))
    and not exists (select 1 from cloud_control.artifacts artifact
      where artifact.member_id = v_claim.member_id and artifact.state <> 'deleted')
    and not exists (select 1 from cloud_private.egress_delivery_preparations preparation
      where preparation.member_id = v_claim.member_id
        and preparation.state <> 'deleted')
    and not exists (select 1 from cloud_private.owner_export_preparations export
      where export.member_id = v_claim.member_id
        and export.state <> 'deleted') then
    update cloud_control.deletion_requests set storage_state = 'complete'
    where id = v_claim.deletion_request_id;
  elsif v_claim.phase = 'identity_mapping'
    and not exists (select 1 from cloud_private.identity_mappings mapping
      where mapping.member_id = v_claim.member_id) then
    update cloud_control.deletion_requests set identity_state = 'complete'
    where id = v_claim.deletion_request_id;
  end if;
  perform cloud_private.finalize_deletion_if_ready_v2(v_claim.deletion_request_id);
  select * into strict v_deletion from cloud_control.deletion_requests
  where id = v_claim.deletion_request_id;
  return query select v_claim.id, v_claim.deletion_request_id, v_claim.phase,
    p_outcome, p_safe_code, v_deletion.row_version, v_deletion.completed_at;
end
$function$;

create function cloud_private.fail_deletion_maintenance_v2(
  p_claim_id uuid, p_claim_token_sha256 text, p_safe_code text
)
returns table (
  claim_id uuid, deletion_id uuid, phase text, outcome text, safe_code text,
  row_version bigint, completed_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_claim cloud_private.deletion_maintenance_claims%rowtype;
  v_row_version bigint;
begin
  if p_claim_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_safe_code !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'invalid deletion maintenance failure' using errcode = '22023';
  end if;
  select * into v_claim from cloud_private.deletion_maintenance_claims
  where id = p_claim_id for update;
  if not found or v_claim.claim_token_sha256 <> p_claim_token_sha256 then
    raise exception 'deletion maintenance claim mismatch' using errcode = '42501';
  end if;
  if v_claim.state = 'retry_scheduled' then
    if v_claim.safe_code <> p_safe_code then
      raise exception 'deletion failure idempotency conflict' using errcode = '23505';
    end if;
    select deletion.row_version into strict v_row_version
    from cloud_control.deletion_requests deletion where deletion.id = v_claim.deletion_request_id;
    return query select v_claim.id, v_claim.deletion_request_id, v_claim.phase,
      'idempotent'::text, v_claim.safe_code, v_row_version, null::timestamptz;
    return;
  end if;
  if v_claim.state <> 'leased' then
    raise exception 'deletion maintenance claim cannot retry' using errcode = '42501';
  end if;
  update cloud_private.deletion_maintenance_claims set state = 'retry_scheduled',
    safe_code = p_safe_code, finalized_at = statement_timestamp() where id = p_claim_id;
  update cloud_control.deletion_requests set
    storage_state = case when v_claim.phase in ('ingress_storage','egress_storage')
      then 'failed_retryable' else storage_state end,
    identity_state = case when v_claim.phase = 'identity_mapping'
      then 'failed_retryable' else identity_state end,
    safe_failure_code = p_safe_code
  where id = v_claim.deletion_request_id returning row_version into v_row_version;
  return query select v_claim.id, v_claim.deletion_request_id, v_claim.phase,
    'retry_scheduled'::text, p_safe_code, v_row_version, null::timestamptz;
end
$function$;

create function cloud_private.fetch_control_snapshot_v2(
  p_device_id uuid, p_cursor bigint, p_limit integer
)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  v_generated_at timestamptz := statement_timestamp();
  v_next_cursor bigint;
  v_members jsonb; v_uploads jsonb; v_jobs jsonb; v_devices jsonb;
  v_profiles jsonb; v_releases jsonb; v_deletions jsonb; v_outbox jsonb;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_limit not between 1 and 50 or p_cursor < 0 then
    raise exception 'invalid control snapshot cursor' using errcode = '22023';
  end if;
  select coalesce(max(page.sequence), p_cursor) into v_next_cursor
  from (
    select change.sequence from cloud_private.control_change_log change
    where change.sequence > p_cursor order by change.sequence limit p_limit
  ) page;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_members from (
    select member.id, member.updated_at,
      jsonb_strip_nulls(jsonb_build_object(
        'id', member.id, 'rowVersion', member.row_version,
        'updatedAt', member.updated_at, 'status', member.account_status,
        'quotaProfileId', member.quota_profile_id
      )) payload
    from cloud_control.members member
    where exists (select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'member' and change.resource_id = member.id)
    order by member.updated_at, member.id
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_uploads from (
    select upload.id, upload.updated_at,
      jsonb_build_object('id', upload.id, 'rowVersion', upload.row_version,
        'updatedAt', upload.updated_at, 'memberId', upload.member_id,
        'state', upload.state) payload
    from cloud_control.uploads upload
    where exists (select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'upload' and change.resource_id = upload.id)
    order by upload.updated_at, upload.id
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_jobs from (
    select job.id, job.updated_at,
      jsonb_build_object('id', job.id, 'rowVersion', job.row_version,
        'updatedAt', job.updated_at, 'memberId', job.member_id,
        'state', job.status, 'providerBearing', job.provider_bearing) payload
    from cloud_control.jobs job
    where exists (select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'job' and change.resource_id = job.id)
    order by job.updated_at, job.id
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_devices from (
    select device.id, coalesce(device.revoked_at, device.paired_at, device.created_at) updated_at,
      jsonb_build_object('id', device.id, 'rowVersion', device.row_version,
        'updatedAt', coalesce(device.revoked_at, device.paired_at, device.created_at),
        'status', case device.status when 'pending' then 'enrollment_pending'
          when 'rotating' then 'rotation_pending' else device.status end,
        'keyVersion', device.current_key_version) payload
    from cloud_private.bridge_devices device
    where exists (select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'device' and change.resource_id = device.id)
    order by updated_at, device.id
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_profiles from (
    select profile.id, coalesce(profile.revoked_at, profile.effective_at, profile.created_at) updated_at,
      jsonb_build_object('id', profile.id, 'rowVersion', profile.row_version,
        'updatedAt', coalesce(profile.revoked_at, profile.effective_at, profile.created_at),
        'version', profile.version, 'state', profile.state, 'checksum', profile.checksum) payload
    from cloud_control.public_processing_profiles profile
    where exists (select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'processing_profile' and change.resource_id = profile.id)
    order by updated_at, profile.id
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_releases from (
    select release.id, coalesce(release.revoked_at, release.effective_at, release.created_at) updated_at,
      jsonb_build_object('id', release.id, 'rowVersion', release.row_version,
        'updatedAt', coalesce(release.revoked_at, release.effective_at, release.created_at),
        'processingProfileId', release.processing_profile_id, 'version', release.version,
        'state', release.state, 'checksum', release.checksum) payload
    from cloud_control.published_source_releases release
    where exists (select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'source_release' and change.resource_id = release.id)
    order by updated_at, release.id
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_deletions from (
    select deletion.id, coalesce(deletion.completed_at, deletion.requested_at) updated_at,
      jsonb_build_object('id', deletion.id, 'rowVersion', deletion.row_version,
        'updatedAt', coalesce(deletion.completed_at, deletion.requested_at),
        'memberId', deletion.member_id, 'cloudState', deletion.cloud_state,
        'storageState', deletion.storage_state, 'identityState', deletion.identity_state,
        'localState', deletion.local_state) payload
    from cloud_control.deletion_requests deletion
    where exists (select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'deletion' and change.resource_id = deletion.id)
    order by updated_at, deletion.id
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_outbox from (
    select command.id, coalesce(command.acknowledged_at, command.leased_at, command.issued_at) updated_at,
      jsonb_build_object('id', command.id, 'rowVersion', command.row_version,
        'updatedAt', coalesce(command.acknowledged_at, command.leased_at, command.issued_at),
        'commandKind', command.command_kind, 'state', command.state,
        'targetId', coalesce(command.job_id, command.deletion_request_id)) payload
    from cloud_private.local_control_commands command
    where exists (select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'outbox' and change.resource_id = command.id)
    order by updated_at, command.id
  ) row;
  return jsonb_build_object(
    'snapshotVersion', 'agng-control-snapshot-v1', 'generatedAt', v_generated_at,
    'nextCursor', v_next_cursor::text, 'members', v_members, 'uploads', v_uploads,
    'jobs', v_jobs, 'devices', v_devices, 'processingProfiles', v_profiles,
    'sourceReleases', v_releases, 'deletions', v_deletions, 'outbox', v_outbox
  );
end
$function$;

create function cloud_private.read_owner_member_export_document_v2(
  p_device_id uuid, p_command_id uuid, p_idempotency_key text, p_command_sha256 text
)
returns table (
  command_id uuid, export_id uuid, member_id uuid, document_text text,
  document_sha256 text, document_bytes bigint, record_count integer,
  row_version bigint, finalized_at timestamptz, retention_expires_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_request cloud_private.owner_action_requests_v2%rowtype;
  v_export cloud_private.owner_export_preparations%rowtype;
  v_document_text text;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_command_id is null or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid owner export document selector' using errcode = '22023';
  end if;
  select request.* into v_request from cloud_private.owner_action_requests_v2 request
  where request.id = p_command_id and request.device_id = p_device_id
    and request.idempotency_key = p_idempotency_key
    and request.command_sha256 = p_command_sha256
    and request.action_kind = 'export_member_data' and request.state = 'applied'
  for share;
  if not found then
    raise exception 'finalized owner export document is unavailable' using errcode = '42501';
  end if;
  select export.* into v_export
  from cloud_private.owner_export_preparations export
  join cloud_control.members member on member.id = export.member_id
  where export.command_id = v_request.id
    and export.state = 'finalized' and export.document_json is not null
    and export.retention_expires_at > statement_timestamp()
    and member.account_status = 'active'
    and not exists (select 1 from cloud_control.deletion_requests deletion
      where deletion.member_id = member.id and deletion.completed_at is null)
  for share of export, member;
  if not found then
    raise exception 'finalized owner export document is unavailable' using errcode = '42501';
  end if;
  if v_request.result_json is null or v_request.result_sha256 is null
    or v_request.result_json ->> 'resultSha256' <> v_request.result_sha256
    or encode(pg_catalog.sha256(convert_to(cloud_private.canonical_json_text_v2(
      v_request.result_json - 'resultSha256'),'UTF8')),'hex') <> v_request.result_sha256
    or v_request.result_json ->> 'state' <> 'finalized'
    or (v_request.result_json ->> 'commandId')::uuid <> v_export.command_id
    or (v_request.result_json ->> 'exportId')::uuid <> v_export.export_id
    or (v_request.result_json ->> 'memberId')::uuid <> v_export.member_id
    or v_request.result_json ->> 'documentSha256' <> v_export.document_sha256
    or (v_request.result_json ->> 'documentBytes')::bigint <> v_export.document_bytes
    or (v_request.result_json ->> 'recordCount')::integer <> v_export.record_count then
    raise exception 'owner export document receipt binding mismatch' using errcode = '55000';
  end if;
  v_document_text := cloud_private.canonical_json_text_v2(v_export.document_json);
  if octet_length(convert_to(v_document_text,'UTF8')) <> v_export.document_bytes
    or encode(pg_catalog.sha256(convert_to(v_document_text,'UTF8')),'hex')
      <> v_export.document_sha256 then
    raise exception 'owner export document checksum mismatch' using errcode = '55000';
  end if;
  return query select v_export.command_id,v_export.export_id,v_export.member_id,
    v_document_text,v_export.document_sha256,v_export.document_bytes,v_export.record_count,
    v_export.row_version,v_export.finalized_at,v_export.retention_expires_at;
end
$function$;

create function cloud_private.acknowledge_local_control_command_v2(
  p_device_id uuid, p_command_id uuid, p_command_sha256 text,
  p_outcome text, p_safe_reason_code text
)
returns boolean language plpgsql volatile security definer set search_path = ''
as $function$
declare v_command cloud_private.local_control_commands%rowtype;
  v_job cloud_control.jobs%rowtype;
  v_authorization_id uuid;
  v_transitioned boolean := false;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_command_sha256 !~ '^[0-9a-f]{64}$'
    or p_outcome not in ('applied','idempotent','rejected')
    or p_safe_reason_code !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'invalid local control acknowledgement' using errcode = '22023';
  end if;
  select command.* into v_command from cloud_private.local_control_commands command
  where command.id = p_command_id for update;
  if not found or v_command.command_sha256 <> p_command_sha256 then
    raise exception 'local control command mismatch' using errcode = '42501';
  end if;
  if v_command.state = 'acknowledged' then return false; end if;
  if v_command.state <> 'leased' or v_command.leased_device_id <> p_device_id then
    raise exception 'local control command is not leased to this device' using errcode = '42501';
  end if;
  if v_command.command_kind = 'cancel_local_job'
    and p_outcome in ('applied','idempotent') then
    select job.* into v_job from cloud_control.jobs job
    where job.id = v_command.job_id for update;
    if not found then
      raise exception 'local cancellation target is missing' using errcode = 'P0002';
    end if;
    if v_job.status = 'cancel_requested' then
      -- A provider call that crossed the start boundary must settle before cancellation can
      -- release the lease/quota. Failing this transaction leaves the exact command leased so
      -- the same acknowledgement can be retried after settlement.
      if exists (
        select 1 from cloud_private.provider_execution_authorizations provider_auth
        where provider_auth.job_id = v_job.id and provider_auth.state = 'authorized'
          and provider_auth.provider_started_at is not null
      ) then
        raise exception 'started provider execution must settle before cancellation'
          using errcode = '42501';
      end if;
      for v_authorization_id in
        select provider_auth.id
        from cloud_private.provider_execution_authorizations provider_auth
        where provider_auth.job_id = v_job.id and provider_auth.state = 'authorized'
          and provider_auth.provider_started_at is null
        order by provider_auth.id for update
      loop
        if not cloud_private.release_provider_execution_authorization_v2(
          v_authorization_id, false
        ) then
          raise exception 'unused provider authorization release raced cancellation'
            using errcode = '40001';
        end if;
      end loop;
      update cloud_control.jobs job set status = 'cancelled'
      where job.id = v_job.id and job.status = 'cancel_requested';
      if not found then
        raise exception 'local cancellation target raced another mutation'
          using errcode = '40001';
      end if;
      v_transitioned := true;
      insert into cloud_control.job_events (
        job_id, member_id, sequence, event_type, safe_stage
      ) values (
        v_job.id, v_job.member_id, cloud_private.next_job_event_sequence(v_job.id),
        'local_cancellation_acknowledged', 'cancelled'
      );
    elsif v_job.status <> 'cancelled' then
      raise exception 'local cancellation target is no longer cancellable'
        using errcode = '42501';
    end if;
    update cloud_private.job_leases lease set
      released_at = coalesce(lease.released_at, statement_timestamp()),
      release_reason = coalesce(lease.release_reason, 'cancelled')
    where lease.job_id = v_job.id and lease.released_at is null;
    update cloud_private.job_attempts attempt set
      state = 'cancelled', finished_at = coalesce(attempt.finished_at, statement_timestamp())
    where attempt.job_id = v_job.id and attempt.state in ('claimed','accepted_local');
    update cloud_private.quota_reservations reservation set
      state = 'released', finalized_at = coalesce(reservation.finalized_at, statement_timestamp())
    where reservation.job_id = v_job.id and reservation.state = 'reserved';
  end if;
  update cloud_private.local_control_commands command set
    state = 'acknowledged', acknowledged_at = statement_timestamp(),
    leased_device_id = null, leased_at = null
  where command.id = p_command_id;
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, resource_id, reason_code,
    request_sha256, safe_details
  ) values (
    p_device_id, 'owner_device', 'local_control_command_acknowledged',
    'local_control_command', p_command_id, p_safe_reason_code, p_command_sha256,
    jsonb_build_object('outcome', p_outcome, 'job_transitioned', v_transitioned)
  );
  return true;
end
$function$;

create function cloud_private.acknowledge_local_deletion_v2(
  p_device_id uuid, p_deletion_request_id uuid, p_evidence_sha256 text
)
returns table (deletion_request_id uuid, local_state text, completed boolean)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_result record;
begin
  select * into strict v_result from cloud_private.acknowledge_local_deletion(
    p_device_id, p_deletion_request_id, p_evidence_sha256
  );
  update cloud_private.local_control_commands command set
    state = 'acknowledged', acknowledged_at = statement_timestamp(),
    leased_device_id = null, leased_at = null
  where command.deletion_request_id = p_deletion_request_id
    and command.command_kind = 'delete_local_member_data'
    and command.state = 'leased' and command.leased_device_id = p_device_id;
  return query select v_result.deletion_request_id::uuid,
    v_result.local_state::text, v_result.completed::boolean;
end
$function$;

create function cloud_private.list_member_job_projections(p_limit integer default 50)
returns table (job_id uuid, state text, event_sequence bigint, safe_status_code text,
  retryable boolean, expires_at timestamptz, updated_at timestamptz, row_version bigint)
language plpgsql stable security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
begin
  if v_member_id is null or p_limit not between 1 and 100 then raise exception 'invalid member projection request' using errcode = '42501'; end if;
  return query select job.id, job.status,
    coalesce((select max(event.sequence) from cloud_control.job_events event where event.job_id = job.id), 0),
    coalesce(job.safe_error_code, job.status), job.status = 'failed_retryable', job.expires_at,
    job.updated_at, job.row_version
  from cloud_control.jobs job where job.member_id = v_member_id
  order by job.updated_at desc limit p_limit;
end
$function$;

create function cloud_private.get_member_job_projection(p_job_id uuid)
returns table (job_id uuid, state text, event_sequence bigint, safe_status_code text,
  retryable boolean, expires_at timestamptz, updated_at timestamptz, row_version bigint)
language plpgsql stable security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
begin
  if v_member_id is null then raise exception 'member context missing' using errcode = '42501'; end if;
  return query select job.id, job.status,
    coalesce((select max(event.sequence) from cloud_control.job_events event where event.job_id = job.id), 0),
    coalesce(job.safe_error_code, job.status), job.status = 'failed_retryable', job.expires_at,
    job.updated_at, job.row_version
  from cloud_control.jobs job where job.id = p_job_id and job.member_id = v_member_id;
end
$function$;

create function cloud_private.list_member_memory_projections(p_limit integer default 50)
returns table (memory_id uuid, artifact_id uuid, display_name text, state text,
  saved_at timestamptz, forgotten_at timestamptz, row_version bigint)
language plpgsql stable security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
begin
  if v_member_id is null or p_limit not between 1 and 100 then raise exception 'invalid member projection request' using errcode = '42501'; end if;
  return query select memory.id, memory.artifact_id, memory.label, memory.state,
    memory.saved_at, memory.forgotten_at, memory.row_version
  from cloud_control.memory_index memory where memory.member_id = v_member_id
  order by memory.saved_at desc limit p_limit;
end
$function$;

create function cloud_private.list_member_upload_projections(p_limit integer default 50)
returns table (
  upload_id uuid, display_name text, declared_media_type text,
  detected_media_type text, declared_bytes bigint, actual_bytes bigint,
  expected_sha256 text, actual_sha256 text, state text, expires_at timestamptz,
  row_version bigint, created_at timestamptz, updated_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
begin
  if v_member_id is null or p_limit not between 1 and 100 then
    raise exception 'invalid member upload projection request' using errcode = '42501';
  end if;
  return query
  select upload.id, upload.original_display_name, upload.declared_media_type,
    upload.detected_media_type, upload.declared_bytes, upload.actual_bytes,
    manifest.expected_sha256, manifest.actual_sha256, upload.state,
    upload.retention_expires_at, upload.row_version, upload.created_at, upload.updated_at
  from cloud_control.uploads upload
  join cloud_control.upload_manifests manifest
    on manifest.upload_id = upload.id and manifest.member_id = upload.member_id
  where upload.member_id = v_member_id and upload.state <> 'deleted'
  order by upload.created_at desc limit p_limit;
end
$function$;

create function cloud_private.get_member_artifact_projection(p_artifact_id uuid)
returns table (artifact_id uuid, job_id uuid, artifact_type text, sha256 text,
  byte_count bigint, state text, pinned boolean, retained_until timestamptz,
  row_version bigint, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
begin
  if v_member_id is null then raise exception 'member context missing' using errcode = '42501'; end if;
  return query select artifact.id, artifact.job_id, artifact.artifact_type, artifact.sha256,
    artifact.byte_count, artifact.state, artifact.pinned_at is not null,
    artifact.retention_expires_at, artifact.row_version, artifact.created_at
  from cloud_control.artifacts artifact where artifact.id = p_artifact_id
    and artifact.member_id = v_member_id;
end
$function$;

create function cloud_private.get_member_artifact_detail_v2(p_artifact_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_artifact cloud_control.artifacts%rowtype;
begin
  if v_member_id is null then
    raise exception 'member context missing' using errcode = '42501';
  end if;
  select artifact.* into v_artifact from cloud_control.artifacts artifact
  where artifact.id = p_artifact_id and artifact.member_id = v_member_id
    and artifact.state <> 'deleted';
  if not found then return null; end if;
  if (v_artifact.provenance_summary ->> 'detailVersion')
      is distinct from 'agng-member-artifact-detail-v1'
    or jsonb_typeof(v_artifact.provenance_summary -> 'displayName')
      is distinct from 'string'
    or char_length(trim(v_artifact.provenance_summary ->> 'displayName'))
      not between 1 and 240
    or jsonb_typeof(v_artifact.provenance_summary -> 'citations')
      is distinct from 'array'
    or jsonb_array_length(v_artifact.provenance_summary -> 'citations') > 64
    or jsonb_typeof(v_artifact.provenance_summary -> 'provenance')
      is distinct from 'object' then
    raise exception 'member-safe artifact detail is unavailable' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'projectionVersion','agng-member-artifact-detail-v1',
    'artifactId',v_artifact.id,
    'jobId',v_artifact.job_id,
    'type',v_artifact.artifact_type,
    'displayName',v_artifact.provenance_summary ->> 'displayName',
    'sha256',v_artifact.sha256,
    'bytes',v_artifact.byte_count,
    'cloudProjectionState',case when v_artifact.state in ('deleting','quarantined')
      then 'pending_deletion' else 'available' end,
    'pinned',v_artifact.pinned_at is not null,
    'retainedUntil',v_artifact.retention_expires_at,
    'rowVersion',v_artifact.row_version,
    'createdAt',v_artifact.created_at,
    'citations',v_artifact.provenance_summary -> 'citations',
    'provenance',v_artifact.provenance_summary -> 'provenance'
  );
end
$function$;

create function cloud_private.authorize_member_artifact_download(p_artifact_id uuid)
returns table (artifact_id uuid, storage_object_key text, artifact_type text,
  byte_count bigint, sha256 text)
language plpgsql stable security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
begin
  if v_member_id is null then raise exception 'member context missing' using errcode = '42501'; end if;
  return query select artifact.id, artifact.storage_object_key, artifact.artifact_type,
    artifact.byte_count, artifact.sha256 from cloud_control.artifacts artifact
  where artifact.id = p_artifact_id and artifact.member_id = v_member_id
    and artifact.state = 'available';
  if not found then raise exception 'artifact unavailable' using errcode = '42501'; end if;
end
$function$;

create function cloud_private.authorize_member_upload_validation(p_upload_id uuid)
returns table (upload_id uuid, storage_object_key text, expected_bytes bigint,
  expected_sha256 text, declared_media_type text, row_version bigint, retention_expires_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
begin
  if v_member_id is null then raise exception 'member context missing' using errcode = '42501'; end if;
  return query select upload.id, upload.storage_object_key, manifest.expected_bytes,
    manifest.expected_sha256, upload.declared_media_type, upload.row_version,
    upload.retention_expires_at
  from cloud_control.uploads upload join cloud_control.upload_manifests manifest
    on manifest.upload_id = upload.id and manifest.member_id = upload.member_id
  where upload.id = p_upload_id and upload.member_id = v_member_id
    and upload.state in ('reserved','uploaded','validating')
    and upload.retention_expires_at > statement_timestamp();
  if not found then raise exception 'upload validation unavailable' using errcode = '42501'; end if;
end
$function$;

create function cloud_private.update_member_profile_v2(
  p_display_name text, p_locale text, p_timezone text,
  p_expected_row_version bigint, p_request_sha256 text
)
returns table (display_name text, locale text, timezone text, row_version bigint, updated_at timestamptz)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
begin
  if v_member_id is null or p_request_sha256 !~ '^[0-9a-f]{64}$'
    or char_length(p_display_name) > 120 or char_length(p_locale) not between 2 and 35
    or char_length(p_timezone) not between 1 and 64 then
    raise exception 'invalid profile update' using errcode = '22023';
  end if;
  return query update cloud_control.member_profiles profile set
    display_name = p_display_name, locale = p_locale, timezone = p_timezone
  where profile.member_id = v_member_id and profile.row_version = p_expected_row_version
  returning profile.display_name, profile.locale, profile.timezone, profile.row_version,
    profile.updated_at;
  if not found then raise exception 'profile version conflict' using errcode = '40001'; end if;
  insert into cloud_private.audit_events (member_id, actor_kind, action, resource_kind, resource_id, request_sha256)
  values (v_member_id, 'member', 'member_profile_updated', 'member', v_member_id,
    p_request_sha256);
end
$function$;

create function cloud_private.cleanup_member_retention_v2(p_limit integer default 50)
returns integer language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_count integer := 0;
  v_upload cloud_control.uploads%rowtype;
  v_artifact cloud_control.artifacts%rowtype;
begin
  if v_member_id is null or p_limit not between 1 and 200 then
    raise exception 'invalid retention cleanup request' using errcode = '42501';
  end if;
  for v_upload in select upload.* from cloud_control.uploads upload
    where upload.member_id = v_member_id and upload.retention_expires_at <= statement_timestamp()
      and upload.state not in ('expired','deleting','deleted')
      and not exists (
        select 1 from cloud_control.job_sources source
        join cloud_control.jobs job on job.id = source.job_id and job.member_id = source.member_id
        where source.upload_id = upload.id and source.member_id = upload.member_id
          and job.status in ('queued_cloud','leased','importing_local')
      )
    order by upload.retention_expires_at
    limit p_limit for update skip locked
  loop
    update cloud_control.uploads upload set state = 'expired'
    where upload.id = v_upload.id returning upload.* into v_upload;
    perform cloud_private.enqueue_ordinary_storage_cleanup_v2(
      'ingress', 'member_upload', v_upload.id, v_upload.member_id,
      v_upload.storage_object_key, 'retention_expired', statement_timestamp()
    );
    v_count := v_count + 1;
  end loop;
  for v_artifact in select artifact.* from cloud_control.artifacts artifact
    where artifact.member_id = v_member_id and artifact.pinned_at is null
      and artifact.retention_expires_at <= statement_timestamp()
      and artifact.state = 'available' order by artifact.retention_expires_at
    limit greatest(p_limit - v_count, 0) for update skip locked
  loop
    update cloud_control.artifacts artifact set state = 'deleting'
    where artifact.id = v_artifact.id returning artifact.* into v_artifact;
    perform cloud_private.enqueue_ordinary_storage_cleanup_v2(
      'egress', 'result_artifact', v_artifact.id, v_artifact.member_id,
      v_artifact.storage_object_key, 'retention_expired', statement_timestamp()
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$function$;

create function cloud_private.reserve_upload_v2(
  p_upload_id uuid, p_idempotency_key text, p_request_sha256 text,
  p_storage_object_key text, p_original_display_name text,
  p_declared_media_type text, p_declared_bytes bigint, p_expected_sha256 text,
  p_provider_capability_lifetime_seconds integer
)
returns table (
  upload_id uuid, created boolean, retention_expires_at timestamptz, row_version bigint,
  storage_object_key text, declared_media_type text, declared_bytes bigint,
  expected_sha256 text, provider_capability_maximum_bytes bigint,
  provider_write_capability_not_after timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_reserved record;
  v_member_id uuid := cloud_private.current_member_id();
  v_member cloud_control.members%rowtype;
begin
  if p_provider_capability_lifetime_seconds not between 60 and 7200 then
    raise exception 'invalid provider upload capability lifetime' using errcode = '22023';
  end if;
  select member.* into v_member from cloud_control.members member
  where member.id = v_member_id for update;
  if not found or v_member.account_status <> 'active'
    or exists (
      select 1 from cloud_control.deletion_requests deletion
      where deletion.member_id = v_member_id and deletion.completed_at is null
    ) then
    raise exception 'provider upload capability is disabled' using errcode = '42501';
  end if;
  select * into strict v_reserved from cloud_private.reserve_upload(
    p_upload_id, p_idempotency_key, p_request_sha256, p_storage_object_key,
    p_original_display_name, p_declared_media_type, p_declared_bytes, p_expected_sha256
  );
  update cloud_control.uploads upload set
    provider_write_capability_not_after = greatest(
      coalesce(upload.provider_write_capability_not_after, '-infinity'::timestamptz),
      statement_timestamp() + make_interval(secs => p_provider_capability_lifetime_seconds)
    ),
    provider_write_barrier_deleted_at = null
  where upload.id = v_reserved.upload_id and upload.member_id = v_member_id
    and upload.state = 'reserved';
  if not found then
    raise exception 'upload cannot receive another provider write capability'
      using errcode = '42501';
  end if;
  return query
  select upload.id, v_reserved.created, upload.retention_expires_at, upload.row_version,
    upload.storage_object_key, upload.declared_media_type, upload.declared_bytes,
    manifest.expected_sha256, ledger.reserved_amount,
    upload.provider_write_capability_not_after
  from cloud_control.uploads upload
  join cloud_control.upload_manifests manifest
    on manifest.upload_id = upload.id and manifest.member_id = upload.member_id
  join cloud_private.quota_ledger ledger
    on ledger.member_id = upload.member_id and ledger.resource_id = upload.id
      and ledger.resource_kind = 'upload' and ledger.dimension = 'pending_ingress_bytes'
  where upload.id = v_reserved.upload_id and upload.member_id = v_member_id;
  if not found then
    raise exception 'authoritative upload reservation is unavailable' using errcode = '42501';
  end if;
end
$function$;

-- Upload capability issuance is bound to an exact, durable rights affirmation. The canonical
-- member request digest is the evidence digest, so replaying the same key with another body is
-- rejected by the underlying idempotency record and no unaffirmed row can receive a bearer.
create function cloud_private.reserve_upload_v3(
  p_upload_id uuid, p_idempotency_key text, p_request_sha256 text,
  p_storage_object_key text, p_original_display_name text,
  p_declared_media_type text, p_declared_bytes bigint, p_expected_sha256 text,
  p_upload_rights_affirmation text, p_provider_capability_lifetime_seconds integer
)
returns table (
  upload_id uuid, created boolean, retention_expires_at timestamptz, row_version bigint,
  storage_object_key text, declared_media_type text, declared_bytes bigint,
  expected_sha256 text, provider_capability_maximum_bytes bigint,
  provider_write_capability_not_after timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_reserved record;
  v_member_id uuid := cloud_private.current_member_id();
begin
  if p_upload_rights_affirmation <> 'I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT'
    or p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'explicit upload rights affirmation is required' using errcode = '42501';
  end if;

  select * into strict v_reserved from cloud_private.reserve_upload_v2(
    p_upload_id, p_idempotency_key, p_request_sha256, p_storage_object_key,
    p_original_display_name, p_declared_media_type, p_declared_bytes,
    p_expected_sha256, p_provider_capability_lifetime_seconds
  );

  update cloud_control.uploads upload set
    upload_rights_affirmation = p_upload_rights_affirmation,
    upload_rights_evidence_sha256 = p_request_sha256,
    upload_rights_affirmed_at = coalesce(upload.upload_rights_affirmed_at, statement_timestamp())
  where upload.id = v_reserved.upload_id and upload.member_id = v_member_id
    and upload.state = 'reserved'
    and (upload.upload_rights_affirmation is null or (
      upload.upload_rights_affirmation = p_upload_rights_affirmation
      and upload.upload_rights_evidence_sha256 = p_request_sha256
    ));
  if not found then
    raise exception 'upload rights evidence conflict' using errcode = '23505';
  end if;

  return query select
    v_reserved.upload_id, v_reserved.created, v_reserved.retention_expires_at,
    upload.row_version, upload.storage_object_key, upload.declared_media_type,
    upload.declared_bytes, manifest.expected_sha256,
    v_reserved.provider_capability_maximum_bytes,
    upload.provider_write_capability_not_after
  from cloud_control.uploads upload
  join cloud_control.upload_manifests manifest
    on manifest.upload_id = upload.id and manifest.member_id = upload.member_id
  where upload.id = v_reserved.upload_id and upload.member_id = v_member_id
    and upload.upload_rights_affirmation = p_upload_rights_affirmation
    and upload.upload_rights_evidence_sha256 = p_request_sha256;
end
$function$;

-- Member mutation receipts preserve the exact terminal response after the provider object has
-- been inspected. A lost HTTP response can never force a second terminal state transition.
create table cloud_private.member_operation_receipts (
  member_id uuid not null references cloud_control.members(id) on delete cascade,
  operation text not null check (operation in (
    'complete_upload','update_profile','accept_policies','forget_memory','cancel_job',
    'pin_artifact','unpin_artifact','request_artifact_deletion'
  )),
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  resource_id uuid not null,
  prior_row_version bigint not null check (prior_row_version > 0),
  canonical_response jsonb check (
    canonical_response is null or (
      jsonb_typeof(canonical_response) = 'object'
      and octet_length(canonical_response::text) <= 4096
    )
  ),
  created_at timestamptz not null default statement_timestamp(),
  completed_at timestamptz,
  primary key (member_id, operation, idempotency_key),
  check ((canonical_response is null) = (completed_at is null))
);

create function cloud_private.complete_upload_validation_v2(
  p_upload_id uuid, p_idempotency_key text, p_request_sha256 text,
  p_expected_row_version bigint, p_actual_bytes bigint, p_actual_sha256 text,
  p_detected_media_type text, p_safe_validation_code text
)
returns table (upload_id uuid, state text, row_version bigint)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_member cloud_control.members%rowtype;
  v_receipt cloud_private.member_operation_receipts%rowtype;
  v_inserted integer;
  v_result record;
  v_response jsonb;
begin
  if v_member_id is null or p_upload_id is null
    or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 !~ '^[0-9a-f]{64}$'
    or p_expected_row_version < 1 then
    raise exception 'invalid upload completion receipt' using errcode = '22023';
  end if;
  select member.* into v_member from cloud_control.members member
  where member.id = v_member_id for update;
  if not found or v_member.account_status <> 'active'
    or exists (
      select 1 from cloud_control.deletion_requests deletion
      where deletion.member_id = v_member_id and deletion.completed_at is null
    ) then
    raise exception 'upload completion is disabled' using errcode = '42501';
  end if;
  insert into cloud_private.member_operation_receipts (
    member_id, operation, idempotency_key, request_sha256,
    resource_id, prior_row_version
  ) values (
    v_member_id, 'complete_upload', p_idempotency_key, p_request_sha256,
    p_upload_id, p_expected_row_version
  ) on conflict (member_id, operation, idempotency_key) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    select receipt.* into strict v_receipt
    from cloud_private.member_operation_receipts receipt
    where receipt.member_id = v_member_id and receipt.operation = 'complete_upload'
      and receipt.idempotency_key = p_idempotency_key
    for update;
    if v_receipt.request_sha256 <> p_request_sha256
      or v_receipt.resource_id <> p_upload_id
      or v_receipt.prior_row_version <> p_expected_row_version then
      raise exception 'upload completion idempotency conflict' using errcode = '23505';
    end if;
    if v_receipt.canonical_response is null then
      raise exception 'upload completion receipt is incomplete' using errcode = '40001';
    end if;
    return query select
      (v_receipt.canonical_response ->> 'uploadId')::uuid,
      v_receipt.canonical_response ->> 'state',
      (v_receipt.canonical_response ->> 'rowVersion')::bigint;
    return;
  end if;
  perform 1 from cloud_control.uploads upload
  where upload.id = p_upload_id and upload.member_id = v_member_id
    and upload.row_version = p_expected_row_version
    and upload.state in ('reserved','uploaded','validating')
  for update;
  if not found then
    raise exception 'upload completion version conflict' using errcode = '40001';
  end if;
  select * into strict v_result from cloud_private.finalize_upload_validation(
    p_upload_id, p_actual_bytes, p_actual_sha256,
    p_detected_media_type, p_safe_validation_code
  );
  if v_result.state = 'quarantined' then
    perform cloud_private.enqueue_ordinary_storage_cleanup_v2(
      'ingress', 'member_upload', p_upload_id, v_member_id,
      (select upload.storage_object_key from cloud_control.uploads upload
        where upload.id = p_upload_id and upload.member_id = v_member_id),
      'quarantined', statement_timestamp()
    );
  end if;
  v_response := jsonb_build_object(
    'uploadId', v_result.upload_id,
    'state', v_result.state,
    'rowVersion', v_result.row_version
  );
  update cloud_private.member_operation_receipts receipt set
    canonical_response = v_response, completed_at = statement_timestamp()
  where receipt.member_id = v_member_id and receipt.operation = 'complete_upload'
    and receipt.idempotency_key = p_idempotency_key
    and receipt.canonical_response is null;
  if not found then
    raise exception 'upload completion receipt raced another mutation' using errcode = '40001';
  end if;
  return query select v_result.upload_id::uuid, v_result.state::text,
    v_result.row_version::bigint;
end
$function$;

-- Submission remains backward-compatible with the v1 routine while making source retention and
-- job expiry one bounded, absolute contract. A never-imported upload is retained for at most
-- 72 hours from its own creation, and never for less than the exact job that references it.
create function cloud_private.submit_job_v2(
  p_idempotency_key text, p_request_sha256 text, p_request_kind text,
  p_processing_profile_id uuid, p_processing_profile_version integer,
  p_source_release_id uuid, p_source_release_version integer,
  p_provider_bearing boolean, p_upload_ids uuid[], p_source_alias_ids uuid[],
  p_payload jsonb
)
returns table (job_id uuid, created boolean, status text)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_result record;
  v_job cloud_control.jobs%rowtype;
  v_job_expires_at timestamptz;
  v_earliest_upload_absolute_expiry timestamptz;
begin
  select * into strict v_result from cloud_private.submit_job(
    p_idempotency_key, p_request_sha256, p_request_kind,
    p_processing_profile_id, p_processing_profile_version,
    p_source_release_id, p_source_release_version, p_provider_bearing,
    p_upload_ids, p_source_alias_ids, p_payload
  );
  select job.* into strict v_job from cloud_control.jobs job
  where job.id = v_result.job_id for update;
  select min(upload.created_at + interval '72 hours')
  into v_earliest_upload_absolute_expiry
  from cloud_control.uploads upload
  where upload.member_id = v_job.member_id
    and upload.id = any(coalesce(p_upload_ids, array[]::uuid[]));
  v_job_expires_at := least(
    v_job.created_at + interval '72 hours',
    coalesce(v_earliest_upload_absolute_expiry, v_job.created_at + interval '72 hours')
  );
  if v_job_expires_at <= statement_timestamp() then
    raise exception 'selected upload has exceeded its absolute processing window'
      using errcode = '42501';
  end if;
  update cloud_control.jobs job set expires_at = v_job_expires_at
  where job.id = v_job.id and job.expires_at is distinct from v_job_expires_at;
  update cloud_private.job_payloads payload set purge_after = v_job_expires_at
  where payload.job_id = v_job.id and payload.member_id = v_job.member_id
    and payload.purge_after is distinct from v_job_expires_at;
  update cloud_private.quota_reservations reservation set expires_at = v_job_expires_at
  where reservation.job_id = v_job.id and reservation.member_id = v_job.member_id
    and reservation.state = 'reserved';
  update cloud_private.quota_ledger ledger set expires_at = v_job_expires_at
  where ledger.resource_kind = 'job' and ledger.resource_id = v_job.id
    and ledger.state = 'reserved';
  update cloud_control.uploads upload set
    retention_expires_at = least(
      greatest(upload.retention_expires_at, v_job_expires_at),
      upload.created_at + interval '72 hours'
    )
  where upload.member_id = v_job.member_id
    and upload.id = any(coalesce(p_upload_ids, array[]::uuid[]))
    and upload.retention_expires_at is distinct from least(
      greatest(upload.retention_expires_at, v_job_expires_at),
      upload.created_at + interval '72 hours'
    );
  update cloud_private.quota_ledger ledger set expires_at = upload.retention_expires_at
  from cloud_control.uploads upload
  where ledger.resource_kind in ('upload','storage_object')
    and ledger.resource_id = upload.id and ledger.state = 'reserved'
    and upload.member_id = v_job.member_id
    and upload.id = any(coalesce(p_upload_ids, array[]::uuid[]));
  return query select v_job.id, v_result.created::boolean, v_result.status::text;
end
$function$;

create function cloud_private.reconcile_expired_jobs_v2(p_limit integer default 100)
returns integer language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_job cloud_control.jobs%rowtype;
  v_row_version bigint;
  v_command_sha256 text;
  v_count integer := 0;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid expired job reconciliation limit' using errcode = '22023';
  end if;
  for v_job in select job.* from cloud_control.jobs job
    where job.expires_at <= statement_timestamp()
      -- A prepared result is a durable canonical outbox. It remains re-armable regardless of
      -- age and must never be turned into a write-not-after orphan. Local-active jobs require a
      -- signed cancellation handshake; only work that has not crossed the local acceptance
      -- boundary may be terminalized synchronously.
      and job.status not in (
        'completed','cancelled','failed_terminal','expired','result_pending_delivery',
        'deleting','deleted'
      )
    order by job.expires_at, job.id
    limit p_limit for update skip locked
  loop
    if v_job.status in (
      'leased','importing_local','accepted_local','running_local','cancel_requested'
    ) then
      if v_job.status <> 'cancel_requested' then
        update cloud_control.jobs job set
          status = 'cancel_requested', safe_error_code = 'job_expired_cancellation_required'
        where job.id = v_job.id and job.row_version = v_job.row_version
        returning job.row_version into v_row_version;
        if not found then continue; end if;
        insert into cloud_control.job_events (
          job_id, member_id, sequence, event_type, safe_stage
        ) values (
          v_job.id, v_job.member_id, cloud_private.next_job_event_sequence(v_job.id),
          'job_expired_cancellation_requested', 'cancel_requested'
        );
      else
        v_row_version := v_job.row_version;
      end if;
      update cloud_private.provider_execution_authorizations provider_auth
      set settlement_only = true
      where provider_auth.job_id = v_job.id and provider_auth.state = 'authorized';
      v_command_sha256 := encode(pg_catalog.sha256(convert_to(
        'agng-job-expiry-cancel-v1|' || v_job.id::text || '|' ||
        v_job.member_id::text || '|' || v_row_version::text, 'UTF8')), 'hex');
      insert into cloud_private.local_control_commands (
        command_kind, member_id, job_id, command_sha256, target_row_version,
        request_sha256, event_sequence, expires_at
      ) values (
        'cancel_local_job', v_job.member_id, v_job.id, v_command_sha256,
        v_row_version, v_command_sha256, v_row_version,
        statement_timestamp() + interval '7 days'
      ) on conflict (command_sha256) do nothing;
    else
      update cloud_control.jobs job set
        status = 'expired', safe_error_code = 'job_expired'
      where job.id = v_job.id and job.row_version = v_job.row_version
      returning job.row_version into v_row_version;
      if not found then continue; end if;
      update cloud_private.quota_reservations reservation set
        state = 'expired', finalized_at = coalesce(reservation.finalized_at, statement_timestamp())
      where reservation.job_id = v_job.id and reservation.state = 'reserved';
      insert into cloud_control.job_events (
        job_id, member_id, sequence, event_type, safe_stage
      ) values (
        v_job.id, v_job.member_id, cloud_private.next_job_event_sequence(v_job.id),
        'job_expired', 'expired'
      );
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$function$;

create function cloud_private.update_member_profile_v3(
  p_display_name text, p_locale text, p_timezone text,
  p_expected_row_version bigint, p_idempotency_key text, p_request_sha256 text
)
returns table (
  display_name text, locale text, timezone text, row_version bigint, updated_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
  v_receipt cloud_private.member_operation_receipts%rowtype; v_inserted integer;
  v_result record; v_response jsonb;
begin
  if v_member_id is null or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 !~ '^[0-9a-f]{64}$' or p_expected_row_version < 1 then
    raise exception 'invalid profile mutation receipt' using errcode = '22023';
  end if;
  insert into cloud_private.member_operation_receipts (
    member_id, operation, idempotency_key, request_sha256, resource_id, prior_row_version
  ) values (
    v_member_id, 'update_profile', p_idempotency_key, p_request_sha256,
    v_member_id, p_expected_row_version
  ) on conflict do nothing;
  get diagnostics v_inserted = row_count;
  select receipt.* into strict v_receipt from cloud_private.member_operation_receipts receipt
  where receipt.member_id = v_member_id and receipt.operation = 'update_profile'
    and receipt.idempotency_key = p_idempotency_key for update;
  if v_receipt.request_sha256 <> p_request_sha256
    or v_receipt.resource_id <> v_member_id
    or v_receipt.prior_row_version <> p_expected_row_version then
    raise exception 'profile mutation idempotency conflict' using errcode = '23505';
  end if;
  if v_inserted = 0 then
    if v_receipt.canonical_response is null then raise exception 'profile mutation receipt incomplete' using errcode = '40001'; end if;
    return query select v_receipt.canonical_response ->> 'displayName',
      v_receipt.canonical_response ->> 'locale', v_receipt.canonical_response ->> 'timezone',
      (v_receipt.canonical_response ->> 'rowVersion')::bigint,
      (v_receipt.canonical_response ->> 'updatedAt')::timestamptz;
    return;
  end if;
  select * into strict v_result from cloud_private.update_member_profile_v2(
    p_display_name, p_locale, p_timezone, p_expected_row_version, p_request_sha256
  );
  v_response := jsonb_build_object(
    'displayName',v_result.display_name,'locale',v_result.locale,
    'timezone',v_result.timezone,'rowVersion',v_result.row_version,
    'updatedAt',v_result.updated_at
  );
  update cloud_private.member_operation_receipts receipt set canonical_response = v_response,
    completed_at = statement_timestamp()
  where receipt.member_id = v_member_id and receipt.operation = 'update_profile'
    and receipt.idempotency_key = p_idempotency_key and receipt.canonical_response is null;
  return query select v_result.display_name::text, v_result.locale::text,
    v_result.timezone::text, v_result.row_version::bigint, v_result.updated_at::timestamptz;
end
$function$;

create function cloud_private.accept_member_policies_v2(
  p_privacy_version text, p_terms_version text,
  p_idempotency_key text, p_request_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
  v_member cloud_control.members%rowtype; v_receipt cloud_private.member_operation_receipts%rowtype;
  v_inserted integer; v_row_version bigint; v_response jsonb;
begin
  if v_member_id is null or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid policy acceptance receipt' using errcode = '22023';
  end if;
  select member.* into strict v_member from cloud_control.members member
  where member.id = v_member_id for update;
  insert into cloud_private.member_operation_receipts (
    member_id, operation, idempotency_key, request_sha256, resource_id, prior_row_version
  ) values (
    v_member_id, 'accept_policies', p_idempotency_key, p_request_sha256,
    v_member_id, v_member.row_version
  ) on conflict do nothing;
  get diagnostics v_inserted = row_count;
  select receipt.* into strict v_receipt from cloud_private.member_operation_receipts receipt
  where receipt.member_id = v_member_id and receipt.operation = 'accept_policies'
    and receipt.idempotency_key = p_idempotency_key for update;
  if v_receipt.request_sha256 <> p_request_sha256 or v_receipt.resource_id <> v_member_id then
    raise exception 'policy acceptance idempotency conflict' using errcode = '23505';
  end if;
  if v_inserted = 0 then
    if v_receipt.canonical_response is null then raise exception 'policy acceptance receipt incomplete' using errcode = '40001'; end if;
    return (v_receipt.canonical_response ->> 'rowVersion')::bigint;
  end if;
  v_row_version := cloud_private.accept_member_policies(
    p_privacy_version, p_terms_version, p_request_sha256
  );
  v_response := jsonb_build_object('rowVersion',v_row_version);
  update cloud_private.member_operation_receipts receipt set canonical_response = v_response,
    completed_at = statement_timestamp()
  where receipt.member_id = v_member_id and receipt.operation = 'accept_policies'
    and receipt.idempotency_key = p_idempotency_key and receipt.canonical_response is null;
  return v_row_version;
end
$function$;

create function cloud_private.forget_named_memory_v2(
  p_memory_id uuid, p_expected_row_version bigint,
  p_idempotency_key text, p_request_sha256 text
)
returns table (memory_id uuid, state text, row_version bigint)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
  v_receipt cloud_private.member_operation_receipts%rowtype; v_inserted integer;
  v_result record; v_response jsonb;
begin
  if v_member_id is null or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 !~ '^[0-9a-f]{64}$' or p_expected_row_version < 1 then
    raise exception 'invalid memory forget receipt' using errcode = '22023';
  end if;
  insert into cloud_private.member_operation_receipts (
    member_id, operation, idempotency_key, request_sha256, resource_id, prior_row_version
  ) values (
    v_member_id, 'forget_memory', p_idempotency_key, p_request_sha256,
    p_memory_id, p_expected_row_version
  ) on conflict do nothing;
  get diagnostics v_inserted = row_count;
  select receipt.* into strict v_receipt from cloud_private.member_operation_receipts receipt
  where receipt.member_id = v_member_id and receipt.operation = 'forget_memory'
    and receipt.idempotency_key = p_idempotency_key for update;
  if v_receipt.request_sha256 <> p_request_sha256 or v_receipt.resource_id <> p_memory_id
    or v_receipt.prior_row_version <> p_expected_row_version then
    raise exception 'memory forget idempotency conflict' using errcode = '23505';
  end if;
  if v_inserted = 0 then
    if v_receipt.canonical_response is null then raise exception 'memory forget receipt incomplete' using errcode = '40001'; end if;
    return query select (v_receipt.canonical_response ->> 'memoryId')::uuid,
      v_receipt.canonical_response ->> 'state',
      (v_receipt.canonical_response ->> 'rowVersion')::bigint;
    return;
  end if;
  select * into strict v_result from cloud_private.forget_named_memory(
    p_memory_id, p_expected_row_version, p_request_sha256
  );
  v_response := jsonb_build_object('memoryId',v_result.memory_id,
    'state',v_result.state,'rowVersion',v_result.row_version);
  update cloud_private.member_operation_receipts receipt set canonical_response = v_response,
    completed_at = statement_timestamp()
  where receipt.member_id = v_member_id and receipt.operation = 'forget_memory'
    and receipt.idempotency_key = p_idempotency_key and receipt.canonical_response is null;
  return query select v_result.memory_id::uuid, v_result.state::text,
    v_result.row_version::bigint;
end
$function$;

create function cloud_private.request_job_cancellation_v2(
  p_job_id uuid, p_expected_row_version bigint,
  p_idempotency_key text, p_request_sha256 text
)
returns table (job_id uuid, status text, row_version bigint)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
  v_receipt cloud_private.member_operation_receipts%rowtype; v_inserted integer;
  v_result record; v_response jsonb; v_command_sha256 text;
begin
  if v_member_id is null or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 !~ '^[0-9a-f]{64}$' or p_expected_row_version < 1 then
    raise exception 'invalid cancellation receipt' using errcode = '22023';
  end if;
  insert into cloud_private.member_operation_receipts (
    member_id, operation, idempotency_key, request_sha256, resource_id, prior_row_version
  ) values (
    v_member_id, 'cancel_job', p_idempotency_key, p_request_sha256,
    p_job_id, p_expected_row_version
  ) on conflict do nothing;
  get diagnostics v_inserted = row_count;
  select receipt.* into strict v_receipt from cloud_private.member_operation_receipts receipt
  where receipt.member_id = v_member_id and receipt.operation = 'cancel_job'
    and receipt.idempotency_key = p_idempotency_key for update;
  if v_receipt.request_sha256 <> p_request_sha256 or v_receipt.resource_id <> p_job_id
    or v_receipt.prior_row_version <> p_expected_row_version then
    raise exception 'cancellation idempotency conflict' using errcode = '23505';
  end if;
  if v_inserted = 0 then
    if v_receipt.canonical_response is null then raise exception 'cancellation receipt incomplete' using errcode = '40001'; end if;
    return query select (v_receipt.canonical_response ->> 'jobId')::uuid,
      v_receipt.canonical_response ->> 'status',
      (v_receipt.canonical_response ->> 'rowVersion')::bigint;
    return;
  end if;
  select * into strict v_result from cloud_private.request_job_cancellation(
    p_job_id, p_expected_row_version, p_request_sha256
  );
  if v_result.status = 'cancel_requested' then
    update cloud_private.provider_execution_authorizations provider_auth
    set settlement_only = true
    where provider_auth.job_id = p_job_id and provider_auth.state = 'authorized';
    v_command_sha256 := encode(pg_catalog.sha256(convert_to(
      'agng-member-job-cancel-v1|' || p_job_id::text || '|' ||
      v_member_id::text || '|' || v_result.row_version::text || '|' ||
      p_request_sha256, 'UTF8')), 'hex');
    insert into cloud_private.local_control_commands (
      command_kind, member_id, job_id, command_sha256, target_row_version,
      request_sha256, event_sequence, expires_at
    ) values (
      'cancel_local_job', v_member_id, p_job_id, v_command_sha256,
      v_result.row_version, p_request_sha256, v_result.row_version,
      statement_timestamp() + interval '7 days'
    ) on conflict (command_sha256) do nothing;
  end if;
  v_response := jsonb_build_object('jobId',v_result.job_id,
    'status',v_result.status,'rowVersion',v_result.row_version);
  update cloud_private.member_operation_receipts receipt set canonical_response = v_response,
    completed_at = statement_timestamp()
  where receipt.member_id = v_member_id and receipt.operation = 'cancel_job'
    and receipt.idempotency_key = p_idempotency_key and receipt.canonical_response is null;
  return query select v_result.job_id::uuid, v_result.status::text,
    v_result.row_version::bigint;
end
$function$;

create function cloud_private.set_member_artifact_pin_v2(
  p_artifact_id uuid, p_expected_row_version bigint, p_pinned boolean,
  p_idempotency_key text, p_request_sha256 text
)
returns table (artifact_id uuid, pinned boolean, state text, row_version bigint)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_operation text := case when p_pinned then 'pin_artifact' else 'unpin_artifact' end;
  v_receipt cloud_private.member_operation_receipts%rowtype;
  v_inserted integer; v_artifact cloud_control.artifacts%rowtype; v_response jsonb;
  v_retention_days integer;
begin
  if v_member_id is null or p_artifact_id is null or p_expected_row_version < 1
    or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid artifact pin mutation' using errcode = '22023';
  end if;
  insert into cloud_private.member_operation_receipts (
    member_id, operation, idempotency_key, request_sha256, resource_id, prior_row_version
  ) values (
    v_member_id, v_operation, p_idempotency_key, p_request_sha256,
    p_artifact_id, p_expected_row_version
  ) on conflict do nothing;
  get diagnostics v_inserted = row_count;
  select receipt.* into strict v_receipt from cloud_private.member_operation_receipts receipt
  where receipt.member_id = v_member_id and receipt.operation = v_operation
    and receipt.idempotency_key = p_idempotency_key for update;
  if v_receipt.request_sha256 <> p_request_sha256
    or v_receipt.resource_id <> p_artifact_id
    or v_receipt.prior_row_version <> p_expected_row_version then
    raise exception 'artifact pin idempotency conflict' using errcode = '23505';
  end if;
  if v_inserted = 0 then
    if v_receipt.canonical_response is null then
      raise exception 'artifact pin receipt incomplete' using errcode = '40001';
    end if;
    return query select (v_receipt.canonical_response ->> 'artifactId')::uuid,
      (v_receipt.canonical_response ->> 'pinned')::boolean,
      v_receipt.canonical_response ->> 'state',
      (v_receipt.canonical_response ->> 'rowVersion')::bigint;
    return;
  end if;
  select settings.default_retention_days into strict v_retention_days
  from cloud_control.member_settings settings where settings.member_id = v_member_id;
  update cloud_control.artifacts artifact set
    pinned_at = case when p_pinned then statement_timestamp() else null end,
    retention_expires_at = case
      when p_pinned then artifact.retention_expires_at
      else statement_timestamp() + make_interval(days => v_retention_days)
    end
  where artifact.id = p_artifact_id and artifact.member_id = v_member_id
    and artifact.row_version = p_expected_row_version and artifact.state = 'available'
    and (artifact.pinned_at is not null) is distinct from p_pinned
  returning artifact.* into v_artifact;
  if not found then
    raise exception 'artifact pin target unavailable or stale' using errcode = '40001';
  end if;
  v_response := jsonb_build_object('artifactId',v_artifact.id,'pinned',p_pinned,
    'state',v_artifact.state,'rowVersion',v_artifact.row_version);
  update cloud_private.member_operation_receipts receipt set
    canonical_response = v_response, completed_at = statement_timestamp()
  where receipt.member_id = v_member_id and receipt.operation = v_operation
    and receipt.idempotency_key = p_idempotency_key and receipt.canonical_response is null;
  return query select v_artifact.id, p_pinned, v_artifact.state, v_artifact.row_version;
end
$function$;

create function cloud_private.request_member_artifact_deletion_v2(
  p_artifact_id uuid, p_expected_row_version bigint,
  p_idempotency_key text, p_request_sha256 text
)
returns table (artifact_id uuid, state text, row_version bigint)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_receipt cloud_private.member_operation_receipts%rowtype;
  v_inserted integer; v_artifact cloud_control.artifacts%rowtype; v_response jsonb;
begin
  if v_member_id is null or p_artifact_id is null or p_expected_row_version < 1
    or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid artifact deletion request' using errcode = '22023';
  end if;
  insert into cloud_private.member_operation_receipts (
    member_id, operation, idempotency_key, request_sha256, resource_id, prior_row_version
  ) values (
    v_member_id, 'request_artifact_deletion', p_idempotency_key, p_request_sha256,
    p_artifact_id, p_expected_row_version
  ) on conflict do nothing;
  get diagnostics v_inserted = row_count;
  select receipt.* into strict v_receipt from cloud_private.member_operation_receipts receipt
  where receipt.member_id = v_member_id and receipt.operation = 'request_artifact_deletion'
    and receipt.idempotency_key = p_idempotency_key for update;
  if v_receipt.request_sha256 <> p_request_sha256
    or v_receipt.resource_id <> p_artifact_id
    or v_receipt.prior_row_version <> p_expected_row_version then
    raise exception 'artifact deletion idempotency conflict' using errcode = '23505';
  end if;
  if v_inserted = 0 then
    if v_receipt.canonical_response is null then
      raise exception 'artifact deletion receipt incomplete' using errcode = '40001';
    end if;
    return query select (v_receipt.canonical_response ->> 'artifactId')::uuid,
      v_receipt.canonical_response ->> 'state',
      (v_receipt.canonical_response ->> 'rowVersion')::bigint;
    return;
  end if;
  update cloud_control.artifacts artifact set state = 'deleting', pinned_at = null
  where artifact.id = p_artifact_id and artifact.member_id = v_member_id
    and artifact.row_version = p_expected_row_version
    and artifact.state in ('available','quarantined')
  returning artifact.* into v_artifact;
  if not found then
    raise exception 'artifact deletion target unavailable or stale' using errcode = '40001';
  end if;
  perform cloud_private.enqueue_ordinary_storage_cleanup_v2(
    'egress','result_artifact',v_artifact.id,v_member_id,v_artifact.storage_object_key,
    'owner_requested',statement_timestamp()
  );
  v_response := jsonb_build_object('artifactId',v_artifact.id,
    'state',v_artifact.state,'rowVersion',v_artifact.row_version);
  update cloud_private.member_operation_receipts receipt set
    canonical_response = v_response, completed_at = statement_timestamp()
  where receipt.member_id = v_member_id and receipt.operation = 'request_artifact_deletion'
    and receipt.idempotency_key = p_idempotency_key and receipt.canonical_response is null;
  return query select v_artifact.id, v_artifact.state, v_artifact.row_version;
end
$function$;

create function cloud_private.cleanup_global_retention_v2(p_limit integer default 100)
returns integer language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_count integer := 0;
  v_upload cloud_control.uploads%rowtype;
  v_artifact cloud_control.artifacts%rowtype;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid global retention cleanup limit' using errcode = '22023';
  end if;
  for v_upload in select upload.* from cloud_control.uploads upload
    where upload.retention_expires_at <= statement_timestamp()
      and upload.state not in ('expired','deleting','deleted')
      and not exists (
        select 1 from cloud_control.job_sources source
        join cloud_control.jobs job on job.id = source.job_id and job.member_id = source.member_id
        where source.upload_id = upload.id and source.member_id = upload.member_id
          and job.status in ('queued_cloud','leased','importing_local')
      )
    order by upload.retention_expires_at, upload.id
    limit p_limit for update skip locked
  loop
    update cloud_control.uploads upload set state = 'expired'
    where upload.id = v_upload.id returning upload.* into v_upload;
    perform cloud_private.enqueue_ordinary_storage_cleanup_v2(
      'ingress', 'member_upload', v_upload.id, v_upload.member_id,
      v_upload.storage_object_key, 'retention_expired', statement_timestamp()
    );
    v_count := v_count + 1;
  end loop;
  for v_artifact in select artifact.* from cloud_control.artifacts artifact
    where artifact.pinned_at is null
      and artifact.retention_expires_at <= statement_timestamp()
      and artifact.state = 'available'
    order by artifact.retention_expires_at, artifact.id
    limit greatest(p_limit - v_count, 0) for update skip locked
  loop
    update cloud_control.artifacts artifact set state = 'deleting'
    where artifact.id = v_artifact.id returning artifact.* into v_artifact;
    perform cloud_private.enqueue_ordinary_storage_cleanup_v2(
      'egress', 'result_artifact', v_artifact.id, v_artifact.member_id,
      v_artifact.storage_object_key, 'retention_expired', statement_timestamp()
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$function$;

create function cloud_private.admin_set_global_intake_v2(
  p_device_id uuid, p_expected_row_version bigint, p_intake_state text,
  p_reason_code text, p_idempotency_key text, p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare v_row_version bigint; v_receipt cloud_private.owner_command_evidence_v2%rowtype;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_intake_state not in ('active','paused','maintenance','read_only')
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid global intake command' using errcode = '22023';
  end if;
  select receipt.* into v_receipt from cloud_private.owner_command_evidence_v2 receipt
  where receipt.device_id = p_device_id and receipt.idempotency_key = p_idempotency_key;
  if found then
    if v_receipt.command_sha256 <> p_command_sha256 then
      raise exception 'owner command idempotency conflict' using errcode = '23505';
    end if;
    select controls.row_version into strict v_row_version
    from cloud_control.global_controls controls where controls.singleton;
    return v_row_version;
  end if;
  update cloud_control.global_controls controls set intake_state = p_intake_state
  where controls.singleton and controls.row_version = p_expected_row_version
  returning controls.row_version into v_row_version;
  if not found then raise exception 'global controls version conflict' using errcode = '40001'; end if;
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, reason_code, request_sha256,
    safe_details
  ) values (
    p_device_id, 'owner_device', 'global_intake_changed', 'global_controls',
    p_reason_code, p_command_sha256, jsonb_build_object('intake_state', p_intake_state)
  );
  return v_row_version;
end
$function$;

create function cloud_private.admin_set_provider_spend_v2(
  p_device_id uuid, p_expected_row_version bigint, p_paused boolean,
  p_reason_code text, p_idempotency_key text, p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare v_row_version bigint; v_receipt cloud_private.owner_command_evidence_v2%rowtype;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid provider-spend command' using errcode = '22023';
  end if;
  select receipt.* into v_receipt from cloud_private.owner_command_evidence_v2 receipt
  where receipt.device_id = p_device_id and receipt.idempotency_key = p_idempotency_key;
  if found then
    if v_receipt.command_sha256 <> p_command_sha256 then
      raise exception 'owner command idempotency conflict' using errcode = '23505';
    end if;
    select controls.row_version into strict v_row_version
    from cloud_control.global_controls controls where controls.singleton;
    return v_row_version;
  end if;
  if not p_paused and exists (
    select 1 from cloud_private.provider_execution_authorizations provider_auth
    where provider_auth.state = 'uncertain'
  ) then
    raise exception 'provider uncertainty must be reconciled before spend resumes'
      using errcode = '55000';
  end if;
  update cloud_control.global_controls controls set provider_spend_paused = p_paused
  where controls.singleton and controls.row_version = p_expected_row_version
  returning controls.row_version into v_row_version;
  if not found then raise exception 'global controls version conflict' using errcode = '40001'; end if;
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, reason_code, request_sha256,
    safe_details
  ) values (
    p_device_id, 'owner_device', 'provider_spend_control_changed', 'global_controls',
    p_reason_code, p_command_sha256, jsonb_build_object('paused', p_paused)
  );
  return v_row_version;
end
$function$;

create function cloud_private.admin_resolve_provider_uncertainty_v2(
  p_device_id uuid, p_command_id uuid, p_authorization_id uuid, p_job_id uuid,
  p_expected_job_row_version bigint, p_resolution_basis text,
  p_input_tokens bigint, p_output_tokens bigint, p_total_tokens bigint,
  p_accounted_microusd bigint, p_resolution_evidence_sha256 text,
  p_reason_code text, p_idempotency_key text, p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_authorization cloud_private.provider_execution_authorizations%rowtype;
  v_job cloud_control.jobs%rowtype;
  v_receipt cloud_private.owner_command_evidence_v2%rowtype;
  v_has_receipt boolean := false;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_command_id is null or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$'
    or p_resolution_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or p_resolution_basis not in ('exact_provider_dashboard','conservative_maximum') then
    raise exception 'invalid owner provider-uncertainty command' using errcode = '22023';
  end if;
  select receipt.* into v_receipt from cloud_private.owner_command_evidence_v2 receipt
  where receipt.device_id = p_device_id and receipt.idempotency_key = p_idempotency_key;
  v_has_receipt := found;
  if v_has_receipt then
    if v_receipt.command_id <> p_command_id
      or v_receipt.command_kind <> 'resolve_provider_uncertainty'
      or v_receipt.command_sha256 <> p_command_sha256
      or v_receipt.reason_code <> p_reason_code
      or v_receipt.resulting_row_version is null then
      raise exception 'owner command idempotency conflict' using errcode = '23505';
    end if;
  end if;
  select provider_auth.* into v_authorization
  from cloud_private.provider_execution_authorizations provider_auth
  where provider_auth.id = p_authorization_id for update;
  if not found or v_authorization.device_id <> p_device_id
    or v_authorization.job_id <> p_job_id then
    raise exception 'provider uncertainty owner target mismatch' using errcode = '42501';
  end if;
  select job.* into v_job from cloud_control.jobs job
  where job.id = v_authorization.job_id for update;
  if not found then
    raise exception 'provider uncertainty owner target mismatch' using errcode = '42501';
  end if;
  if v_authorization.state = 'resolved_uncertain' then
    if v_authorization.uncertainty_resolution_command_id = p_command_id
      and v_authorization.uncertainty_resolution_command_sha256 = p_command_sha256
      and cloud_private.resolve_provider_uncertainty_accounting_v2(
        p_authorization_id, p_resolution_basis, p_input_tokens, p_output_tokens,
        p_total_tokens, p_accounted_microusd, p_resolution_evidence_sha256,
        p_command_id, p_command_sha256
      ) then
      if v_has_receipt and v_receipt.resulting_row_version <> v_job.row_version then
        raise exception 'owner command idempotency conflict' using errcode = '23505';
      end if;
      return v_job.row_version;
    end if;
    raise exception 'provider uncertainty owner idempotency conflict' using errcode = '23505';
  end if;
  if v_has_receipt then
    raise exception 'owner command receipt target conflict' using errcode = '23505';
  end if;
  if v_job.row_version <> p_expected_job_row_version
    or v_job.status <> 'failed_terminal' then
    raise exception 'provider uncertainty job version conflict' using errcode = '40001';
  end if;
  if not cloud_private.resolve_provider_uncertainty_accounting_v2(
    p_authorization_id, p_resolution_basis, p_input_tokens, p_output_tokens,
    p_total_tokens, p_accounted_microusd, p_resolution_evidence_sha256,
    p_command_id, p_command_sha256
  ) then
    raise exception 'provider uncertainty owner target is unavailable' using errcode = '42501';
  end if;
  insert into cloud_private.audit_events (
    member_id, device_id, actor_kind, action, resource_kind, resource_id,
    reason_code, request_sha256, safe_details
  ) values (
    v_authorization.member_id, p_device_id, 'owner_device',
    'provider_uncertainty_resolved', 'provider_authorization', p_authorization_id,
    p_reason_code, p_command_sha256,
    jsonb_build_object('basis', p_resolution_basis,
      'evidenceSha256', p_resolution_evidence_sha256)
  );
  return v_job.row_version;
end
$function$;

create function cloud_private.revoke_current_device_v2(
  p_device_id uuid, p_expected_row_version bigint, p_expected_key_version integer,
  p_reason_code text, p_idempotency_key text, p_command_sha256 text
)
returns table (applied boolean, row_version bigint)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_applied boolean; v_row_version bigint;
begin
  perform cloud_private.assert_active_device(p_device_id);
  perform 1 from cloud_private.bridge_devices device
  join cloud_private.device_key_versions key
    on key.device_id = device.id and key.key_version = device.current_key_version
  where device.id = p_device_id and device.row_version = p_expected_row_version
    and device.current_key_version = p_expected_key_version and key.state = 'active'
  for update of device, key;
  if not found then raise exception 'device version conflict' using errcode = '40001'; end if;
  v_applied := cloud_private.revoke_current_device(
    p_device_id, p_reason_code, p_idempotency_key, p_command_sha256
  );
  select device.row_version into strict v_row_version
  from cloud_private.bridge_devices device where device.id = p_device_id;
  return query select v_applied, v_row_version;
end
$function$;

create function cloud_private.record_owner_command_evidence_v2(
  p_device_id uuid, p_command_id uuid, p_command_kind text, p_idempotency_key text,
  p_command_sha256 text, p_actor_evidence_sha256 text,
  p_expected_before_sha256 text, p_intended_after_sha256 text,
  p_reason_code text, p_outcome text, p_resulting_row_version bigint
)
returns boolean language plpgsql volatile security definer set search_path = ''
as $function$
declare v_existing cloud_private.owner_command_evidence_v2%rowtype;
begin
  if cloud_private.current_device_id() is distinct from p_device_id
    or not exists (select 1 from cloud_private.bridge_devices device where device.id = p_device_id)
    or p_command_kind !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$'
    or p_actor_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or p_expected_before_sha256 !~ '^[0-9a-f]{64}$'
    or p_intended_after_sha256 !~ '^[0-9a-f]{64}$'
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or p_outcome not in ('applied','idempotent','rejected')
    or p_resulting_row_version < 0 then
    raise exception 'invalid owner command evidence' using errcode = '22023';
  end if;
  select receipt.* into v_existing from cloud_private.owner_command_evidence_v2 receipt
  where receipt.device_id = p_device_id and receipt.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.command_id = p_command_id
      and v_existing.command_sha256 = p_command_sha256
      and v_existing.actor_evidence_sha256 = p_actor_evidence_sha256
      and v_existing.expected_before_sha256 = p_expected_before_sha256
      and v_existing.intended_after_sha256 = p_intended_after_sha256 then
      return false;
    end if;
    raise exception 'owner command evidence idempotency conflict' using errcode = '23505';
  end if;
  insert into cloud_private.owner_command_evidence_v2 (
    command_id, device_id, command_kind, idempotency_key, command_sha256,
    actor_evidence_sha256, expected_before_sha256, intended_after_sha256,
    reason_code, outcome, resulting_row_version
  ) values (
    p_command_id, p_device_id, p_command_kind, p_idempotency_key, p_command_sha256,
    p_actor_evidence_sha256, p_expected_before_sha256, p_intended_after_sha256,
    p_reason_code, p_outcome, p_resulting_row_version
  );
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, resource_id, reason_code,
    request_sha256, safe_details
  ) values (
    p_device_id, 'owner_device', 'owner_command_evidence_recorded', 'owner_command',
    p_command_id, p_reason_code, p_command_sha256,
    jsonb_build_object('command_kind', p_command_kind, 'outcome', p_outcome)
  );
  return true;
end
$function$;

-- Definition publication is owner-signed at the device protocol boundary and immutable by
-- version. A replay may only observe the exact same definition; changing any field requires a
-- new profile identity/version. No project-level provider hard limit is inferred here.
create function cloud_private.admin_publish_quota_definition_v2(
  p_device_id uuid, p_quota_profile_id uuid, p_expected_row_version bigint,
  p_code text, p_version integer, p_definition_checksum text, p_target_state text,
  p_max_file_bytes bigint, p_max_files_per_job integer,
  p_max_pending_ingress_bytes bigint, p_max_retained_sources integer,
  p_max_active_jobs integer, p_max_queued_or_running_jobs integer,
  p_max_provider_jobs_per_day integer, p_max_result_bytes bigint,
  p_provider_token_limit integer, p_provider_budget_microusd bigint,
  p_reason_code text, p_idempotency_key text, p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare v_existing cloud_control.quota_profiles%rowtype; v_row_version bigint;
  v_canonical_checksum text;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_expected_row_version < 0 or p_code !~ '^[a-z][a-z0-9_]{2,63}$'
    or p_version < 1 or p_definition_checksum !~ '^[0-9a-f]{64}$'
    or p_definition_checksum = repeat('0', 64)
    or p_target_state not in ('draft','active')
    or p_max_file_bytes not between 1 and 10485760
    or p_max_files_per_job not between 1 and 20
    or p_max_pending_ingress_bytes not between 0 and 104857600
    or p_max_retained_sources not between 0 and 100
    or p_max_active_jobs not between 0 and 10
    or p_max_queued_or_running_jobs not between 0 and 20
    or p_max_provider_jobs_per_day not between 0 and 100
    or p_max_result_bytes not between 1024 and 2097152
    or p_provider_token_limit not between 0 and 1000000
    or p_provider_budget_microusd not between 0 and 100000000
    or not ((p_max_provider_jobs_per_day = 0 and p_provider_token_limit = 0
      and p_provider_budget_microusd = 0) or (p_max_provider_jobs_per_day > 0
      and p_provider_token_limit > 0 and p_provider_budget_microusd > 0))
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid quota definition publication' using errcode = '22023';
  end if;
  v_canonical_checksum := encode(pg_catalog.sha256(convert_to(
    'agng-quota-definition-v1|' || p_quota_profile_id::text || '|' || p_code || '|' ||
    p_version::text || '|' || p_max_file_bytes::text || '|' || p_max_files_per_job::text || '|' ||
    p_max_pending_ingress_bytes::text || '|' || p_max_retained_sources::text || '|' ||
    p_max_active_jobs::text || '|' || p_max_queued_or_running_jobs::text || '|' ||
    p_max_provider_jobs_per_day::text || '|' || p_max_result_bytes::text || '|' ||
    p_provider_token_limit::text || '|' || p_provider_budget_microusd::text,
    'UTF8')), 'hex');
  if p_definition_checksum <> v_canonical_checksum then
    raise exception 'quota definition checksum mismatch' using errcode = '22023';
  end if;
  select quota.* into v_existing from cloud_control.quota_profiles quota
  where quota.id = p_quota_profile_id for update;
  if found then
    if v_existing.code <> p_code or v_existing.version <> p_version
      or v_existing.definition_checksum <> p_definition_checksum
      or v_existing.max_file_bytes <> p_max_file_bytes
      or v_existing.max_files_per_job <> p_max_files_per_job
      or v_existing.max_pending_ingress_bytes <> p_max_pending_ingress_bytes
      or v_existing.max_retained_sources <> p_max_retained_sources
      or v_existing.max_active_jobs <> p_max_active_jobs
      or v_existing.max_queued_or_running_jobs <> p_max_queued_or_running_jobs
      or v_existing.max_provider_jobs_per_day <> p_max_provider_jobs_per_day
      or v_existing.max_result_bytes <> p_max_result_bytes
      or v_existing.provider_token_limit <> p_provider_token_limit
      or v_existing.provider_budget_microusd <> p_provider_budget_microusd then
      raise exception 'quota definition identity conflict' using errcode = '23505';
    end if;
    if v_existing.state = p_target_state then return v_existing.row_version; end if;
    if v_existing.state <> 'draft' or p_target_state <> 'active'
      or v_existing.row_version <> p_expected_row_version then
      raise exception 'quota definition publication version conflict' using errcode = '40001';
    end if;
    update cloud_control.quota_profiles quota set state = 'active'
    where quota.id = p_quota_profile_id and quota.row_version = p_expected_row_version
    returning quota.row_version into v_row_version;
  else
    if p_expected_row_version <> 0 then
      raise exception 'quota definition create requires row version zero' using errcode = '40001';
    end if;
    insert into cloud_control.quota_profiles (
      id, code, version, state, max_file_bytes, max_files_per_job,
      max_pending_ingress_bytes, max_retained_sources, max_active_jobs,
      max_queued_or_running_jobs, max_provider_jobs_per_day, max_result_bytes,
      provider_token_limit, provider_budget_microusd, definition_checksum
    ) values (
      p_quota_profile_id, p_code, p_version, p_target_state, p_max_file_bytes,
      p_max_files_per_job, p_max_pending_ingress_bytes, p_max_retained_sources,
      p_max_active_jobs, p_max_queued_or_running_jobs, p_max_provider_jobs_per_day,
      p_max_result_bytes, p_provider_token_limit, p_provider_budget_microusd,
      p_definition_checksum
    ) returning row_version into v_row_version;
  end if;
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, resource_id, reason_code,
    request_sha256, safe_details
  ) values (
    p_device_id, 'owner_device', 'quota_definition_published', 'quota_profile',
    p_quota_profile_id, p_reason_code, p_command_sha256,
    jsonb_build_object('version', p_version, 'state', p_target_state,
      'definition_checksum', p_definition_checksum)
  );
  return v_row_version;
end
$function$;

create function cloud_private.admin_publish_processing_profile_definition_v2(
  p_device_id uuid, p_profile_id uuid, p_expected_row_version bigint,
  p_family_id uuid, p_version integer, p_opaque_name text,
  p_definition_checksum text, p_target_state text, p_allowed_source_modes text[],
  p_allowed_request_kinds text[], p_retrieval_limit integer,
  p_output_character_limit integer, p_citation_excerpt_limit integer,
  p_provider_token_limit integer, p_provider_budget_microusd bigint,
  p_semantic_processing_allowed boolean, p_ontology_checksum text,
  p_terminology_checksum text, p_reading_protocol_checksum text,
  p_system_prompt_checksum text, p_model_policy_id text,
  p_model_policy_checksum text, p_model_name text,
  p_input_microusd_per_million_tokens bigint,
  p_output_microusd_per_million_tokens bigint,
  p_max_input_tokens integer, p_max_output_tokens integer,
  p_reason_code text, p_idempotency_key text, p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare v_existing cloud_control.public_processing_profiles%rowtype; v_row_version bigint;
  v_canonical_checksum text;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_expected_row_version < 0 or p_version < 1
    or char_length(p_opaque_name) not between 1 and 120
    or p_definition_checksum !~ '^[0-9a-f]{64}$'
    or p_definition_checksum = repeat('0', 64)
    or p_target_state not in ('draft','published')
    or cardinality(p_allowed_source_modes) not between 1 and 3
    or not (p_allowed_source_modes <@ array['member_uploads','published_corpus','published_corpus_and_member_uploads']::text[])
    or cardinality(p_allowed_request_kinds) not between 1 and 10
    or not (p_allowed_request_kinds <@ array['chat','monograph','dictionary_entry','summary','synthesis','mental_map','conceptual_framework','schema','outline','flowchart']::text[])
    or p_retrieval_limit not between 1 and 40
    or p_output_character_limit not between 256 and 200000
    or p_citation_excerpt_limit not between 0 and 4000
    or p_provider_token_limit not between 0 and 1000000
    or p_provider_budget_microusd not between 0 and 100000000
    or p_semantic_processing_allowed <> (p_provider_token_limit > 0 and p_provider_budget_microusd > 0)
    or ((p_provider_token_limit = 0) <> (p_provider_budget_microusd = 0))
    or (p_semantic_processing_allowed
      and p_provider_token_limit < p_max_input_tokens + p_max_output_tokens)
    or p_ontology_checksum !~ '^[0-9a-f]{64}$'
    or p_terminology_checksum !~ '^[0-9a-f]{64}$'
    or p_reading_protocol_checksum !~ '^[0-9a-f]{64}$'
    or p_system_prompt_checksum !~ '^[0-9a-f]{64}$'
    or p_model_policy_checksum !~ '^[0-9a-f]{64}$'
    or p_model_policy_id !~ '^[A-Za-z0-9._:-]{3,128}$'
    or p_model_name !~ '^[A-Za-z0-9._:-]{3,128}$'
    or (not p_semantic_processing_allowed and p_model_name <> 'disabled')
    or p_input_microusd_per_million_tokens not between 0 and 100000000
    or p_output_microusd_per_million_tokens not between 0 and 100000000
    or p_max_input_tokens not between 1 and 200000
    or p_max_output_tokens not between 1 and 100000
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid processing profile definition publication' using errcode = '22023';
  end if;
  v_canonical_checksum := encode(pg_catalog.sha256(convert_to(
    'agng-processing-profile-definition-v1|' || p_profile_id::text || '|' ||
    p_family_id::text || '|' || p_version::text || '|' ||
    octet_length(convert_to(p_opaque_name, 'UTF8'))::text || ':' || p_opaque_name || '|' ||
    array_to_string(p_allowed_source_modes, ',') || '|' ||
    array_to_string(p_allowed_request_kinds, ',') || '|' || p_retrieval_limit::text || '|' ||
    p_output_character_limit::text || '|' || p_citation_excerpt_limit::text || '|' ||
    p_provider_token_limit::text || '|' || p_provider_budget_microusd::text || '|' ||
    p_semantic_processing_allowed::text || '|' || p_ontology_checksum || '|' ||
    p_terminology_checksum || '|' || p_reading_protocol_checksum || '|' ||
    p_system_prompt_checksum || '|' || p_model_policy_id || '|' || p_model_policy_checksum || '|' ||
    p_model_name || '|' || p_input_microusd_per_million_tokens::text || '|' ||
    p_output_microusd_per_million_tokens::text || '|' || p_max_input_tokens::text || '|' ||
    p_max_output_tokens::text, 'UTF8')), 'hex');
  if p_definition_checksum <> v_canonical_checksum then
    raise exception 'processing profile definition checksum mismatch' using errcode = '22023';
  end if;
  select profile.* into v_existing from cloud_control.public_processing_profiles profile
  where profile.id = p_profile_id for update;
  if found then
    if v_existing.family_id <> p_family_id or v_existing.version <> p_version
      or v_existing.opaque_name <> p_opaque_name
      or v_existing.checksum <> p_definition_checksum
      or v_existing.allowed_source_modes <> p_allowed_source_modes
      or v_existing.allowed_request_kinds <> p_allowed_request_kinds
      or v_existing.retrieval_limit <> p_retrieval_limit
      or v_existing.output_character_limit <> p_output_character_limit
      or v_existing.citation_excerpt_limit <> p_citation_excerpt_limit
      or v_existing.provider_token_limit <> p_provider_token_limit
      or v_existing.provider_budget_microusd <> p_provider_budget_microusd
      or v_existing.semantic_processing_allowed <> p_semantic_processing_allowed
      or v_existing.ontology_checksum <> p_ontology_checksum
      or v_existing.terminology_checksum <> p_terminology_checksum
      or v_existing.reading_protocol_checksum <> p_reading_protocol_checksum
      or v_existing.system_prompt_checksum <> p_system_prompt_checksum
      or v_existing.model_policy_id <> p_model_policy_id
      or v_existing.model_policy_checksum <> p_model_policy_checksum
      or v_existing.model_name <> p_model_name
      or v_existing.input_microusd_per_million_tokens <> p_input_microusd_per_million_tokens
      or v_existing.output_microusd_per_million_tokens <> p_output_microusd_per_million_tokens
      or v_existing.max_input_tokens <> p_max_input_tokens
      or v_existing.max_output_tokens <> p_max_output_tokens then
      raise exception 'processing profile definition identity conflict' using errcode = '23505';
    end if;
    if v_existing.state = p_target_state then return v_existing.row_version; end if;
    if v_existing.state <> 'draft' or p_target_state <> 'published'
      or v_existing.row_version <> p_expected_row_version then
      raise exception 'processing profile publication version conflict' using errcode = '40001';
    end if;
    update cloud_control.public_processing_profiles profile set
      state = 'published', effective_at = statement_timestamp(), revoked_at = null
    where profile.id = p_profile_id and profile.row_version = p_expected_row_version
    returning profile.row_version into v_row_version;
  else
    if p_expected_row_version <> 0 then
      raise exception 'processing profile create requires row version zero' using errcode = '40001';
    end if;
    insert into cloud_control.public_processing_profiles (
      id, family_id, version, opaque_name, checksum, state, allowed_source_modes,
      allowed_request_kinds, retrieval_limit, output_character_limit,
      citation_excerpt_limit, provider_token_limit, provider_budget_microusd,
      semantic_processing_allowed, ontology_checksum, terminology_checksum,
      reading_protocol_checksum, system_prompt_checksum, effective_at,
      model_policy_id, model_policy_checksum, model_name,
      input_microusd_per_million_tokens, output_microusd_per_million_tokens,
      max_input_tokens, max_output_tokens
    ) values (
      p_profile_id, p_family_id, p_version, p_opaque_name, p_definition_checksum,
      p_target_state, p_allowed_source_modes, p_allowed_request_kinds,
      p_retrieval_limit, p_output_character_limit, p_citation_excerpt_limit,
      p_provider_token_limit, p_provider_budget_microusd,
      p_semantic_processing_allowed, p_ontology_checksum, p_terminology_checksum,
      p_reading_protocol_checksum, p_system_prompt_checksum,
      case when p_target_state = 'published' then statement_timestamp() end,
      p_model_policy_id, p_model_policy_checksum, p_model_name,
      p_input_microusd_per_million_tokens, p_output_microusd_per_million_tokens,
      p_max_input_tokens, p_max_output_tokens
    ) returning row_version into v_row_version;
  end if;
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, resource_id, reason_code,
    request_sha256, safe_details
  ) values (
    p_device_id, 'owner_device', 'processing_profile_definition_published',
    'processing_profile', p_profile_id, p_reason_code, p_command_sha256,
    jsonb_build_object('version', p_version, 'state', p_target_state,
      'definition_checksum', p_definition_checksum,
      'model_policy_checksum', p_model_policy_checksum)
  );
  return v_row_version;
end
$function$;

create function cloud_private.admin_publish_source_release_definition_v2(
  p_device_id uuid, p_release_id uuid, p_expected_row_version bigint,
  p_family_id uuid, p_profile_id uuid, p_version integer,
  p_definition_checksum text, p_target_state text, p_aliases jsonb,
  p_reason_code text, p_idempotency_key text, p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare v_existing cloud_control.published_source_releases%rowtype;
  v_row_version bigint; v_alias jsonb; v_count integer;
  v_alias_canonical text := ''; v_canonical_checksum text;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_expected_row_version < 0 or p_version < 1
    or p_definition_checksum !~ '^[0-9a-f]{64}$'
    or p_definition_checksum = repeat('0', 64)
    or p_target_state not in ('draft','published')
    or jsonb_typeof(p_aliases) <> 'array'
    or jsonb_array_length(p_aliases) not between 1 and 100
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid source release definition publication' using errcode = '22023';
  end if;
  perform 1 from cloud_control.public_processing_profiles profile
  where profile.id = p_profile_id
    and (p_target_state = 'draft' or (profile.state = 'published'
      and profile.allowed_source_modes && array['published_corpus','published_corpus_and_member_uploads']::text[]));
  if not found then
    raise exception 'source release profile is not publishable' using errcode = '42501';
  end if;
  for v_alias in select value from jsonb_array_elements(p_aliases)
  loop
    if jsonb_typeof(v_alias) <> 'object'
      or (select array_agg(key order by key) from jsonb_object_keys(v_alias) key)
        <> array['aliasId','citationExcerptLimit','opaqueAlias','publicTitle','revisionChecksum']::text[]
      or (v_alias ->> 'aliasId')::uuid is null
      or v_alias ->> 'opaqueAlias' !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'
      or char_length(v_alias ->> 'publicTitle') not between 1 and 240
      or v_alias ->> 'revisionChecksum' !~ '^[0-9a-f]{64}$'
      or (v_alias ->> 'citationExcerptLimit')::integer not between 0 and 4000 then
      raise exception 'invalid source release alias definition' using errcode = '22023';
    end if;
    v_alias_canonical := v_alias_canonical || '|' || (v_alias ->> 'aliasId') || '|' ||
      (v_alias ->> 'opaqueAlias') || '|' ||
      octet_length(convert_to(v_alias ->> 'publicTitle', 'UTF8'))::text || ':' ||
      (v_alias ->> 'publicTitle') || '|' || (v_alias ->> 'revisionChecksum') || '|' ||
      (v_alias ->> 'citationExcerptLimit');
  end loop;
  if (select count(distinct value ->> 'aliasId') from jsonb_array_elements(p_aliases))
      <> jsonb_array_length(p_aliases)
    or (select count(distinct value ->> 'opaqueAlias') from jsonb_array_elements(p_aliases))
      <> jsonb_array_length(p_aliases) then
    raise exception 'duplicate source release alias identity' using errcode = '23505';
  end if;
  v_canonical_checksum := encode(pg_catalog.sha256(convert_to(
    'agng-source-release-definition-v1|' || p_release_id::text || '|' ||
    p_family_id::text || '|' || p_profile_id::text || '|' || p_version::text ||
    v_alias_canonical, 'UTF8')), 'hex');
  if p_definition_checksum <> v_canonical_checksum then
    raise exception 'source release definition checksum mismatch' using errcode = '22023';
  end if;
  select release.* into v_existing from cloud_control.published_source_releases release
  where release.id = p_release_id for update;
  if found then
    select count(*) into v_count from cloud_control.published_source_aliases alias
    join jsonb_array_elements(p_aliases) supplied
      on alias.id = (supplied.value ->> 'aliasId')::uuid
      and alias.opaque_alias = supplied.value ->> 'opaqueAlias'
      and alias.public_title = supplied.value ->> 'publicTitle'
      and alias.revision_checksum = supplied.value ->> 'revisionChecksum'
      and alias.citation_excerpt_limit = (supplied.value ->> 'citationExcerptLimit')::integer
    where alias.release_id = p_release_id;
    if v_existing.family_id <> p_family_id or v_existing.version <> p_version
      or v_existing.processing_profile_id <> p_profile_id
      or v_existing.checksum <> p_definition_checksum
      or v_existing.source_count <> jsonb_array_length(p_aliases)
      or v_count <> jsonb_array_length(p_aliases) then
      raise exception 'source release definition identity conflict' using errcode = '23505';
    end if;
    if v_existing.state = p_target_state then return v_existing.row_version; end if;
    if v_existing.state <> 'draft' or p_target_state <> 'published'
      or v_existing.row_version <> p_expected_row_version then
      raise exception 'source release publication version conflict' using errcode = '40001';
    end if;
    update cloud_control.published_source_releases release set
      state = 'published', effective_at = statement_timestamp(), revoked_at = null
    where release.id = p_release_id and release.row_version = p_expected_row_version
    returning release.row_version into v_row_version;
  else
    if p_expected_row_version <> 0 then
      raise exception 'source release create requires row version zero' using errcode = '40001';
    end if;
    insert into cloud_control.published_source_releases (
      id, family_id, version, processing_profile_id, checksum, state,
      source_count, effective_at
    ) values (
      p_release_id, p_family_id, p_version, p_profile_id, p_definition_checksum,
      p_target_state, jsonb_array_length(p_aliases),
      case when p_target_state = 'published' then statement_timestamp() end
    ) returning row_version into v_row_version;
    insert into cloud_control.published_source_aliases (
      id, release_id, opaque_alias, public_title, revision_checksum,
      citation_excerpt_limit
    ) select (alias.value ->> 'aliasId')::uuid, p_release_id,
      alias.value ->> 'opaqueAlias', alias.value ->> 'publicTitle',
      alias.value ->> 'revisionChecksum',
      (alias.value ->> 'citationExcerptLimit')::integer
    from jsonb_array_elements(p_aliases) alias;
  end if;
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, resource_id, reason_code,
    request_sha256, safe_details
  ) values (
    p_device_id, 'owner_device', 'source_release_definition_published',
    'source_release', p_release_id, p_reason_code, p_command_sha256,
    jsonb_build_object('version', p_version, 'state', p_target_state,
      'definition_checksum', p_definition_checksum,
      'source_count', jsonb_array_length(p_aliases))
  );
  return v_row_version;
end
$function$;

create function cloud_private.admin_publish_resource_v2(
  p_device_id uuid, p_resource_kind text, p_resource_id uuid,
  p_expected_row_version bigint, p_target_state text, p_reason_code text,
  p_idempotency_key text, p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare v_row_version bigint;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_resource_kind not in ('processing_profile','source_release')
    or p_target_state not in ('published','revoked')
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid publication command' using errcode = '22023';
  end if;
  if p_resource_kind = 'processing_profile' then
    update cloud_control.public_processing_profiles profile set
      state = p_target_state,
      effective_at = case when p_target_state = 'published' then statement_timestamp() else profile.effective_at end,
      revoked_at = case when p_target_state = 'revoked' then statement_timestamp() else null end
    where profile.id = p_resource_id and profile.row_version = p_expected_row_version
      and ((p_target_state = 'published' and profile.state = 'draft')
        or (p_target_state = 'revoked' and profile.state = 'published'))
    returning profile.row_version into v_row_version;
  else
    update cloud_control.published_source_releases release set
      state = p_target_state,
      effective_at = case when p_target_state = 'published' then statement_timestamp() else release.effective_at end,
      revoked_at = case when p_target_state = 'revoked' then statement_timestamp() else null end
    where release.id = p_resource_id and release.row_version = p_expected_row_version
      and ((p_target_state = 'published' and release.state = 'draft' and release.source_count > 0)
        or (p_target_state = 'revoked' and release.state = 'published'))
    returning release.row_version into v_row_version;
  end if;
  if not found then raise exception 'publication state or version conflict' using errcode = '40001'; end if;
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, resource_id, reason_code, request_sha256
  ) values (
    p_device_id, 'owner_device', p_target_state || '_' || p_resource_kind,
    p_resource_kind, p_resource_id, p_reason_code, p_command_sha256
  );
  return v_row_version;
end
$function$;

create function cloud_private.admin_mutate_upload_v2(
  p_device_id uuid, p_upload_id uuid, p_expected_row_version bigint,
  p_action text, p_reason_code text, p_idempotency_key text, p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare v_upload cloud_control.uploads%rowtype; v_target_state text; v_row_version bigint;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_action not in ('quarantine_upload','release_upload','delete_upload')
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid upload owner command' using errcode = '22023';
  end if;
  select upload.* into v_upload from cloud_control.uploads upload
  where upload.id = p_upload_id and upload.row_version = p_expected_row_version for update;
  if not found then raise exception 'upload version conflict' using errcode = '40001'; end if;
  v_target_state := case p_action
    when 'quarantine_upload' then 'quarantined'
    when 'release_upload' then 'ready'
    else 'deleting' end;
  if p_action = 'release_upload' and (
    v_upload.state <> 'quarantined' or not exists (
      select 1 from cloud_control.upload_manifests manifest
      where manifest.upload_id = p_upload_id and manifest.validation_state = 'valid'
    ) or not exists (
      select 1 from cloud_control.members member
      where member.id = v_upload.member_id and member.account_status = 'active'
    ) or exists (
      select 1 from cloud_control.deletion_requests deletion
      where deletion.member_id = v_upload.member_id and deletion.completed_at is null
    )
  ) then raise exception 'quarantined upload is not releasable' using errcode = '55000'; end if;
  if p_action = 'quarantine_upload' and v_upload.state in ('deleting','deleted','expired') then
    raise exception 'upload cannot be quarantined' using errcode = '55000';
  end if;
  if p_action = 'delete_upload' and v_upload.state = 'deleted' then
    raise exception 'upload is already deleted' using errcode = '55000';
  end if;
  update cloud_control.uploads upload set state = v_target_state
  where upload.id = p_upload_id returning upload.row_version into v_row_version;
  if p_action = 'delete_upload' then
    perform cloud_private.enqueue_ordinary_storage_cleanup_v2(
      'ingress', 'member_upload', p_upload_id, v_upload.member_id,
      v_upload.storage_object_key, 'owner_requested', statement_timestamp()
    );
  end if;
  insert into cloud_private.audit_events (
    member_id, device_id, actor_kind, action, resource_kind, resource_id,
    reason_code, request_sha256
  ) values (
    v_upload.member_id, p_device_id, 'owner_device', p_action, 'upload', p_upload_id,
    p_reason_code, p_command_sha256
  );
  return v_row_version;
end
$function$;

create function cloud_private.admin_mutate_job_v2(
  p_device_id uuid, p_job_id uuid, p_expected_row_version bigint,
  p_action text, p_reason_code text, p_idempotency_key text, p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare v_job cloud_control.jobs%rowtype; v_target_state text; v_row_version bigint;
  v_local_command_sha256 text;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_action not in ('cancel_job','retry_job')
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid job owner command' using errcode = '22023';
  end if;
  select job.* into v_job from cloud_control.jobs job
  where job.id = p_job_id and job.row_version = p_expected_row_version for update;
  if not found then raise exception 'job version conflict' using errcode = '40001'; end if;
  if p_action = 'cancel_job' then
    v_target_state := case when v_job.status in (
        'draft','awaiting_upload','queued_cloud','failed_retryable','suspended'
      )
      then 'cancelled' when v_job.status in (
        'leased','importing_local','accepted_local','running_local'
      ) then 'cancel_requested' else null end;
  else
    v_target_state := case when v_job.status in ('failed_retryable','quarantined','suspended')
      then 'queued_cloud' else null end;
    if v_target_state is not null and (
      not exists (select 1 from cloud_control.members member
        where member.id = v_job.member_id and member.account_status = 'active')
      or exists (select 1 from cloud_control.deletion_requests deletion
        where deletion.member_id = v_job.member_id and deletion.completed_at is null)
    ) then
      raise exception 'job retry is fenced by account deletion' using errcode = '42501';
    end if;
  end if;
  if v_target_state is null then raise exception 'job action is invalid for current state' using errcode = '55000'; end if;
  update cloud_control.jobs job set status = v_target_state,
    safe_error_code = null, safe_error_message = null
  where job.id = p_job_id returning job.row_version into v_row_version;
  if v_target_state = 'cancel_requested' then
    update cloud_private.provider_execution_authorizations provider_auth
    set settlement_only = true
    where provider_auth.job_id = p_job_id and provider_auth.state = 'authorized';
    v_local_command_sha256 := encode(pg_catalog.sha256(convert_to(
      'agng-owner-job-cancel-v1|' || p_job_id::text || '|' ||
      v_job.member_id::text || '|' || v_row_version::text || '|' ||
      p_command_sha256, 'UTF8')), 'hex');
    insert into cloud_private.local_control_commands (
      command_kind, member_id, job_id, command_sha256, target_row_version,
      request_sha256, event_sequence, expires_at
    ) values (
      'cancel_local_job', v_job.member_id, p_job_id, v_local_command_sha256,
      v_row_version, p_command_sha256, v_row_version,
      statement_timestamp() + interval '7 days'
    ) on conflict (command_sha256) do nothing;
  end if;
  insert into cloud_control.job_events (
    job_id, member_id, sequence, event_type, safe_stage
  ) values (
    p_job_id, v_job.member_id, cloud_private.next_job_event_sequence(p_job_id),
    p_action, v_target_state
  );
  insert into cloud_private.audit_events (
    member_id, device_id, actor_kind, action, resource_kind, resource_id,
    reason_code, request_sha256
  ) values (
    v_job.member_id, p_device_id, 'owner_device', p_action, 'job', p_job_id,
    p_reason_code, p_command_sha256
  );
  return v_row_version;
end
$function$;

create function cloud_private.admin_schedule_local_job_command_v2(
  p_device_id uuid, p_command_id uuid, p_target_id uuid,
  p_expected_row_version bigint, p_command_kind text, p_reason_code text,
  p_idempotency_key text, p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare v_job cloud_control.jobs%rowtype; v_local_kind text; v_existing cloud_private.local_control_commands%rowtype;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_command_kind not in ('reconcile_job','retry_delivery','reconcile_delivery')
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid local job control command' using errcode = '22023';
  end if;
  select job.* into v_job from cloud_control.jobs job
  where (job.id = p_target_id or job.id = (
    select delivery.job_id from cloud_private.delivery_records delivery
    where delivery.delivery_id = p_target_id
  )) for update;
  if not found or v_job.row_version <> p_expected_row_version then
    raise exception 'local job command version conflict' using errcode = '40001';
  end if;
  select command.* into v_existing from cloud_private.local_control_commands command
  where command.id = p_command_id;
  if found then
    if v_existing.command_sha256 <> p_command_sha256 then
      raise exception 'local command idempotency conflict' using errcode = '23505';
    end if;
    return v_job.row_version;
  end if;
  v_local_kind := case when p_command_kind = 'reconcile_job'
    then 'reconcile_local_job' else 'retry_canonical_delivery' end;
  insert into cloud_private.local_control_commands (
    id, command_kind, member_id, job_id, command_sha256,
    event_sequence, expires_at
  ) values (
    p_command_id, v_local_kind, v_job.member_id, v_job.id, p_command_sha256,
    cloud_private.next_job_event_sequence(v_job.id), statement_timestamp() + interval '7 days'
  );
  insert into cloud_private.audit_events (
    member_id, device_id, actor_kind, action, resource_kind, resource_id,
    reason_code, request_sha256
  ) values (
    v_job.member_id, p_device_id, 'owner_device', p_command_kind, 'job', v_job.id,
    p_reason_code, p_command_sha256
  );
  return v_job.row_version;
end
$function$;

create function cloud_private.admin_reconcile_deletion_v2(
  p_device_id uuid, p_deletion_id uuid, p_expected_row_version bigint,
  p_reason_code text, p_idempotency_key text, p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare v_row_version bigint; v_member_id uuid;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid deletion reconciliation command' using errcode = '22023';
  end if;
  update cloud_control.deletion_requests deletion set
    cloud_state = case when deletion.cloud_state = 'failed_retryable' then 'pending' else deletion.cloud_state end,
    storage_state = case when deletion.storage_state = 'failed_retryable' then 'pending' else deletion.storage_state end,
    identity_state = case when deletion.identity_state = 'failed_retryable' then 'pending' else deletion.identity_state end,
    local_state = case when deletion.local_state = 'failed_retryable' then 'pending' else deletion.local_state end,
    safe_failure_code = null
  where deletion.id = p_deletion_id and deletion.row_version = p_expected_row_version
    and deletion.completed_at is null
  returning deletion.row_version, deletion.member_id into v_row_version, v_member_id;
  if not found then raise exception 'deletion version conflict' using errcode = '40001'; end if;
  insert into cloud_private.audit_events (
    member_id, device_id, actor_kind, action, resource_kind, resource_id,
    reason_code, request_sha256
  ) values (
    v_member_id, p_device_id, 'owner_device', 'deletion_reconciled',
    'deletion_request', p_deletion_id, p_reason_code, p_command_sha256
  );
  return v_row_version;
end
$function$;

create function cloud_private.admin_queue_owner_action_v2(
  p_device_id uuid, p_command_id uuid, p_action_kind text, p_target_kind text,
  p_target_id uuid, p_expected_row_version bigint, p_reason_code text,
  p_idempotency_key text, p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare v_actual_row_version bigint; v_state text; v_existing cloud_private.owner_action_requests_v2%rowtype;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_action_kind not in ('inspect_bounded_audit','export_member_data','reconcile_cleanup')
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid queued owner action' using errcode = '22023';
  end if;
  if p_action_kind = 'export_member_data' then
    select member.row_version into v_actual_row_version from cloud_control.members member
    where member.id = p_target_id and member.account_status = 'active'
      and not exists (select 1 from cloud_control.deletion_requests deletion
        where deletion.member_id = member.id and deletion.completed_at is null);
  elsif p_action_kind = 'reconcile_cleanup' then
    select queue.row_version into v_actual_row_version from cloud_private.cleanup_queue queue
    where queue.id = p_target_id;
  else
    case p_target_kind
      when 'member' then select row_version into v_actual_row_version from cloud_control.members where id = p_target_id;
      when 'upload' then select row_version into v_actual_row_version from cloud_control.uploads where id = p_target_id;
      when 'job' then select row_version into v_actual_row_version from cloud_control.jobs where id = p_target_id;
      when 'artifact' then select row_version into v_actual_row_version from cloud_control.artifacts where id = p_target_id;
      when 'device' then select row_version into v_actual_row_version from cloud_private.bridge_devices where id = p_target_id;
      when 'deletion' then select row_version into v_actual_row_version from cloud_control.deletion_requests where id = p_target_id;
      else raise exception 'unsupported bounded audit target' using errcode = '22023';
    end case;
  end if;
  if v_actual_row_version is null or v_actual_row_version <> p_expected_row_version then
    raise exception 'owner action target version conflict' using errcode = '40001';
  end if;
  select request.* into v_existing from cloud_private.owner_action_requests_v2 request
  where request.device_id = p_device_id and request.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.id <> p_command_id
      or v_existing.action_kind <> p_action_kind
      or v_existing.target_kind <> p_target_kind
      or v_existing.target_id <> p_target_id
      or v_existing.expected_target_row_version <> p_expected_row_version
      or v_existing.command_sha256 <> p_command_sha256 then
      raise exception 'owner action idempotency conflict' using errcode = '23505';
    end if;
    return v_existing.row_version;
  end if;
  v_state := 'queued';
  insert into cloud_private.owner_action_requests_v2 (
    id, device_id, action_kind, target_kind, target_id,
    expected_target_row_version, idempotency_key, command_sha256, state
  ) values (
    p_command_id, p_device_id, p_action_kind, p_target_kind, p_target_id,
    p_expected_row_version, p_idempotency_key, p_command_sha256, v_state
  );
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, resource_id, reason_code, request_sha256
  ) values (
    p_device_id, 'owner_device', p_action_kind, p_target_kind, p_target_id,
    p_reason_code, p_command_sha256
  );
  return 1;
end
$function$;

create function cloud_private.canonical_json_text_v2(p_value jsonb)
returns text language plpgsql immutable security definer set search_path = ''
as $function$
declare v_kind text := jsonb_typeof(p_value); v_result text;
begin
  if v_kind = 'object' then
    select '{' || coalesce(string_agg(
      to_jsonb(entry.key)::text || ':' || cloud_private.canonical_json_text_v2(entry.value),
      ',' order by entry.key), '') || '}' into v_result
    from jsonb_each(p_value) entry;
    return v_result;
  elsif v_kind = 'array' then
    select '[' || coalesce(string_agg(
      cloud_private.canonical_json_text_v2(entry.value), ',' order by entry.ordinality
    ), '') || ']' into v_result
    from jsonb_array_elements(p_value) with ordinality entry(value, ordinality);
    return v_result;
  end if;
  return p_value::text;
end
$function$;

-- A ceremony identity is never re-bound. Every browser ceremony action must resolve
-- through the immutable, consumed station-pairer binding that created this device.
create function cloud_private.assert_device_key_ceremony_operator_v2(
  p_command_id uuid default null,p_ceremony_id uuid default null,p_device_id uuid default null
)
returns boolean language plpgsql stable security definer set search_path=''
as $function$
declare v_subject_sha256 text:=cloud_private.current_pairing_subject_sha256();
begin
  if v_subject_sha256 is null then
    raise exception 'device-key ceremony identity context is missing' using errcode='42501';
  end if;
  perform 1 from cloud_private.pairing_operator_bindings binding
  join cloud_private.pairing_sessions pairing
    on pairing.operator_binding_id=binding.id and pairing.state='consumed'
  where binding.subject_sha256=v_subject_sha256 and binding.state='consumed'
    and (p_device_id is null or pairing.proposed_device_id=p_device_id)
    and ((p_command_id is null and p_ceremony_id is null) or exists (
      select 1 from cloud_private.device_key_ceremony_owner_authorities authority
      where authority.operator_binding_id=binding.id
        and authority.device_id=pairing.proposed_device_id
        and (p_command_id is null or authority.command_id=p_command_id)
        and (p_ceremony_id is null or authority.ceremony_id=p_ceremony_id)
    ))
  order by pairing.consumed_at desc limit 1;
  if not found then
    raise exception 'immutable station-pairer ceremony binding is unavailable' using errcode='42501';
  end if;
  return true;
end
$function$;

-- Lost-key recovery cannot claim an old-key signature. It is instead staged by the
-- same authenticated immutable station-pairer subject, binds an owner-confirmation
-- digest and one idempotency key, and revokes the old key in the same transaction.
create function cloud_private.stage_identity_device_repair_authority_v2(
  p_command_id uuid,p_ceremony_id uuid,p_device_id uuid,
  p_expected_device_row_version bigint,p_expected_key_version integer,
  p_owner_confirmation_sha256 text,p_idempotency_key text,p_reason_code text,
  p_lifetime_seconds integer
)
returns table (
  command_id uuid,ceremony_id uuid,device_id uuid,command_sha256 text,
  owner_confirmation_sha256 text,prior_key_version integer,
  prior_device_row_version bigint,authority_expected_device_row_version bigint,
  authority_row_version bigint,outcome text
)
language plpgsql volatile security definer set search_path=''
as $function$
declare
  v_subject_sha256 text:=cloud_private.current_pairing_subject_sha256();
  v_binding_id uuid; v_command_sha256 text;
  v_existing cloud_private.device_key_ceremony_owner_authorities%rowtype;
  v_device cloud_private.bridge_devices%rowtype; v_new_row_version bigint;
begin
  if v_subject_sha256 is null or p_command_id is null or p_ceremony_id is null
    or p_device_id is null or p_expected_device_row_version<1 or p_expected_key_version<1
    or p_owner_confirmation_sha256 !~ '^[0-9a-f]{64}$'
    or char_length(p_idempotency_key) not between 16 and 128
    or p_idempotency_key !~ '^[A-Za-z0-9][A-Za-z0-9._:-]*$'
    or p_reason_code !~ '^[a-z][a-z0-9_]{0,79}$'
    or p_lifetime_seconds not between 60 and 600 then
    raise exception 'invalid identity device-repair authority' using errcode='22023';
  end if;
  select binding.id into v_binding_id
  from cloud_private.pairing_operator_bindings binding
  join cloud_private.pairing_sessions pairing
    on pairing.operator_binding_id=binding.id and pairing.state='consumed'
  where binding.subject_sha256=v_subject_sha256 and binding.state='consumed'
    and pairing.proposed_device_id=p_device_id
  order by pairing.consumed_at desc limit 1;
  if v_binding_id is null then
    raise exception 'identity is not the immutable station pairer for this device' using errcode='42501';
  end if;
  v_command_sha256:=encode(pg_catalog.sha256(convert_to(
    cloud_private.canonical_json_text_v2(jsonb_build_object(
      'authorityVersion','agng-device-repair-authority-v1',
      'commandId',p_command_id,'ceremonyId',p_ceremony_id,'deviceId',p_device_id,
      'expectedDeviceRowVersion',p_expected_device_row_version,
      'expectedKeyVersion',p_expected_key_version,
      'ownerConfirmationSha256',p_owner_confirmation_sha256,
      'idempotencyKey',p_idempotency_key,'reasonCode',p_reason_code,
      'lifetimeSeconds',p_lifetime_seconds
    )),'UTF8')),'hex');
  select authority.* into v_existing
  from cloud_private.device_key_ceremony_owner_authorities authority
  where authority.command_id=p_command_id or authority.ceremony_id=p_ceremony_id
    or (authority.device_id=p_device_id and authority.idempotency_key=p_idempotency_key)
  order by authority.authorized_at limit 1 for update;
  if found then
    if v_existing.command_id<>p_command_id or v_existing.ceremony_id<>p_ceremony_id
      or v_existing.device_id<>p_device_id or v_existing.operator_binding_id<>v_binding_id
      or v_existing.ceremony_kind<>'re_pair'
      or v_existing.authority_kind<>'identity_station_pairer_recovery'
      or v_existing.command_sha256<>v_command_sha256
      or v_existing.owner_confirmation_sha256<>p_owner_confirmation_sha256
      or v_existing.expected_device_row_version<>p_expected_device_row_version+1
      or v_existing.current_key_version<>p_expected_key_version then
      raise exception 'identity device-repair authority conflict' using errcode='23505';
    end if;
    return query select v_existing.command_id,v_existing.ceremony_id,v_existing.device_id,
      v_existing.command_sha256,v_existing.owner_confirmation_sha256,
      v_existing.current_key_version,v_existing.expected_device_row_version-1,
      v_existing.expected_device_row_version,v_existing.row_version,'idempotent'::text;
    return;
  end if;
  select device.* into v_device from cloud_private.bridge_devices device
  join cloud_private.device_key_versions key on key.device_id=device.id
    and key.key_version=device.current_key_version and key.state='active'
  where device.id=p_device_id and device.status='active'
    and device.row_version=p_expected_device_row_version
    and device.current_key_version=p_expected_key_version
  for update of device,key;
  if not found then
    raise exception 'identity device-repair target unavailable or stale' using errcode='40001';
  end if;
  update cloud_private.device_key_versions key set
    state='revoked',revoked_at=statement_timestamp(),rotation_evidence_sha256=v_command_sha256
  where key.device_id=p_device_id and key.key_version=p_expected_key_version and key.state='active';
  if not found then
    raise exception 'identity device-repair key changed during revocation' using errcode='40001';
  end if;
  update cloud_private.bridge_devices device set
    status='rotating',revoke_reason=p_reason_code
  where device.id=p_device_id and device.row_version=p_expected_device_row_version
  returning device.row_version into v_new_row_version;
  if not found or v_new_row_version<>p_expected_device_row_version+1 then
    raise exception 'identity device-repair row sequence changed' using errcode='40001';
  end if;
  insert into cloud_private.device_key_ceremony_owner_authorities (
    command_id,operator_binding_id,ceremony_id,device_id,ceremony_kind,authority_kind,
    command_sha256,owner_confirmation_sha256,idempotency_key,expected_device_row_version,
    current_key_version,reason_code,expires_at
  ) values (
    p_command_id,v_binding_id,p_ceremony_id,p_device_id,'re_pair',
    'identity_station_pairer_recovery',v_command_sha256,p_owner_confirmation_sha256,
    p_idempotency_key,v_new_row_version,p_expected_key_version,p_reason_code,
    statement_timestamp()+make_interval(secs=>p_lifetime_seconds)
  ) returning row_version into authority_row_version;
  insert into cloud_private.audit_events(
    device_id,actor_kind,action,resource_kind,resource_id,reason_code,request_sha256
  ) values (
    p_device_id,'identity_event','device_repair_identity_authorized','device',p_device_id,
    p_reason_code,v_command_sha256
  );
  return query select p_command_id,p_ceremony_id,p_device_id,v_command_sha256,
    p_owner_confirmation_sha256,p_expected_key_version,p_expected_device_row_version,
    v_new_row_version,authority_row_version,'staged'::text;
end
$function$;

create function cloud_private.stage_signed_device_rotation_authority_v2(
  p_device_id uuid,p_command_id uuid,p_ceremony_id uuid,p_expected_device_row_version bigint,
  p_expected_key_version integer,p_owner_confirmation_sha256 text,p_idempotency_key text,
  p_command_sha256 text,p_reason_code text
)
returns bigint language plpgsql volatile security definer set search_path=''
as $function$
declare v_binding_id uuid; v_existing cloud_private.device_key_ceremony_owner_authorities%rowtype;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if cloud_private.current_device_id() is distinct from p_device_id
    or p_owner_confirmation_sha256 !~ '^[0-9a-f]{64}$' or p_command_sha256 !~ '^[0-9a-f]{64}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'invalid signed rotation authority' using errcode='22023';
  end if;
  perform 1 from cloud_private.bridge_devices device
  join cloud_private.device_key_versions key on key.device_id=device.id
    and key.key_version=device.current_key_version and key.state='active'
  where device.id=p_device_id and device.status='active'
    and device.row_version=p_expected_device_row_version
    and device.current_key_version=p_expected_key_version for update of device,key;
  if not found then raise exception 'signed rotation target unavailable or stale' using errcode='40001'; end if;
  select binding.id into v_binding_id from cloud_private.pairing_operator_bindings binding
  join cloud_private.pairing_sessions session on session.operator_binding_id=binding.id
  where session.proposed_device_id=p_device_id and session.state='consumed'
    and binding.state='consumed' order by session.consumed_at desc limit 1;
  if v_binding_id is null then raise exception 'device lacks immutable station-pairer binding' using errcode='42501'; end if;
  select authority.* into v_existing from cloud_private.device_key_ceremony_owner_authorities authority
  where authority.command_id=p_command_id or authority.ceremony_id=p_ceremony_id
    or (authority.device_id=p_device_id and authority.idempotency_key=p_idempotency_key) for update;
  if found then
    if v_existing.command_id<>p_command_id or v_existing.ceremony_id<>p_ceremony_id
      or v_existing.command_sha256<>p_command_sha256 or v_existing.device_id<>p_device_id
      or v_existing.expected_device_row_version<>p_expected_device_row_version
      or v_existing.current_key_version<>p_expected_key_version
      or v_existing.owner_confirmation_sha256<>p_owner_confirmation_sha256
      or v_existing.authority_kind<>'signed_active_device' then
      raise exception 'signed rotation authority conflict' using errcode='23505';
    end if;
    return v_existing.row_version;
  end if;
  insert into cloud_private.device_key_ceremony_owner_authorities (
    command_id,operator_binding_id,ceremony_id,device_id,ceremony_kind,authority_kind,
    command_sha256,owner_confirmation_sha256,idempotency_key,expected_device_row_version,
    current_key_version,reason_code,expires_at
  ) values (p_command_id,v_binding_id,p_ceremony_id,p_device_id,'rotate','signed_active_device',
    p_command_sha256,p_owner_confirmation_sha256,p_idempotency_key,p_expected_device_row_version,
    p_expected_key_version,p_reason_code,statement_timestamp()+interval '10 minutes');
  return 1;
end
$function$;

create function cloud_private.admin_create_device_repair_breakglass_v2(
  p_command_id uuid,p_ceremony_id uuid,p_device_id uuid,p_operator_binding_id uuid,
  p_expected_device_row_version bigint,p_expected_key_version integer,
  p_owner_confirmation_sha256 text,p_idempotency_key text,p_reason_code text,p_lifetime_seconds integer
)
returns text language plpgsql volatile security definer set search_path=''
as $function$
declare v_command_sha256 text; v_new_row_version bigint;
  v_existing cloud_private.device_key_ceremony_owner_authorities%rowtype;
begin
  if p_owner_confirmation_sha256 !~ '^[0-9a-f]{64}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$' or p_lifetime_seconds not between 60 and 600 then
    raise exception 'invalid provider-dashboard repair authority' using errcode='22023';
  end if;
  perform 1 from cloud_private.pairing_operator_bindings binding
  join cloud_private.pairing_sessions session on session.operator_binding_id=binding.id
  where binding.id=p_operator_binding_id and binding.state='consumed'
    and session.proposed_device_id=p_device_id and session.state='consumed';
  if not found then raise exception 'break-glass binding is not authoritative for device' using errcode='42501'; end if;
  v_command_sha256:=encode(pg_catalog.sha256(convert_to(cloud_private.canonical_json_text_v2(
    jsonb_build_object('authorityVersion','agng-provider-dashboard-repair-v1','commandId',p_command_id,
      'ceremonyId',p_ceremony_id,'deviceId',p_device_id,'operatorBindingId',p_operator_binding_id,
      'expectedDeviceRowVersion',p_expected_device_row_version,'expectedKeyVersion',p_expected_key_version,
      'ownerConfirmationSha256',p_owner_confirmation_sha256,'idempotencyKey',p_idempotency_key,
      'reasonCode',p_reason_code,'lifetimeSeconds',p_lifetime_seconds)),'UTF8')),'hex');
  select authority.* into v_existing
  from cloud_private.device_key_ceremony_owner_authorities authority
  where authority.command_id=p_command_id or authority.ceremony_id=p_ceremony_id
    or (authority.device_id=p_device_id and authority.idempotency_key=p_idempotency_key)
  order by authority.authorized_at limit 1 for update;
  if found then
    if v_existing.command_id<>p_command_id or v_existing.ceremony_id<>p_ceremony_id
      or v_existing.device_id<>p_device_id or v_existing.operator_binding_id<>p_operator_binding_id
      or v_existing.ceremony_kind<>'re_pair'
      or v_existing.authority_kind<>'provider_dashboard_break_glass'
      or v_existing.command_sha256<>v_command_sha256
      or v_existing.owner_confirmation_sha256<>p_owner_confirmation_sha256
      or v_existing.expected_device_row_version<>p_expected_device_row_version+1
      or v_existing.current_key_version<>p_expected_key_version then
      raise exception 'provider-dashboard repair authority conflict' using errcode='23505';
    end if;
    return v_existing.command_sha256;
  end if;
  perform 1 from cloud_private.bridge_devices device
  join cloud_private.device_key_versions key on key.device_id=device.id
    and key.key_version=device.current_key_version and key.state='active'
  where device.id=p_device_id and device.status='active'
    and device.row_version=p_expected_device_row_version and device.current_key_version=p_expected_key_version
  for update of device,key;
  if not found then raise exception 'break-glass target unavailable or stale' using errcode='40001'; end if;
  update cloud_private.device_key_versions key set state='revoked',revoked_at=statement_timestamp(),
    rotation_evidence_sha256=v_command_sha256
  where key.device_id=p_device_id and key.key_version=p_expected_key_version and key.state='active';
  update cloud_private.bridge_devices device set status='rotating',revoke_reason=p_reason_code
  where device.id=p_device_id returning device.row_version into v_new_row_version;
  insert into cloud_private.device_key_ceremony_owner_authorities (
    command_id,operator_binding_id,ceremony_id,device_id,ceremony_kind,authority_kind,
    command_sha256,owner_confirmation_sha256,idempotency_key,expected_device_row_version,
    current_key_version,reason_code,expires_at
  ) values (p_command_id,p_operator_binding_id,p_ceremony_id,p_device_id,'re_pair',
    'provider_dashboard_break_glass',v_command_sha256,p_owner_confirmation_sha256,p_idempotency_key,
    v_new_row_version,p_expected_key_version,p_reason_code,
    statement_timestamp()+make_interval(secs=>p_lifetime_seconds));
  insert into cloud_private.audit_events(device_id,actor_kind,action,resource_kind,resource_id,reason_code,request_sha256)
  values(p_device_id,'system','device_repair_breakglass_authorized','device',p_device_id,p_reason_code,v_command_sha256);
  return v_command_sha256;
end
$function$;

create function cloud_private.authorize_device_key_ceremony_v2(
  p_authorization_id uuid,p_command_id uuid,p_lifetime_seconds integer
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_subject_sha256 text := cloud_private.current_pairing_subject_sha256();
  v_authority cloud_private.device_key_ceremony_owner_authorities%rowtype;
  v_device cloud_private.bridge_devices%rowtype;
  v_key cloud_private.device_key_versions%rowtype;
  v_existing cloud_private.device_key_ceremony_authorizations%rowtype;
  v_issued_at timestamptz := statement_timestamp();
  v_expires_at timestamptz; v_body jsonb; v_receipt jsonb; v_receipt_sha256 text;
begin
  if v_subject_sha256 is null or p_authorization_id is null or p_command_id is null
    or p_lifetime_seconds not between 60 and 600 then
    raise exception 'invalid device-key ceremony authorization' using errcode = '22023';
  end if;
  select authority.* into v_authority
  from cloud_private.device_key_ceremony_owner_authorities authority
  join cloud_private.pairing_operator_bindings binding
    on binding.id=authority.operator_binding_id and binding.subject_sha256=v_subject_sha256
  where authority.command_id=p_command_id for update of authority,binding;
  if not found then
    raise exception 'device-key ceremony authority unavailable' using errcode = '42501';
  end if;
  -- The command is the durable idempotency identity. A retry may propose a fresh
  -- random authorization UUID after losing the first response; return the exact
  -- persisted receipt rather than turning that random proposal into a conflict.
  select authz.* into v_existing from cloud_private.device_key_ceremony_authorizations authz
  where authz.command_id=p_command_id for update;
  if found then
    if v_existing.operator_binding_id<>v_authority.operator_binding_id
      or v_existing.ceremony_id<>v_authority.ceremony_id
      or v_existing.device_id<>v_authority.device_id
      or v_existing.command_sha256<>v_authority.command_sha256
      or v_existing.owner_confirmation_sha256<>v_authority.owner_confirmation_sha256 then
      raise exception 'device-key ceremony authorization conflict' using errcode = '23505';
    end if;
    return v_existing.receipt_json;
  end if;
  if exists (select 1 from cloud_private.device_key_ceremony_authorizations authz
    where authz.authorization_id=p_authorization_id) then
    raise exception 'device-key ceremony authorization identity conflict' using errcode='23505';
  end if;
  if v_authority.state<>'pending' or v_authority.expires_at<=v_issued_at then
    raise exception 'device-key ceremony authority is stale or consumed' using errcode='42501';
  end if;
  if v_authority.authority_kind='signed_active_device' and not exists (
    select 1 from cloud_private.owner_command_evidence_v2 evidence
    where evidence.command_id=v_authority.command_id and evidence.device_id=v_authority.device_id
      and evidence.command_kind='begin_device_rotation'
      and evidence.command_sha256=v_authority.command_sha256 and evidence.outcome in ('applied','idempotent')
  ) then raise exception 'signed owner rotation command has not completed' using errcode='42501'; end if;
  select device.* into v_device from cloud_private.bridge_devices device
  where device.id=v_authority.device_id for update;
  if not found or v_device.row_version<>v_authority.expected_device_row_version
    or v_device.current_key_version<>v_authority.current_key_version
    or (v_authority.ceremony_kind='rotate' and v_device.status<>'active')
    or (v_authority.ceremony_kind='re_pair' and v_device.status<>'rotating') then
    raise exception 'device-key ceremony target unavailable or stale' using errcode = '40001';
  end if;
  select key.* into strict v_key from cloud_private.device_key_versions key
  where key.device_id=v_authority.device_id and key.key_version=v_authority.current_key_version
    and ((v_authority.ceremony_kind='rotate' and key.state='active')
      or (v_authority.ceremony_kind='re_pair' and key.state='revoked')) for update;
  v_expires_at := least(v_authority.expires_at,v_issued_at+make_interval(secs=>p_lifetime_seconds));
  v_body := jsonb_build_object(
    'receiptVersion','agng-device-key-ceremony-authorization-v1',
    'authorizationId',p_authorization_id,'ceremonyId',v_authority.ceremony_id,
    'commandId',p_command_id,'commandSha256',v_authority.command_sha256,
    'ownerConfirmationSha256',v_authority.owner_confirmation_sha256,
    'ceremonyKind',v_authority.ceremony_kind,'deviceId',v_authority.device_id,
    'expectedDeviceRowVersion',v_authority.expected_device_row_version,
    'currentKeyVersion',v_authority.current_key_version,'nextKeyVersion',v_authority.current_key_version+1,
    'priorPublicKeySha256',v_key.public_key_sha256,'reasonCode',v_authority.reason_code,
    'issuedAt',v_issued_at,'expiresAt',v_expires_at,'authorizationRowVersion',1
  );
  v_receipt_sha256 := encode(pg_catalog.sha256(convert_to(
    cloud_private.canonical_json_text_v2(v_body),'UTF8')),'hex');
  v_receipt := v_body || jsonb_build_object('receiptSha256',v_receipt_sha256);
  insert into cloud_private.device_key_ceremony_authorizations (
    authorization_id,operator_binding_id,ceremony_id,command_id,command_sha256,
    owner_confirmation_sha256,ceremony_kind,device_id,expected_device_row_version,
    current_key_version,next_key_version,prior_public_key_sha256,reason_code,
    receipt_json,receipt_sha256,issued_at,expires_at
  ) values (
    p_authorization_id,v_authority.operator_binding_id,v_authority.ceremony_id,p_command_id,v_authority.command_sha256,
    v_authority.owner_confirmation_sha256,v_authority.ceremony_kind,v_authority.device_id,v_authority.expected_device_row_version,
    v_authority.current_key_version,v_authority.current_key_version+1,v_key.public_key_sha256,v_authority.reason_code,
    v_receipt,v_receipt_sha256,v_issued_at,v_expires_at
  );
  update cloud_private.device_key_ceremony_owner_authorities set state='consumed',
    consumed_at=v_issued_at,consumed_authorization_id=p_authorization_id where command_id=p_command_id;
  insert into cloud_private.audit_events (
    device_id,actor_kind,action,resource_kind,resource_id,reason_code,request_sha256
  ) values (
    v_authority.device_id,'identity_event','device_key_ceremony_authorized','device',v_authority.device_id,
    v_authority.reason_code,v_authority.command_sha256
  );
  return v_receipt;
end
$function$;

create function cloud_private.lock_device_key_ceremony_authorization_v2(
  p_authorization_id uuid, p_receipt_sha256 text
)
returns table (receipt_json jsonb, current_public_key bytea)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_subject_sha256 text:=cloud_private.current_pairing_subject_sha256();
begin
  return query select authz.receipt_json,key.public_key
  from cloud_private.device_key_ceremony_authorizations authz
  join cloud_private.pairing_operator_bindings binding
    on binding.id=authz.operator_binding_id and binding.subject_sha256=v_subject_sha256
  join cloud_private.device_key_versions key on key.device_id=authz.device_id
    and key.key_version=authz.current_key_version
    and ((authz.ceremony_kind='rotate' and key.state='active')
      or (authz.ceremony_kind='re_pair' and key.state='revoked'))
  where authz.authorization_id=p_authorization_id
    and authz.receipt_sha256=p_receipt_sha256
    and authz.state='authorized' and authz.expires_at>statement_timestamp()
  for update of authz,key;
  if not found then
    raise exception 'device-key ceremony authorization unavailable' using errcode = '42501';
  end if;
end
$function$;

create function cloud_private.create_device_key_ceremony_session_v2(
  p_authorization_id uuid,p_receipt_sha256 text,p_ceremony_id uuid,p_operation_id uuid,
  p_device_id uuid,p_ceremony_kind text,p_current_key_version integer,p_next_key_version integer,
  p_prior_public_key_sha256 text,p_new_public_key bytea,p_new_public_key_sha256 text,
  p_code_sha256 text,p_build_identity text,p_prior_key_signature_sha256 text,p_expires_at timestamptz
)
returns uuid language plpgsql volatile security definer set search_path = ''
as $function$
declare v_subject_sha256 text:=cloud_private.current_pairing_subject_sha256();
  v_authorization cloud_private.device_key_ceremony_authorizations%rowtype;
  v_existing cloud_private.device_key_ceremony_sessions%rowtype;
begin
  select authz.* into v_authorization
  from cloud_private.device_key_ceremony_authorizations authz
  join cloud_private.pairing_operator_bindings binding
    on binding.id=authz.operator_binding_id and binding.subject_sha256=v_subject_sha256
  where authz.authorization_id=p_authorization_id for update of authz;
  if not found or v_authorization.state<>'authorized'
    or v_authorization.expires_at<=statement_timestamp()
    or v_authorization.receipt_sha256<>p_receipt_sha256
    or v_authorization.ceremony_id<>p_ceremony_id
    or v_authorization.device_id<>p_device_id
    or v_authorization.ceremony_kind<>p_ceremony_kind
    or v_authorization.current_key_version<>p_current_key_version
    or v_authorization.next_key_version<>p_next_key_version
    or v_authorization.prior_public_key_sha256<>p_prior_public_key_sha256
    or p_expires_at>v_authorization.expires_at or p_expires_at<=statement_timestamp()
    or octet_length(p_new_public_key)<>32
    or encode(pg_catalog.sha256(p_new_public_key),'hex')<>p_new_public_key_sha256
    or p_new_public_key_sha256=p_prior_public_key_sha256
    or p_code_sha256 !~ '^[0-9a-f]{64}$'
    or (p_ceremony_kind='rotate')<>(p_prior_key_signature_sha256 is not null) then
    raise exception 'device-key ceremony session binding mismatch' using errcode = '42501';
  end if;
  select session.* into v_existing from cloud_private.device_key_ceremony_sessions session
  where session.ceremony_id=p_ceremony_id or session.authorization_id=p_authorization_id
    or session.operation_id=p_operation_id for update;
  if found then
    if v_existing.authorization_id<>p_authorization_id or v_existing.operation_id<>p_operation_id
      or v_existing.ceremony_id<>p_ceremony_id or v_existing.device_id<>p_device_id
      or v_existing.ceremony_kind<>p_ceremony_kind
      or v_existing.current_key_version<>p_current_key_version
      or v_existing.next_key_version<>p_next_key_version
      or v_existing.prior_public_key_sha256<>p_prior_public_key_sha256
      or v_existing.new_public_key<>p_new_public_key
      or v_existing.new_public_key_sha256<>p_new_public_key_sha256
      or v_existing.code_sha256<>p_code_sha256
      or v_existing.build_identity<>p_build_identity
      or v_existing.prior_key_signature_sha256 is distinct from p_prior_key_signature_sha256
      or v_existing.expires_at<>p_expires_at then
      raise exception 'device-key ceremony session conflict' using errcode = '23505';
    end if;
    return v_existing.ceremony_id;
  end if;
  insert into cloud_private.device_key_ceremony_sessions (
    ceremony_id,authorization_id,operator_binding_id,operation_id,device_id,ceremony_kind,
    current_key_version,next_key_version,prior_public_key_sha256,new_public_key,
    new_public_key_sha256,code_sha256,build_identity,prior_key_signature_sha256,expires_at
  ) values (
    p_ceremony_id,p_authorization_id,v_authorization.operator_binding_id,p_operation_id,p_device_id,
    p_ceremony_kind,p_current_key_version,p_next_key_version,p_prior_public_key_sha256,
    p_new_public_key,p_new_public_key_sha256,p_code_sha256,p_build_identity,
    p_prior_key_signature_sha256,p_expires_at
  );
  if p_ceremony_kind='rotate' then
    update cloud_private.bridge_devices device set status='rotating'
    where device.id=p_device_id and device.row_version=v_authorization.expected_device_row_version;
    if not found then raise exception 'device changed during ceremony staging' using errcode='40001'; end if;
  else
    perform 1 from cloud_private.bridge_devices device where device.id=p_device_id
      and device.row_version=v_authorization.expected_device_row_version and device.status='rotating';
    if not found then raise exception 'repair target changed during ceremony staging' using errcode='40001'; end if;
  end if;
  return p_ceremony_id;
end
$function$;

create function cloud_private.issue_device_key_ceremony_challenge_v2(
  p_ceremony_id uuid,p_challenge_id uuid,p_challenge_value text,p_code_sha256 text,
  p_challenge_sha256 text,p_request_sha256 text,p_expires_at timestamptz
)
returns table (
  challenge_id uuid,challenge_value text,challenge_sha256 text,
  issued_at timestamptz,expires_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_subject_sha256 text:=cloud_private.current_pairing_subject_sha256();
  v_session cloud_private.device_key_ceremony_sessions%rowtype;
  v_existing cloud_private.device_key_ceremony_challenges%rowtype;
  v_candidate_sha256 text;
begin
  select session.* into v_session from cloud_private.device_key_ceremony_sessions session
  join cloud_private.pairing_operator_bindings binding
    on binding.id=session.operator_binding_id and binding.subject_sha256=v_subject_sha256
  where session.ceremony_id=p_ceremony_id for update of session;
  if not found or v_session.code_sha256<>p_code_sha256
    or p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'device-key ceremony challenge denied' using errcode='42501';
  end if;
  select challenge.* into v_existing from cloud_private.device_key_ceremony_challenges challenge
  where challenge.ceremony_id=p_ceremony_id and challenge.request_sha256=p_request_sha256
  for update;
  if found then
    if v_existing.consumed_at is not null
      or v_existing.expires_at<=statement_timestamp()
      or v_session.expires_at<=statement_timestamp()
      or v_session.state<>'challenged' then
      raise exception 'device-key ceremony challenge is terminal; restart ceremony'
        using errcode='42501';
    end if;
    return query select v_existing.challenge_id,v_existing.challenge_value,
      v_existing.challenge_sha256,v_existing.issued_at,v_existing.expires_at;
    return;
  end if;
  if v_session.state not in ('pending','challenged')
    or v_session.expires_at<=statement_timestamp()
    or p_challenge_id is null
    or char_length(p_challenge_value) not between 22 and 128
    or p_challenge_value !~ '^[A-Za-z0-9_-]+$'
    or p_challenge_sha256 !~ '^[0-9a-f]{64}$'
    or p_expires_at>v_session.expires_at or p_expires_at<=statement_timestamp() then
    raise exception 'device-key ceremony challenge denied' using errcode='42501';
  end if;
  v_candidate_sha256:=encode(pg_catalog.sha256(pg_catalog.decode(
    pg_catalog.translate(p_challenge_value,'-_','+/') ||
      pg_catalog.repeat('=',(4-char_length(p_challenge_value)%4)%4),
    'base64')),'hex');
  if v_candidate_sha256<>p_challenge_sha256 then
    raise exception 'device-key ceremony challenge checksum mismatch' using errcode='22023';
  end if;
  update cloud_private.device_key_ceremony_challenges set consumed_at=statement_timestamp()
  where ceremony_id=p_ceremony_id and consumed_at is null;
  insert into cloud_private.device_key_ceremony_challenges (
    challenge_id,ceremony_id,challenge_value,challenge_sha256,request_sha256,expires_at
  ) values (
    p_challenge_id,p_ceremony_id,p_challenge_value,p_challenge_sha256,
    p_request_sha256,p_expires_at
  )
  returning device_key_ceremony_challenges.challenge_id,
    device_key_ceremony_challenges.challenge_value,
    device_key_ceremony_challenges.challenge_sha256,
    device_key_ceremony_challenges.issued_at,
    device_key_ceremony_challenges.expires_at
  into challenge_id,challenge_value,challenge_sha256,issued_at,expires_at;
  update cloud_private.device_key_ceremony_sessions set state='challenged'
  where ceremony_id=p_ceremony_id;
  return next;
end
$function$;

create function cloud_private.lock_device_key_ceremony_proof_v2(
  p_ceremony_id uuid,p_challenge_id uuid,p_code_sha256 text
)
returns table (
  receipt_json jsonb,new_public_key bytea,challenge_value text,
  challenge_sha256 text,proof_sha256 text,proof_request_sha256 text,
  ceremony_state text,current_device_row_version bigint
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_subject_sha256 text:=cloud_private.current_pairing_subject_sha256();
begin
  return query select authz.receipt_json,session.new_public_key,
    challenge.challenge_value,challenge.challenge_sha256,challenge.proof_sha256,
    challenge.proof_request_sha256,session.state,device.row_version
  from cloud_private.device_key_ceremony_sessions session
  join cloud_private.device_key_ceremony_authorizations authz
    on authz.authorization_id=session.authorization_id
  join cloud_private.pairing_operator_bindings binding
    on binding.id=session.operator_binding_id and binding.subject_sha256=v_subject_sha256
      and binding.state='consumed'
  join cloud_private.pairing_sessions initial_pairing
    on initial_pairing.operator_binding_id=binding.id
      and initial_pairing.proposed_device_id=session.device_id
      and initial_pairing.state='consumed'
  join cloud_private.device_key_ceremony_challenges challenge
    on challenge.ceremony_id=session.ceremony_id and challenge.challenge_id=p_challenge_id
  join cloud_private.bridge_devices device on device.id=session.device_id
  where session.ceremony_id=p_ceremony_id and session.code_sha256=p_code_sha256
    and (
      (session.state='challenged' and authz.state='authorized'
        and session.expires_at>statement_timestamp()
        and challenge.consumed_at is null and challenge.expires_at>statement_timestamp()
        and device.status='rotating'
        and device.current_key_version=session.current_key_version
        and device.public_key_sha256=session.prior_public_key_sha256
        and device.row_version=authz.expected_device_row_version+
          case when session.ceremony_kind='rotate' then 1 else 0 end)
      or
      (session.state='consumed' and authz.state='consumed'
        and challenge.consumed_at is not null and challenge.proof_sha256 is not null
        and challenge.proof_request_sha256 is not null
        and device.status='active'
        and device.current_key_version=session.next_key_version
        and device.public_key_sha256=session.new_public_key_sha256
        and device.row_version=authz.expected_device_row_version+
          case when session.ceremony_kind='rotate' then 2 else 1 end)
    )
  for update of session,authz,challenge,device;
  if not found then raise exception 'device-key ceremony proof unavailable' using errcode='42501'; end if;
end
$function$;

create function cloud_private.consume_verified_device_key_ceremony_v2(
  p_ceremony_id uuid,p_challenge_id uuid,p_code_sha256 text,p_challenge_sha256 text,
  p_proof_sha256 text,p_request_sha256 text
)
returns table (
  authorization_id uuid,authorization_receipt_sha256 text,operation_id uuid,
  ceremony_kind text,device_id uuid,prior_key_version integer,active_key_version integer,
  prior_public_key_sha256 text,active_public_key_sha256 text,
  owner_confirmation_sha256 text,expected_device_row_version bigint,
  device_row_version bigint,activated_at timestamptz,outcome text
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_subject_sha256 text:=cloud_private.current_pairing_subject_sha256();
  v_session cloud_private.device_key_ceremony_sessions%rowtype;
  v_authorization cloud_private.device_key_ceremony_authorizations%rowtype;
  v_challenge cloud_private.device_key_ceremony_challenges%rowtype;
  v_device cloud_private.bridge_devices%rowtype; v_activated_at timestamptz:=statement_timestamp();
  v_expected_current_row_version bigint; v_expected_final_row_version bigint;
begin
  select session.* into v_session from cloud_private.device_key_ceremony_sessions session
  join cloud_private.pairing_operator_bindings binding
    on binding.id=session.operator_binding_id and binding.subject_sha256=v_subject_sha256
      and binding.state='consumed'
  join cloud_private.pairing_sessions initial_pairing
    on initial_pairing.operator_binding_id=binding.id
      and initial_pairing.proposed_device_id=session.device_id
      and initial_pairing.state='consumed'
  where session.ceremony_id=p_ceremony_id for update of session;
  if not found then raise exception 'device-key ceremony proof denied' using errcode='42501'; end if;
  select authz.* into strict v_authorization
  from cloud_private.device_key_ceremony_authorizations authz
  where authz.authorization_id=v_session.authorization_id for update;
  select challenge.* into strict v_challenge from cloud_private.device_key_ceremony_challenges challenge
  where challenge.challenge_id=p_challenge_id and challenge.ceremony_id=p_ceremony_id for update;
  if p_proof_sha256 !~ '^[0-9a-f]{64}$' or p_request_sha256 !~ '^[0-9a-f]{64}$'
    or v_session.code_sha256<>p_code_sha256
    or v_challenge.challenge_sha256<>p_challenge_sha256 then
    raise exception 'device-key ceremony proof binding mismatch' using errcode='42501';
  end if;
  v_expected_current_row_version:=v_authorization.expected_device_row_version+
    case when v_session.ceremony_kind='rotate' then 1 else 0 end;
  v_expected_final_row_version:=v_authorization.expected_device_row_version+
    case when v_session.ceremony_kind='rotate' then 2 else 1 end;
  select device.* into strict v_device from cloud_private.bridge_devices device
  where device.id=v_session.device_id for update;
  if v_session.state='consumed' and v_authorization.state='consumed'
    and v_challenge.consumed_at is not null
    and v_challenge.proof_sha256=p_proof_sha256
    and v_challenge.proof_request_sha256=p_request_sha256 then
    if v_device.status<>'active'
      or v_device.current_key_version<>v_session.next_key_version
      or v_device.public_key_sha256<>v_session.new_public_key_sha256
      or v_device.row_version<>v_expected_final_row_version
      or not exists (
        select 1 from cloud_private.device_key_versions key
        where key.device_id=v_session.device_id and key.key_version=v_session.next_key_version
          and key.public_key_sha256=v_session.new_public_key_sha256 and key.state='active'
      )
      or not exists (
        select 1 from cloud_private.device_key_versions key
        where key.device_id=v_session.device_id and key.key_version=v_session.current_key_version
          and key.public_key_sha256=v_session.prior_public_key_sha256
          and key.state=case when v_session.ceremony_kind='rotate' then 'retired' else 'revoked' end
      ) then
      raise exception 'device-key ceremony final replay state changed' using errcode='40001';
    end if;
    return query select v_authorization.authorization_id,v_authorization.receipt_sha256,
      v_session.operation_id,v_session.ceremony_kind,v_session.device_id,
      v_session.current_key_version,v_session.next_key_version,v_session.prior_public_key_sha256,
      v_session.new_public_key_sha256,v_authorization.owner_confirmation_sha256,
      v_authorization.expected_device_row_version,v_device.row_version,
      v_session.consumed_at,'idempotent'::text;
    return;
  end if;
  if v_session.state<>'challenged' or v_authorization.state<>'authorized'
    or v_session.expires_at<=statement_timestamp()
    or v_challenge.consumed_at is not null or v_challenge.expires_at<=statement_timestamp() then
    raise exception 'device-key ceremony proof denied' using errcode='42501';
  end if;
  if v_device.current_key_version<>v_session.current_key_version
    or v_device.public_key_sha256<>v_session.prior_public_key_sha256
    or v_device.status<>'rotating'
    or v_device.row_version<>v_expected_current_row_version then
    raise exception 'device changed during key ceremony' using errcode='40001';
  end if;
  if v_session.ceremony_kind='rotate' then
    update cloud_private.device_key_versions key set state='retired',retired_at=v_activated_at,
      rotation_evidence_sha256=p_proof_sha256
    where key.device_id=v_session.device_id and key.key_version=v_session.current_key_version
      and key.state='active';
    if not found then raise exception 'prior device key is no longer active' using errcode='40001'; end if;
  else
    perform 1 from cloud_private.device_key_versions key
    where key.device_id=v_session.device_id and key.key_version=v_session.current_key_version
      and key.state='revoked' for update;
    if not found then raise exception 'break-glass prior key is not revoked' using errcode='40001'; end if;
  end if;
  insert into cloud_private.device_key_versions (
    device_id,key_version,public_key,public_key_sha256,state,activated_at,rotation_evidence_sha256
  ) values (
    v_session.device_id,v_session.next_key_version,v_session.new_public_key,
    v_session.new_public_key_sha256,'active',v_activated_at,p_proof_sha256
  );
  update cloud_private.bridge_devices device set
    public_key=v_session.new_public_key,public_key_sha256=v_session.new_public_key_sha256,
    current_key_version=v_session.next_key_version,status='active',revoked_at=null,revoke_reason=null
  where device.id=v_session.device_id and device.row_version=v_expected_current_row_version
  returning device.* into v_device;
  if not found or v_device.row_version<>v_expected_final_row_version then
    raise exception 'device changed during key activation' using errcode='40001';
  end if;
  update cloud_private.device_key_ceremony_challenges set
    proof_sha256=p_proof_sha256,proof_request_sha256=p_request_sha256,consumed_at=v_activated_at
  where challenge_id=p_challenge_id and consumed_at is null;
  if not found then raise exception 'device-key challenge was already consumed' using errcode='40001'; end if;
  update cloud_private.device_key_ceremony_sessions set
    state='consumed',consumed_at=v_activated_at where ceremony_id=p_ceremony_id;
  update cloud_private.device_key_ceremony_authorizations authz set
    state='consumed',consumed_at=v_activated_at
  where authz.authorization_id=v_session.authorization_id;
  insert into cloud_private.audit_events (
    device_id,actor_kind,action,resource_kind,resource_id,request_sha256
  ) values (
    v_session.device_id,'identity_event','device_key_ceremony_consumed','device',
    v_session.device_id,p_request_sha256
  );
  return query select v_authorization.authorization_id,v_authorization.receipt_sha256,
    v_session.operation_id,v_session.ceremony_kind,v_session.device_id,
    v_session.current_key_version,v_session.next_key_version,v_session.prior_public_key_sha256,
    v_session.new_public_key_sha256,v_authorization.owner_confirmation_sha256,
    v_authorization.expected_device_row_version,v_device.row_version,
    v_activated_at,'activated'::text;
end
$function$;

create function cloud_private.lookup_device_key_ceremony_confirmation_v2(
  p_authorization_id uuid,p_authorization_receipt_sha256 text,p_ceremony_id uuid,
  p_operation_id uuid,p_command_id uuid,p_command_sha256 text,p_ceremony_kind text,
  p_device_id uuid,p_current_key_version integer,p_next_key_version integer,
  p_prior_public_key_sha256 text,p_new_public_key_sha256 text,
  p_owner_confirmation_sha256 text,p_expected_device_row_version bigint,
  p_challenge_id uuid,p_challenge_sha256 text,p_proof_sha256 text
)
returns table (
  authorization_id uuid,authorization_receipt_sha256 text,operation_id uuid,
  ceremony_kind text,device_id uuid,prior_key_version integer,active_key_version integer,
  prior_public_key_sha256 text,active_public_key_sha256 text,
  owner_confirmation_sha256 text,expected_device_row_version bigint,
  device_row_version bigint,activated_at timestamptz
)
language plpgsql stable security definer set search_path=''
as $function$
declare v_subject_sha256 text:=cloud_private.current_pairing_subject_sha256();
begin
  return query select authz.authorization_id,authz.receipt_sha256,session.operation_id,
    session.ceremony_kind,session.device_id,session.current_key_version,session.next_key_version,
    session.prior_public_key_sha256,session.new_public_key_sha256,
    authz.owner_confirmation_sha256,authz.expected_device_row_version,
    device.row_version,session.consumed_at
  from cloud_private.device_key_ceremony_sessions session
  join cloud_private.device_key_ceremony_authorizations authz
    on authz.authorization_id=session.authorization_id
  join cloud_private.device_key_ceremony_challenges challenge
    on challenge.ceremony_id=session.ceremony_id
  join cloud_private.pairing_operator_bindings binding
    on binding.id=session.operator_binding_id and binding.subject_sha256=v_subject_sha256
      and binding.state='consumed'
  join cloud_private.pairing_sessions initial_pairing
    on initial_pairing.operator_binding_id=binding.id
      and initial_pairing.proposed_device_id=session.device_id
      and initial_pairing.state='consumed'
  join cloud_private.bridge_devices device on device.id=session.device_id
  join cloud_private.device_key_versions active_key
    on active_key.device_id=session.device_id
      and active_key.key_version=session.next_key_version
      and active_key.public_key_sha256=session.new_public_key_sha256
      and active_key.state='active'
  join cloud_private.device_key_versions prior_key
    on prior_key.device_id=session.device_id
      and prior_key.key_version=session.current_key_version
      and prior_key.public_key_sha256=session.prior_public_key_sha256
      and prior_key.state=case when session.ceremony_kind='rotate' then 'retired' else 'revoked' end
  where session.state='consumed' and authz.state='consumed'
    and challenge.consumed_at is not null and challenge.proof_sha256=p_proof_sha256
    and challenge.proof_request_sha256 is not null
    and authz.authorization_id=p_authorization_id
    and authz.receipt_sha256=p_authorization_receipt_sha256
    and encode(pg_catalog.sha256(convert_to(
      cloud_private.canonical_json_text_v2(authz.receipt_json-'receiptSha256'),'UTF8'
    )),'hex')=authz.receipt_sha256
    and session.ceremony_id=p_ceremony_id and session.operation_id=p_operation_id
    and authz.command_id=p_command_id and authz.command_sha256=p_command_sha256
    and session.ceremony_kind=p_ceremony_kind and session.device_id=p_device_id
    and session.current_key_version=p_current_key_version
    and session.next_key_version=p_next_key_version
    and session.prior_public_key_sha256=p_prior_public_key_sha256
    and session.new_public_key_sha256=p_new_public_key_sha256
    and authz.owner_confirmation_sha256=p_owner_confirmation_sha256
    and authz.expected_device_row_version=p_expected_device_row_version
    and challenge.challenge_id=p_challenge_id
    and challenge.challenge_sha256=p_challenge_sha256
    and device.status='active' and device.current_key_version=session.next_key_version
    and device.public_key_sha256=session.new_public_key_sha256
    and device.row_version=authz.expected_device_row_version+
      case when session.ceremony_kind='rotate' then 2 else 1 end;
end
$function$;

create function cloud_private.admin_prepare_member_export_v2(
  p_device_id uuid, p_operation_id uuid, p_command_id uuid, p_member_id uuid,
  p_expected_member_row_version bigint, p_reason_code text,
  p_idempotency_key text, p_request_sha256 text, p_command_sha256 text
)
returns table (
  result jsonb, document_text text, prepared_at timestamptz,
  write_not_after timestamptz, row_version bigint
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_existing cloud_private.owner_export_preparations%rowtype;
  v_member cloud_control.members%rowtype;
  v_export_id uuid := gen_random_uuid();
  v_prepared_at timestamptz := statement_timestamp();
  v_write_not_after timestamptz := statement_timestamp() + interval '120 seconds';
  v_document jsonb; v_document_text text; v_document_sha256 text;
  v_document_bytes bigint; v_record_count integer; v_object_key text;
  v_uploads jsonb; v_jobs jsonb; v_artifacts jsonb; v_memories jsonb; v_audit jsonb;
  v_body jsonb; v_result jsonb; v_result_sha256 text;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_operation_id is null or p_command_id is null or p_member_id is null
    or p_expected_member_row_version < 1
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 !~ '^[0-9a-f]{64}$'
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid member export preparation' using errcode = '22023';
  end if;
  select export.* into v_existing from cloud_private.owner_export_preparations export
  where export.device_id = p_device_id and (
    export.operation_id = p_operation_id or export.command_id = p_command_id
    or export.idempotency_key = p_idempotency_key
  ) order by export.prepared_at limit 1 for update;
  if found then
    if v_existing.operation_id <> p_operation_id or v_existing.command_id <> p_command_id
      or v_existing.member_id <> p_member_id
      or v_existing.expected_member_row_version <> p_expected_member_row_version
      or v_existing.idempotency_key <> p_idempotency_key
      or v_existing.request_sha256 <> p_request_sha256
      or v_existing.command_sha256 <> p_command_sha256 then
      raise exception 'member export idempotency conflict' using errcode = '23505';
    end if;
    select request.result_json into strict v_result
    from cloud_private.owner_action_requests_v2 request where request.id = p_command_id;
    return query select v_result,
      cloud_private.canonical_json_text_v2(v_existing.document_json),
      v_existing.prepared_at, v_existing.write_not_after, v_existing.row_version;
    return;
  end if;
  select member.* into v_member from cloud_control.members member
  where member.id = p_member_id for update;
  if not found or v_member.row_version <> p_expected_member_row_version then
    raise exception 'member export target unavailable or stale' using errcode = '40001';
  end if;

  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_uploads from (
    select row_number() over (order by upload.created_at, upload.id) ordinal,
      jsonb_build_object('uploadId',upload.id,'displayName',upload.original_display_name,
        'declaredMediaType',upload.declared_media_type,'detectedMediaType',upload.detected_media_type,
        'declaredBytes',upload.declared_bytes,'actualBytes',upload.actual_bytes,
        'sha256',upload.sha256,'state',upload.state,'createdAt',upload.created_at,
        'retentionExpiresAt',upload.retention_expires_at) value
    from cloud_control.uploads upload where upload.member_id = p_member_id
    order by upload.created_at, upload.id limit 1000
  ) item;
  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_jobs from (
    select row_number() over (order by job.created_at, job.id) ordinal,
      jsonb_build_object('jobId',job.id,'requestKind',job.request_kind,'status',job.status,
        'request',payload.payload,'createdAt',job.created_at,'updatedAt',job.updated_at,
        'expiresAt',job.expires_at,'rowVersion',job.row_version) value
    from cloud_control.jobs job left join cloud_private.job_payloads payload
      on payload.job_id = job.id and payload.member_id = job.member_id
    where job.member_id = p_member_id order by job.created_at, job.id limit 1000
  ) item;
  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_artifacts from (
    select row_number() over (order by artifact.created_at, artifact.id) ordinal,
      jsonb_build_object('artifactId',artifact.id,'jobId',artifact.job_id,
        'artifactType',artifact.artifact_type,'sha256',artifact.sha256,
        'bytes',artifact.byte_count,'state',artifact.state,
        'pinned',artifact.pinned_at is not null,'memberSafeDetail',artifact.provenance_summary,
        'createdAt',artifact.created_at,'rowVersion',artifact.row_version) value
    from cloud_control.artifacts artifact where artifact.member_id = p_member_id
    order by artifact.created_at, artifact.id limit 1000
  ) item;
  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_memories from (
    select row_number() over (order by memory.saved_at, memory.id) ordinal,
      jsonb_build_object('memoryId',memory.id,'artifactId',memory.artifact_id,
        'displayName',memory.label,'state',memory.state,'savedAt',memory.saved_at,
        'forgottenAt',memory.forgotten_at,'rowVersion',memory.row_version) value
    from cloud_control.memory_index memory where memory.member_id = p_member_id
    order by memory.saved_at, memory.id limit 1000
  ) item;
  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_audit from (
    select row_number() over (order by audit.created_at, audit.id) ordinal,
      jsonb_build_object('action',audit.action,'resourceKind',audit.resource_kind,
        'resourceId',audit.resource_id,'reasonCode',audit.reason_code,
        'createdAt',audit.created_at) value
    from cloud_private.audit_events audit where audit.member_id = p_member_id
    order by audit.created_at, audit.id limit 1000
  ) item;
  v_record_count := 1 + jsonb_array_length(v_uploads) + jsonb_array_length(v_jobs)
    + jsonb_array_length(v_artifacts) + jsonb_array_length(v_memories)
    + jsonb_array_length(v_audit);
  v_document := jsonb_build_object(
    'documentVersion','agng-member-export-document-v1','exportId',v_export_id,
    'generatedAt',v_prepared_at,'memberId',p_member_id,
    'account',jsonb_build_object('status',v_member.account_status,
      'privacyVersionAccepted',v_member.privacy_version_accepted,
      'termsVersionAccepted',v_member.terms_version_accepted,
      'policyAcceptedAt',v_member.policy_accepted_at,'createdAt',v_member.created_at,
      'updatedAt',v_member.updated_at,'rowVersion',v_member.row_version,
      'profile',(select to_jsonb(profile) - 'member_id' from cloud_control.member_profiles profile
        where profile.member_id = p_member_id),
      'settings',(select to_jsonb(settings) - 'member_id' from cloud_control.member_settings settings
        where settings.member_id = p_member_id),
      'identitySubjectSha256',(select identity.subject_sha256 from cloud_private.identity_mappings identity
        where identity.member_id = p_member_id)),
    'uploads',v_uploads,'jobs',v_jobs,'artifacts',v_artifacts,
    'memories',v_memories,'auditEvents',v_audit
  );
  v_document_text := cloud_private.canonical_json_text_v2(v_document);
  v_document_bytes := octet_length(v_document_text);
  if v_record_count > 10000 or v_document_bytes not between 1 and 2097152 then
    raise exception 'member export exceeds bounded document limit' using errcode = '54000';
  end if;
  v_document_sha256 := encode(pg_catalog.sha256(convert_to(v_document_text,'UTF8')),'hex');
  v_object_key := p_member_id::text || '/exports/' || v_export_id::text || '.json';
  v_body := jsonb_build_object(
    'resultVersion','agng-owner-action-result-v1','commandId',p_command_id,
    'actionKind','export_member_data','memberId',p_member_id,'exportId',v_export_id,
    'state','prepared','opaqueObjectKey',v_object_key,'mediaType','application/json',
    'documentSha256',v_document_sha256,'documentBytes',v_document_bytes,
    'recordCount',v_record_count,'writeNotAfter',v_write_not_after,
    'rowVersion',1,'completedAt',v_prepared_at
  );
  v_result_sha256 := encode(pg_catalog.sha256(convert_to(
    cloud_private.canonical_json_text_v2(v_body),'UTF8')),'hex');
  v_result := v_body || jsonb_build_object('resultSha256',v_result_sha256);
  insert into cloud_private.owner_export_preparations (
    export_id,operation_id,command_id,device_id,member_id,idempotency_key,
    request_sha256,command_sha256,expected_member_row_version,storage_object_key,
    content_type,document_json,document_sha256,document_bytes,record_count,
    prepared_at,write_not_after
  ) values (
    v_export_id,p_operation_id,p_command_id,p_device_id,p_member_id,p_idempotency_key,
    p_request_sha256,p_command_sha256,p_expected_member_row_version,v_object_key,
    'application/json',v_document,v_document_sha256,v_document_bytes,v_record_count,
    v_prepared_at,v_write_not_after
  );
  insert into cloud_private.owner_action_requests_v2 (
    id,device_id,action_kind,target_kind,target_id,expected_target_row_version,
    idempotency_key,command_sha256,state,result_json,result_sha256,completed_at
  ) values (
    p_command_id,p_device_id,'export_member_data','member',p_member_id,
    p_expected_member_row_version,p_idempotency_key,p_command_sha256,'applied',
    v_result,v_result_sha256,v_prepared_at
  );
  insert into cloud_private.audit_events (
    member_id,device_id,actor_kind,action,resource_kind,resource_id,reason_code,request_sha256
  ) values (
    p_member_id,p_device_id,'owner_device','export_member_data_prepared','member',
    p_member_id,p_reason_code,p_command_sha256
  );
  return query select v_result,v_document_text,v_prepared_at,v_write_not_after,1::bigint;
end
$function$;

create function cloud_private.finalize_owner_member_export_v2(
  p_device_id uuid, p_operation_id uuid, p_idempotency_key text,
  p_request_sha256 text, p_export_id uuid, p_observed_object_key text,
  p_observed_content_type text, p_observed_bytes bigint, p_observed_sha256 text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_export cloud_private.owner_export_preparations%rowtype;
  v_body jsonb; v_result jsonb; v_result_sha256 text; v_completed_at timestamptz;
begin
  perform cloud_private.assert_active_device(p_device_id);
  select export.* into v_export from cloud_private.owner_export_preparations export
  where export.export_id = p_export_id for update;
  if not found or v_export.device_id <> p_device_id
    or v_export.operation_id <> p_operation_id
    or v_export.idempotency_key <> p_idempotency_key
    or v_export.request_sha256 <> p_request_sha256
    or v_export.storage_object_key <> p_observed_object_key
    or v_export.content_type <> p_observed_content_type
    or v_export.document_bytes <> p_observed_bytes
    or v_export.document_sha256 <> p_observed_sha256 then
    raise exception 'owner export finalization conflict' using errcode = '23505';
  end if;
  if v_export.state = 'finalized' then
    select request.result_json into strict v_result from cloud_private.owner_action_requests_v2 request
    where request.id = v_export.command_id;
    return v_result;
  end if;
  if v_export.state <> 'prepared' then
    raise exception 'owner export is not finalizable' using errcode = '40001';
  end if;
  v_completed_at := statement_timestamp();
  update cloud_private.owner_export_preparations export set
    state='finalized',finalized_at=v_completed_at
  where export.export_id=p_export_id returning export.* into v_export;
  v_body := jsonb_build_object(
    'resultVersion','agng-owner-action-result-v1','commandId',v_export.command_id,
    'actionKind','export_member_data','memberId',v_export.member_id,
    'exportId',v_export.export_id,'state','finalized',
    'opaqueObjectKey',v_export.storage_object_key,'mediaType',v_export.content_type,
    'documentSha256',v_export.document_sha256,'documentBytes',v_export.document_bytes,
    'recordCount',v_export.record_count,'writeNotAfter',v_export.write_not_after,
    'rowVersion',v_export.row_version,'completedAt',v_completed_at
  );
  v_result_sha256 := encode(pg_catalog.sha256(convert_to(
    cloud_private.canonical_json_text_v2(v_body),'UTF8')),'hex');
  v_result := v_body || jsonb_build_object('resultSha256',v_result_sha256);
  update cloud_private.owner_action_requests_v2 request set
    result_json=v_result,result_sha256=v_result_sha256,completed_at=v_completed_at
  where request.id=v_export.command_id;
  insert into cloud_private.audit_events (
    member_id,device_id,actor_kind,action,resource_kind,resource_id,request_sha256
  ) values (
    v_export.member_id,p_device_id,'owner_device','export_member_data_finalized',
    'member',v_export.member_id,v_export.command_sha256
  );
  return v_result;
end
$function$;

-- Export documents contain member PII and must never cross the paired-device gateway. The
-- original bridge-side prepare/finalize routines above are removed and replaced by a dedicated,
-- least-privilege scheduled runtime that can only claim, write, and settle bounded exports.
drop function cloud_private.admin_prepare_member_export_v2(
  uuid,uuid,uuid,uuid,bigint,text,text,text,text
);
drop function cloud_private.finalize_owner_member_export_v2(
  uuid,uuid,text,text,uuid,text,text,bigint,text
);

create function cloud_private.claim_owner_member_export_v2(
  p_claim_token_sha256 text, p_lifetime_seconds integer
)
returns table (
  claim_id uuid, command_id uuid, export_id uuid, member_id uuid,
  storage_object_key text, content_type text, document_text text,
  document_sha256 text, document_bytes bigint, record_count integer,
  expected_action_row_version bigint, expected_member_row_version bigint,
  attempt integer, expires_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_request cloud_private.owner_action_requests_v2%rowtype;
  v_export cloud_private.owner_export_preparations%rowtype;
  v_member cloud_control.members%rowtype;
  v_profile cloud_control.member_profiles%rowtype;
  v_settings cloud_control.member_settings%rowtype;
  v_export_id uuid := gen_random_uuid();
  v_claim_id uuid := gen_random_uuid();
  v_generated_at timestamptz := statement_timestamp();
  v_expires_at timestamptz;
  v_document jsonb; v_document_text text; v_document_sha256 text;
  v_document_bytes bigint; v_record_count integer; v_object_key text;
  v_uploads jsonb; v_jobs jsonb; v_artifacts jsonb; v_memories jsonb;
  v_deletions jsonb; v_audit jsonb;
begin
  if p_claim_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_lifetime_seconds not between 30 and 300 then
    raise exception 'invalid owner export claim' using errcode = '22023';
  end if;
  v_expires_at := statement_timestamp() + make_interval(secs => p_lifetime_seconds);

  update cloud_private.owner_export_preparations export set
    state = 'failed_retryable', claim_id = null, claim_token_sha256 = null,
    claim_expires_at = null, safe_failure_code = 'claim_expired'
  where export.state = 'leased' and export.claim_expires_at <= statement_timestamp();

  -- A retry leases the immutable persisted document. It is never regenerated from mutable rows.
  select export.* into v_export
  from cloud_private.owner_export_preparations export
  join cloud_private.owner_action_requests_v2 request on request.id = export.command_id
  join cloud_control.members member on member.id = export.member_id
  where export.state = 'failed_retryable' and export.claim_attempt < 10
    and export.document_json is not null
    and request.action_kind = 'export_member_data'
    and request.state in ('queued','failed_retryable')
    and member.account_status = 'active'
    and not exists (select 1 from cloud_control.deletion_requests deletion
      where deletion.member_id = member.id and deletion.completed_at is null)
  order by export.prepared_at, export.export_id
  limit 1 for update of export skip locked;
  if found then
    select request.* into strict v_request from cloud_private.owner_action_requests_v2 request
    where request.id=v_export.command_id and request.state in ('queued','failed_retryable')
    for update;
    update cloud_private.owner_action_requests_v2 request set state = 'queued'
    where request.id = v_request.id and request.state = 'failed_retryable'
    returning request.* into v_request;
    if not found then
      select request.* into strict v_request
      from cloud_private.owner_action_requests_v2 request where request.id = v_export.command_id;
    end if;
    update cloud_private.owner_export_preparations export set
      state = 'leased', claim_id = v_claim_id,
      claim_token_sha256 = p_claim_token_sha256,
      claim_attempt = export.claim_attempt + 1,
      claim_expires_at = v_expires_at,
      expected_action_row_version = v_request.row_version,
      safe_failure_code = null, write_not_after = v_expires_at
    where export.export_id = v_export.export_id
    returning export.* into v_export;
    return query select v_export.claim_id, v_export.command_id, v_export.export_id,
      v_export.member_id, v_export.storage_object_key, v_export.content_type,
      cloud_private.canonical_json_text_v2(v_export.document_json),
      v_export.document_sha256, v_export.document_bytes, v_export.record_count,
      v_export.expected_action_row_version, v_export.expected_member_row_version,
      v_export.claim_attempt, v_export.claim_expires_at;
    return;
  end if;

  select request.* into v_request
  from cloud_private.owner_action_requests_v2 request
  join cloud_control.members member on member.id = request.target_id
  where request.action_kind = 'export_member_data'
    and request.target_kind = 'member'
    and request.state in ('queued','failed_retryable')
    and request.expected_target_row_version = member.row_version
    and member.account_status = 'active'
    and not exists (select 1 from cloud_private.owner_export_preparations export
      where export.command_id = request.id)
    and not exists (select 1 from cloud_control.deletion_requests deletion
      where deletion.member_id = member.id and deletion.completed_at is null)
  order by request.created_at, request.id
  limit 1 for update of request skip locked;
  if not found then return; end if;
  select member.* into strict v_member from cloud_control.members member
  where member.id=v_request.target_id and member.account_status='active' for update;

  select profile.* into strict v_profile from cloud_control.member_profiles profile
  where profile.member_id = v_member.id;
  select settings.* into strict v_settings from cloud_control.member_settings settings
  where settings.member_id = v_member.id;

  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_uploads from (
    select row_number() over (order by upload.created_at, upload.id) ordinal,
      jsonb_build_object(
        'uploadId',upload.id,'displayName',upload.original_display_name,
        'declaredMediaType',upload.declared_media_type,
        'detectedMediaType',upload.detected_media_type,
        'declaredBytes',upload.declared_bytes,'actualBytes',upload.actual_bytes,
        'contentSha256',upload.sha256,'state',upload.state,
        'retentionExpiresAt',upload.retention_expires_at,
        'createdAt',upload.created_at,'updatedAt',upload.updated_at,
        'manifest',case when manifest.upload_id is null then null else jsonb_build_object(
          'expectedSha256',manifest.expected_sha256,
          'expectedBytes',manifest.expected_bytes,
          'validationState',manifest.validation_state,
          'validatedAt',manifest.validated_at) end
      ) value
    from cloud_control.uploads upload
    left join cloud_control.upload_manifests manifest on manifest.upload_id = upload.id
      and manifest.member_id = upload.member_id
    where upload.member_id = v_member.id
    order by upload.created_at, upload.id limit 10000
  ) item;
  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_jobs from (
    select row_number() over (order by job.created_at, job.id) ordinal,
      jsonb_build_object(
        'jobId',job.id,'requestKind',job.request_kind,
        'providerBearing',job.provider_bearing,'status',job.status,
        'attemptCount',job.attempt_count,'safeErrorCode',job.safe_error_code,
        'createdAt',job.created_at,'updatedAt',job.updated_at,
        'completedAt',job.completed_at
      ) value
    from cloud_control.jobs job where job.member_id = v_member.id
    order by job.created_at, job.id limit 10000
  ) item;
  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_artifacts from (
    select row_number() over (order by artifact.created_at, artifact.id) ordinal,
      jsonb_build_object(
        'artifactId',artifact.id,'jobId',artifact.job_id,
        'artifactType',artifact.artifact_type,
        'documentSha256',artifact.sha256,'documentBytes',artifact.byte_count,
        'provenanceSummary',artifact.provenance_summary,'state',artifact.state,
        'createdAt',artifact.created_at,'deletedAt',artifact.deleted_at
      ) value
    from cloud_control.artifacts artifact where artifact.member_id = v_member.id
    order by artifact.created_at, artifact.id limit 10000
  ) item;
  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_memories from (
    select row_number() over (order by memory.saved_at, memory.id) ordinal,
      jsonb_build_object(
        'memoryId',memory.id,'artifactId',memory.artifact_id,
        'label',memory.label,'state',memory.state,
        'projectionSha256',memory.projection_sha256,
        'savedAt',memory.saved_at,'forgottenAt',memory.forgotten_at
      ) value
    from cloud_control.memory_index memory where memory.member_id = v_member.id
    order by memory.saved_at, memory.id limit 10000
  ) item;
  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_deletions from (
    select row_number() over (order by deletion.requested_at, deletion.id) ordinal,
      jsonb_build_object(
        'deletionId',deletion.id,'requestKind',deletion.request_kind,
        'cloudState',deletion.cloud_state,'storageState',deletion.storage_state,
        'identityState',deletion.identity_state,'localState',deletion.local_state,
        'requestedAt',deletion.requested_at,'completedAt',deletion.completed_at
      ) value
    from cloud_control.deletion_requests deletion where deletion.member_id = v_member.id
    order by deletion.requested_at, deletion.id limit 1000
  ) item;
  select coalesce(jsonb_agg(item.value order by item.ordinal), '[]'::jsonb)
  into v_audit from (
    select row_number() over (order by audit.created_at, audit.id) ordinal,
      jsonb_build_object(
        'action',audit.action,'resourceKind',audit.resource_kind,
        'resourceId',audit.resource_id,'reasonCode',audit.reason_code,
        'occurredAt',audit.created_at
      ) value
    from cloud_private.audit_events audit where audit.member_id = v_member.id
    order by audit.created_at, audit.id limit 10000
  ) item;

  v_document := jsonb_build_object(
    'exportVersion','agng-member-export-v1','exportId',v_export_id,
    'internalMemberId',v_member.id,'generatedAt',v_generated_at,
    'profile',jsonb_build_object(
      'displayName',v_profile.display_name,'locale',v_profile.locale,
      'timezone',v_profile.timezone,
      'accessibilityPreferences',v_profile.accessibility_preferences),
    'settings',jsonb_build_object(
      'conversationProjectionEnabled',v_settings.conversation_projection_enabled,
      'memoryEnabled',v_settings.memory_enabled,
      'defaultRetentionDays',v_settings.default_retention_days,
      'preferences',v_settings.preferences),
    'policyAcceptance',jsonb_build_object(
      'privacyVersionAccepted',v_member.privacy_version_accepted,
      'termsVersionAccepted',v_member.terms_version_accepted,
      'acceptedAt',v_member.policy_accepted_at),
    'uploads',v_uploads,'jobs',v_jobs,'artifacts',v_artifacts,
    'namedMemory',v_memories,'deletionState',v_deletions,
    'safeAuditHistory',v_audit,
    'localItemsDisclosure',
      'Canonical local-only request, source, and result bodies are unavailable while the owner station is offline.'
  );
  v_document_text := cloud_private.canonical_json_text_v2(v_document);
  v_document_bytes := octet_length(convert_to(v_document_text, 'UTF8'));
  v_document_sha256 := encode(pg_catalog.sha256(convert_to(v_document_text, 'UTF8')), 'hex');
  v_record_count := 4 + jsonb_array_length(v_uploads) + jsonb_array_length(v_jobs)
    + jsonb_array_length(v_artifacts) + jsonb_array_length(v_memories)
    + jsonb_array_length(v_deletions) + jsonb_array_length(v_audit);
  if v_record_count > 10000 or v_document_bytes not between 1 and 2097152 then
    raise exception 'member export exceeds bounded document limit' using errcode = '54000';
  end if;
  v_object_key := 'owner-exports/' || v_request.command_sha256 || '/' || v_export_id::text || '.json';
  insert into cloud_private.owner_export_preparations (
    export_id,operation_id,command_id,device_id,member_id,idempotency_key,
    request_sha256,command_sha256,expected_member_row_version,storage_object_key,
    content_type,document_json,document_sha256,document_bytes,record_count,
    state,claim_id,claim_token_sha256,claim_attempt,claim_expires_at,
    expected_action_row_version,prepared_at,write_not_after
  ) values (
    v_export_id,v_request.id,v_request.id,v_request.device_id,v_member.id,
    v_request.idempotency_key,v_request.command_sha256,v_request.command_sha256,
    v_request.expected_target_row_version,v_object_key,'application/json',v_document,
    v_document_sha256,v_document_bytes,v_record_count,'leased',v_claim_id,
    p_claim_token_sha256,1,v_expires_at,v_request.row_version,v_generated_at,v_expires_at
  ) returning owner_export_preparations.* into v_export;
  return query select v_export.claim_id, v_export.command_id, v_export.export_id,
    v_export.member_id, v_export.storage_object_key, v_export.content_type,
    v_document_text, v_export.document_sha256, v_export.document_bytes,
    v_export.record_count, v_export.expected_action_row_version,
    v_export.expected_member_row_version, v_export.claim_attempt, v_export.claim_expires_at;
end
$function$;

create function cloud_private.finalize_owner_member_export_claim_v2(
  p_claim_id uuid, p_claim_token_sha256 text, p_observed_object_key text,
  p_observed_content_type text, p_observed_bytes bigint, p_observed_sha256 text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_export cloud_private.owner_export_preparations%rowtype;
  v_request cloud_private.owner_action_requests_v2%rowtype;
  v_member cloud_control.members%rowtype;
  v_claim_receipt cloud_private.owner_export_claim_receipts%rowtype;
  v_completed_at timestamptz := statement_timestamp();
  v_receipt_body jsonb; v_receipt jsonb; v_receipt_sha256 text; v_result jsonb;
begin
  if p_claim_id is null or p_claim_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_observed_content_type <> 'application/json'
    or p_observed_bytes not between 1 and 2097152
    or p_observed_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid owner export finalization' using errcode = '22023';
  end if;
  select receipt.* into v_claim_receipt from cloud_private.owner_export_claim_receipts receipt
  where receipt.claim_id = p_claim_id;
  if found then
    if v_claim_receipt.claim_token_sha256 <> p_claim_token_sha256
      or v_claim_receipt.resolution_kind not in ('finalized','deletion_cleanup_required')
      or v_claim_receipt.observed_object_key <> p_observed_object_key
      or v_claim_receipt.observed_content_type <> p_observed_content_type
      or v_claim_receipt.observed_bytes <> p_observed_bytes
      or v_claim_receipt.observed_sha256 <> p_observed_sha256 then
      raise exception 'owner export finalization replay conflict' using errcode = '23505';
    end if;
    return v_claim_receipt.canonical_response;
  end if;
  select export.* into v_export from cloud_private.owner_export_preparations export
  where export.claim_id = p_claim_id for update;
  if not found or v_export.claim_token_sha256 <> p_claim_token_sha256
    or v_export.storage_object_key <> p_observed_object_key
    or v_export.content_type <> p_observed_content_type
    or v_export.document_bytes <> p_observed_bytes
    or v_export.document_sha256 <> p_observed_sha256 then
    raise exception 'owner export claim observation mismatch' using errcode = '42501';
  end if;
  select request.* into strict v_request from cloud_private.owner_action_requests_v2 request
  where request.id = v_export.command_id for update;
  if v_export.state = 'finalized' then
    select receipt.* into v_claim_receipt from cloud_private.owner_export_claim_receipts receipt
    where receipt.claim_id = p_claim_id;
    if found then return v_claim_receipt.canonical_response; end if;
    if v_request.state <> 'applied' or v_request.result_json is null
      or v_request.result_sha256 is null
      or v_request.result_json ->> 'resultSha256' <> v_request.result_sha256
      or encode(pg_catalog.sha256(convert_to(cloud_private.canonical_json_text_v2(
        v_request.result_json - 'resultSha256'), 'UTF8')), 'hex') <> v_request.result_sha256 then
      raise exception 'finalized owner export receipt is inconsistent' using errcode = '55000';
    end if;
    v_result := jsonb_build_object(
      'resultVersion','agng-owner-member-export-finalize-v1',
      'commandId',v_export.command_id,'exportId',v_export.export_id,
      'internalMemberId',v_export.member_id,'outcome','idempotent','state','finalized',
      'opaqueObjectKey',v_export.storage_object_key,'mediaType',v_export.content_type,
      'documentSha256',v_export.document_sha256,'documentBytes',v_export.document_bytes,
      'recordCount',v_export.record_count,'actionRowVersion',v_request.row_version,
      'preparationRowVersion',v_export.row_version,
      'ownerActionResult',v_request.result_json,'completedAt',v_request.completed_at);
    insert into cloud_private.owner_export_claim_receipts (
      claim_id,export_id,command_id,claim_token_sha256,resolution_kind,
      observed_object_key,observed_content_type,observed_bytes,observed_sha256,
      canonical_response,completed_at
    ) values (
      p_claim_id,v_export.export_id,v_export.command_id,p_claim_token_sha256,'finalized',
      p_observed_object_key,p_observed_content_type,p_observed_bytes,p_observed_sha256,
      v_result,v_request.completed_at
    ) on conflict (claim_id) do nothing;
    return v_result;
  end if;
  if v_export.state <> 'leased' or v_export.claim_expires_at <= statement_timestamp() then
    raise exception 'owner export claim is not active' using errcode = '42501';
  end if;
  if v_request.row_version <> v_export.expected_action_row_version
    or v_request.state not in ('queued','failed_retryable') then
    raise exception 'owner export action changed during write' using errcode = '40001';
  end if;
  select member.* into v_member from cloud_control.members member
  where member.id = v_export.member_id for update;
  if not found or v_member.account_status <> 'active'
    or exists (select 1 from cloud_control.deletion_requests deletion
      where deletion.member_id = v_export.member_id and deletion.completed_at is null) then
    update cloud_private.owner_export_preparations export set
      state = 'deleting', document_json = null, safe_failure_code = 'member_deletion_active'
    where export.export_id = v_export.export_id returning export.* into v_export;
    insert into cloud_private.cleanup_queue (
      member_id,object_kind,object_id,object_key_sha256,state,not_before,
      storage_bucket,storage_object_type,exact_object_key,cleanup_reason,
      write_barrier_not_before
    ) values (
      v_export.member_id,'egress_object',v_export.export_id,
      encode(pg_catalog.sha256(convert_to(v_export.storage_object_key,'UTF8')),'hex'),
      'pending',greatest(statement_timestamp(),v_export.write_not_after + interval '5 minutes'),
      'egress','member_export',v_export.storage_object_key,'owner_requested',
      greatest(statement_timestamp(),v_export.write_not_after + interval '5 minutes')
    ) on conflict do nothing;
    update cloud_private.owner_action_requests_v2 request set
      state = 'failed_retryable', result_json = null, result_sha256 = null,
      completed_at = null
    where request.id = v_request.id returning request.* into v_request;
    v_result := jsonb_build_object(
      'resultVersion','agng-owner-member-export-finalize-v1',
      'commandId',v_export.command_id,'exportId',v_export.export_id,
      'internalMemberId',v_export.member_id,'outcome','deletion_cleanup_required',
      'state','deleting','opaqueObjectKey',v_export.storage_object_key,
      'mediaType',v_export.content_type,'documentSha256',v_export.document_sha256,
      'documentBytes',v_export.document_bytes,'recordCount',v_export.record_count,
      'actionRowVersion',v_request.row_version,
      'preparationRowVersion',v_export.row_version,'completedAt',v_completed_at);
    insert into cloud_private.owner_export_claim_receipts (
      claim_id,export_id,command_id,claim_token_sha256,resolution_kind,
      observed_object_key,observed_content_type,observed_bytes,observed_sha256,
      canonical_response,completed_at
    ) values (
      p_claim_id,v_export.export_id,v_export.command_id,p_claim_token_sha256,
      'deletion_cleanup_required',p_observed_object_key,p_observed_content_type,
      p_observed_bytes,p_observed_sha256,v_result,v_completed_at
    );
    return v_result;
  end if;

  update cloud_private.owner_export_preparations export set
    state = 'finalized', finalized_at = v_completed_at,
    retention_expires_at = v_completed_at + interval '7 days', safe_failure_code = null
  where export.export_id = v_export.export_id returning export.* into v_export;
  v_receipt_body := jsonb_build_object(
    'resultVersion','agng-owner-action-result-v1','commandId',v_export.command_id,
    'completedAt',v_completed_at,'actionKind','export_member_data',
    'memberId',v_export.member_id,'exportId',v_export.export_id,'state','finalized',
    'opaqueObjectKey',v_export.storage_object_key,'mediaType',v_export.content_type,
    'documentSha256',v_export.document_sha256,'documentBytes',v_export.document_bytes,
    'recordCount',v_export.record_count,'writeNotAfter',v_export.write_not_after,
    'rowVersion',v_export.row_version);
  v_receipt_sha256 := encode(pg_catalog.sha256(convert_to(
    cloud_private.canonical_json_text_v2(v_receipt_body),'UTF8')),'hex');
  v_receipt := v_receipt_body || jsonb_build_object('resultSha256',v_receipt_sha256);
  update cloud_private.owner_action_requests_v2 request set
    state = 'applied',result_json = v_receipt,result_sha256 = v_receipt_sha256,
    completed_at = v_completed_at
  where request.id = v_request.id returning request.* into v_request;
  v_result := jsonb_build_object(
    'resultVersion','agng-owner-member-export-finalize-v1',
    'commandId',v_export.command_id,'exportId',v_export.export_id,
    'internalMemberId',v_export.member_id,'outcome','finalized','state','finalized',
    'opaqueObjectKey',v_export.storage_object_key,'mediaType',v_export.content_type,
    'documentSha256',v_export.document_sha256,'documentBytes',v_export.document_bytes,
    'recordCount',v_export.record_count,'actionRowVersion',v_request.row_version,
    'preparationRowVersion',v_export.row_version,'ownerActionResult',v_receipt,
    'completedAt',v_completed_at);
  insert into cloud_private.owner_export_claim_receipts (
    claim_id,export_id,command_id,claim_token_sha256,resolution_kind,
    observed_object_key,observed_content_type,observed_bytes,observed_sha256,
    canonical_response,completed_at
  ) values (
    p_claim_id,v_export.export_id,v_export.command_id,p_claim_token_sha256,'finalized',
    p_observed_object_key,p_observed_content_type,p_observed_bytes,p_observed_sha256,
    v_result,v_completed_at
  );
  insert into cloud_private.audit_events (
    member_id,device_id,actor_kind,action,resource_kind,resource_id,request_sha256
  ) values (
    v_export.member_id,v_export.device_id,'system','export_member_data_finalized',
    'member',v_export.member_id,v_export.command_sha256);
  return v_result;
end
$function$;

create function cloud_private.fail_owner_member_export_claim_v2(
  p_claim_id uuid, p_claim_token_sha256 text, p_safe_code text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_export cloud_private.owner_export_preparations%rowtype;
  v_request cloud_private.owner_action_requests_v2%rowtype;
  v_claim_receipt cloud_private.owner_export_claim_receipts%rowtype;
  v_outcome text; v_state text; v_completed_at timestamptz := statement_timestamp();
  v_result jsonb;
begin
  if p_claim_id is null or p_claim_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_safe_code !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'invalid owner export failure acknowledgement' using errcode = '22023';
  end if;
  select receipt.* into v_claim_receipt from cloud_private.owner_export_claim_receipts receipt
  where receipt.claim_id = p_claim_id;
  if found then
    if v_claim_receipt.claim_token_sha256 <> p_claim_token_sha256
      or v_claim_receipt.resolution_kind not in ('retry_scheduled','failed_terminal')
      or v_claim_receipt.safe_code <> p_safe_code then
      raise exception 'owner export failure replay conflict' using errcode = '23505';
    end if;
    return v_claim_receipt.canonical_response;
  end if;
  select export.* into v_export from cloud_private.owner_export_preparations export
  where export.claim_id = p_claim_id for update;
  if not found or v_export.claim_token_sha256 <> p_claim_token_sha256 then
    raise exception 'owner export claim mismatch' using errcode = '42501';
  end if;
  select request.* into strict v_request from cloud_private.owner_action_requests_v2 request
  where request.id = v_export.command_id for update;
  if v_export.state in ('failed_retryable','failed_terminal') then
    if v_export.safe_failure_code <> p_safe_code then
      raise exception 'owner export failure idempotency conflict' using errcode = '23505';
    end if;
    v_outcome := case when v_export.state = 'failed_terminal'
      then 'failed_terminal' else 'retry_scheduled' end;
    v_result := jsonb_build_object(
      'resultVersion','agng-owner-member-export-finalize-v1',
      'commandId',v_export.command_id,'exportId',v_export.export_id,
      'internalMemberId',v_export.member_id,'outcome',v_outcome,'state',v_export.state,
      'opaqueObjectKey',v_export.storage_object_key,'mediaType',v_export.content_type,
      'documentSha256',v_export.document_sha256,'documentBytes',v_export.document_bytes,
      'recordCount',v_export.record_count,'actionRowVersion',v_request.row_version,
      'preparationRowVersion',v_export.row_version,'completedAt',v_completed_at);
    insert into cloud_private.owner_export_claim_receipts (
      claim_id,export_id,command_id,claim_token_sha256,resolution_kind,safe_code,
      canonical_response,completed_at
    ) values (
      p_claim_id,v_export.export_id,v_export.command_id,p_claim_token_sha256,
      v_outcome,p_safe_code,v_result,v_completed_at
    ) on conflict (claim_id) do nothing;
    return v_result;
  end if;
  if v_export.state <> 'leased' then
    raise exception 'owner export claim cannot be failed' using errcode = '42501';
  end if;
  v_state := case when v_export.claim_attempt >= 10 then 'failed_terminal'
    else 'failed_retryable' end;
  update cloud_private.owner_export_preparations export set
    state = v_state, safe_failure_code = p_safe_code,
    document_json = case when v_state = 'failed_terminal' then null else export.document_json end
  where export.export_id = v_export.export_id returning export.* into v_export;
  update cloud_private.owner_action_requests_v2 request set
    state = 'failed_retryable',result_json = null,result_sha256 = null,completed_at = null
  where request.id = v_request.id returning request.* into v_request;
  if v_state = 'failed_terminal' then
    insert into cloud_private.cleanup_queue (
      member_id,object_kind,object_id,object_key_sha256,state,not_before,
      storage_bucket,storage_object_type,exact_object_key,cleanup_reason,
      write_barrier_not_before
    ) values (
      v_export.member_id,'egress_object',v_export.export_id,
      encode(pg_catalog.sha256(convert_to(v_export.storage_object_key,'UTF8')),'hex'),
      'pending',greatest(statement_timestamp(),v_export.write_not_after + interval '5 minutes'),
      'egress','member_export',v_export.storage_object_key,'owner_requested',
      greatest(statement_timestamp(),v_export.write_not_after + interval '5 minutes')
    ) on conflict do nothing;
  end if;
  v_outcome := case when v_state = 'failed_terminal' then 'failed_terminal'
    else 'retry_scheduled' end;
  v_result := jsonb_build_object(
    'resultVersion','agng-owner-member-export-finalize-v1',
    'commandId',v_export.command_id,'exportId',v_export.export_id,
    'internalMemberId',v_export.member_id,'outcome',v_outcome,'state',v_state,
    'opaqueObjectKey',v_export.storage_object_key,'mediaType',v_export.content_type,
    'documentSha256',v_export.document_sha256,'documentBytes',v_export.document_bytes,
    'recordCount',v_export.record_count,'actionRowVersion',v_request.row_version,
    'preparationRowVersion',v_export.row_version,'completedAt',v_completed_at);
  insert into cloud_private.owner_export_claim_receipts (
    claim_id,export_id,command_id,claim_token_sha256,resolution_kind,safe_code,
    canonical_response,completed_at
  ) values (
    p_claim_id,v_export.export_id,v_export.command_id,p_claim_token_sha256,
    v_outcome,p_safe_code,v_result,v_completed_at
  );
  return v_result;
end
$function$;

create function cloud_private.read_owner_action_result_v2(
  p_device_id uuid, p_command_id uuid, p_idempotency_key text, p_command_sha256 text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare v_request cloud_private.owner_action_requests_v2%rowtype;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_command_id is null or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid owner action result selector' using errcode = '22023';
  end if;
  select request.* into v_request from cloud_private.owner_action_requests_v2 request
  where request.id = p_command_id and request.device_id = p_device_id
    and request.idempotency_key = p_idempotency_key for share;
  if not found then return null; end if;
  if v_request.command_sha256 <> p_command_sha256 then
    raise exception 'owner action result binding mismatch' using errcode = '23505';
  end if;
  if v_request.state <> 'applied' then return null; end if;
  if v_request.result_json is null or v_request.result_sha256 is null
    or v_request.result_json ->> 'resultSha256' <> v_request.result_sha256
    or encode(pg_catalog.sha256(convert_to(cloud_private.canonical_json_text_v2(
      v_request.result_json - 'resultSha256'),'UTF8')),'hex') <> v_request.result_sha256 then
    raise exception 'owner action result checksum mismatch' using errcode = '55000';
  end if;
  return v_request.result_json;
end
$function$;

create function cloud_private.prepare_expired_owner_exports_v2(p_limit integer default 100)
returns integer language plpgsql volatile security definer set search_path = ''
as $function$
declare v_export cloud_private.owner_export_preparations%rowtype; v_affected integer := 0;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid owner export retention limit' using errcode = '22023';
  end if;
  for v_export in select export.* from cloud_private.owner_export_preparations export
    where export.state = 'finalized'
      and export.retention_expires_at <= statement_timestamp()
    order by export.retention_expires_at, export.export_id
    limit p_limit for update skip locked
  loop
    update cloud_private.owner_export_preparations export set
      state = 'deleting',document_json = null,safe_failure_code = null
    where export.export_id = v_export.export_id;
    insert into cloud_private.cleanup_queue (
      member_id,object_kind,object_id,object_key_sha256,state,not_before,
      storage_bucket,storage_object_type,exact_object_key,cleanup_reason,
      write_barrier_not_before
    ) values (
      v_export.member_id,'egress_object',v_export.export_id,
      encode(pg_catalog.sha256(convert_to(v_export.storage_object_key,'UTF8')),'hex'),
      'pending',statement_timestamp(),'egress','member_export',
      v_export.storage_object_key,'retention_expired',statement_timestamp()
    ) on conflict do nothing;
    v_affected := v_affected + 1;
  end loop;
  return v_affected;
end
$function$;

create function cloud_private.admin_inspect_bounded_audit_v2(
  p_device_id uuid, p_command_id uuid, p_target_kind text, p_target_id uuid,
  p_expected_row_version bigint, p_reason_code text,
  p_idempotency_key text, p_command_sha256 text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare v_existing cloud_private.owner_action_requests_v2%rowtype;
  v_row_version bigint; v_fields jsonb; v_completed_at timestamptz := statement_timestamp();
  v_body jsonb; v_result_sha256 text; v_result jsonb;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_target_kind not in ('member','upload','job','artifact','device','deletion')
    or p_expected_row_version < 1
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid bounded audit inspection' using errcode = '22023';
  end if;
  select request.* into v_existing from cloud_private.owner_action_requests_v2 request
  where request.device_id = p_device_id and request.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.id <> p_command_id or v_existing.action_kind <> 'inspect_bounded_audit'
      or v_existing.target_kind <> p_target_kind or v_existing.target_id <> p_target_id
      or v_existing.expected_target_row_version <> p_expected_row_version
      or v_existing.command_sha256 <> p_command_sha256 then
      raise exception 'bounded audit idempotency conflict' using errcode = '23505';
    end if;
    if v_existing.state <> 'applied' then
      raise exception 'bounded audit result is not complete' using errcode = '40001';
    end if;
    return v_existing.result_json;
  end if;
  case p_target_kind
    when 'member' then
      select member.row_version, jsonb_build_array(
        jsonb_build_object('name','account_status','value',member.account_status),
        jsonb_build_object('name','row_version','value',member.row_version),
        jsonb_build_object('name','created_at','value',member.created_at),
        jsonb_build_object('name','updated_at','value',member.updated_at)
      ) into v_row_version, v_fields from cloud_control.members member
      where member.id = p_target_id for share;
    when 'upload' then
      select upload.row_version, jsonb_build_array(
        jsonb_build_object('name','state','value',upload.state),
        jsonb_build_object('name','row_version','value',upload.row_version),
        jsonb_build_object('name','created_at','value',upload.created_at),
        jsonb_build_object('name','updated_at','value',upload.updated_at),
        jsonb_build_object('name','byte_count','value',upload.declared_bytes)
      ) into v_row_version, v_fields from cloud_control.uploads upload
      where upload.id = p_target_id for share;
    when 'job' then
      select job.row_version, jsonb_build_array(
        jsonb_build_object('name','state','value',job.status),
        jsonb_build_object('name','row_version','value',job.row_version),
        jsonb_build_object('name','request_kind','value',job.request_kind),
        jsonb_build_object('name','attempt_count','value',job.attempt_count),
        jsonb_build_object('name','created_at','value',job.created_at),
        jsonb_build_object('name','updated_at','value',job.updated_at)
      ) into v_row_version, v_fields from cloud_control.jobs job
      where job.id = p_target_id for share;
    when 'artifact' then
      select artifact.row_version, jsonb_build_array(
        jsonb_build_object('name','state','value',artifact.state),
        jsonb_build_object('name','row_version','value',artifact.row_version),
        jsonb_build_object('name','artifact_type','value',artifact.artifact_type),
        jsonb_build_object('name','byte_count','value',artifact.byte_count),
        jsonb_build_object('name','created_at','value',artifact.created_at)
      ) into v_row_version, v_fields from cloud_control.artifacts artifact
      where artifact.id = p_target_id for share;
    when 'device' then
      select device.row_version, jsonb_build_array(
        jsonb_build_object('name','status','value',device.status),
        jsonb_build_object('name','row_version','value',device.row_version),
        jsonb_build_object('name','key_version','value',device.current_key_version),
        jsonb_build_object('name','created_at','value',device.created_at)
      ) into v_row_version, v_fields from cloud_private.bridge_devices device
      where device.id = p_target_id for share;
    when 'deletion' then
      select deletion.row_version, jsonb_build_array(
        jsonb_build_object('name','state','value',deletion.cloud_state),
        jsonb_build_object('name','row_version','value',deletion.row_version),
        jsonb_build_object('name','created_at','value',deletion.requested_at),
        jsonb_build_object('name','completed_at','value',deletion.completed_at),
        jsonb_build_object('name','safe_failure_code','value',deletion.safe_failure_code)
      ) into v_row_version, v_fields from cloud_control.deletion_requests deletion
      where deletion.id = p_target_id for share;
  end case;
  if v_row_version is null or v_row_version <> p_expected_row_version then
    raise exception 'bounded audit target version conflict' using errcode = '40001';
  end if;
  v_body := jsonb_build_object(
    'resultVersion','agng-owner-action-result-v1', 'commandId',p_command_id,
    'completedAt',v_completed_at, 'actionKind','inspect_bounded_audit',
    'targetKind',p_target_kind, 'targetId',p_target_id,
    'targetRowVersion',v_row_version, 'safeFields',v_fields
  );
  v_result_sha256 := encode(pg_catalog.sha256(convert_to(
    cloud_private.canonical_json_text_v2(v_body), 'UTF8')), 'hex');
  v_result := v_body || jsonb_build_object('resultSha256', v_result_sha256);
  insert into cloud_private.owner_action_requests_v2 (
    id, device_id, action_kind, target_kind, target_id,
    expected_target_row_version, idempotency_key, command_sha256,
    state, result_json, result_sha256, completed_at
  ) values (
    p_command_id, p_device_id, 'inspect_bounded_audit', p_target_kind, p_target_id,
    p_expected_row_version, p_idempotency_key, p_command_sha256,
    'applied', v_result, v_result_sha256, v_completed_at
  );
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, resource_id, reason_code, request_sha256
  ) values (
    p_device_id, 'owner_device', 'inspect_bounded_audit', p_target_kind,
    p_target_id, p_reason_code, p_command_sha256
  );
  return v_result;
end
$function$;

create function cloud_private.admin_reconcile_cleanup_action_v2(
  p_device_id uuid, p_command_id uuid, p_cleanup_id uuid,
  p_expected_row_version bigint, p_reason_code text,
  p_idempotency_key text, p_command_sha256 text
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare v_existing cloud_private.owner_action_requests_v2%rowtype;
  v_queue cloud_private.cleanup_queue%rowtype; v_completed_at timestamptz := statement_timestamp();
  v_outcome text; v_safe_code text; v_body jsonb; v_result_sha256 text; v_result jsonb;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_expected_row_version < 1 or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid cleanup reconciliation action' using errcode = '22023';
  end if;
  select request.* into v_existing from cloud_private.owner_action_requests_v2 request
  where request.device_id = p_device_id and request.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.id <> p_command_id or v_existing.action_kind <> 'reconcile_cleanup'
      or v_existing.target_id <> p_cleanup_id
      or v_existing.expected_target_row_version <> p_expected_row_version
      or v_existing.command_sha256 <> p_command_sha256 then
      raise exception 'cleanup reconciliation idempotency conflict' using errcode = '23505';
    end if;
    return v_existing.result_json;
  end if;
  select queue.* into v_queue from cloud_private.cleanup_queue queue
  where queue.id = p_cleanup_id for update;
  if not found or v_queue.row_version <> p_expected_row_version then
    raise exception 'cleanup reconciliation target version conflict' using errcode = '40001';
  end if;
  if v_queue.state in ('failed_retryable','failed_terminal') and v_queue.attempt_count < 10 then
    update cloud_private.cleanup_queue queue set state = 'pending',
      safe_failure_code = null, not_before = greatest(statement_timestamp(), queue.write_barrier_not_before)
    where queue.id = p_cleanup_id returning queue.* into v_queue;
    v_outcome := 'retry_scheduled'; v_safe_code := 'cleanup_retry_scheduled';
  elsif v_queue.state = 'complete' then
    v_outcome := 'completed'; v_safe_code := 'cleanup_already_complete';
  elsif v_queue.state in ('pending','running') then
    v_outcome := 'idempotent'; v_safe_code := 'cleanup_already_scheduled';
  else
    v_outcome := 'failed_terminal'; v_safe_code := 'cleanup_retry_limit_reached';
  end if;
  v_body := jsonb_build_object(
    'resultVersion','agng-owner-action-result-v1', 'commandId',p_command_id,
    'completedAt',v_completed_at, 'actionKind','reconcile_cleanup',
    'targetId',p_cleanup_id, 'outcome',v_outcome,
    'rowVersion',v_queue.row_version, 'safeCode',v_safe_code
  );
  v_result_sha256 := encode(pg_catalog.sha256(convert_to(
    cloud_private.canonical_json_text_v2(v_body), 'UTF8')), 'hex');
  v_result := v_body || jsonb_build_object('resultSha256', v_result_sha256);
  insert into cloud_private.owner_action_requests_v2 (
    id, device_id, action_kind, target_kind, target_id,
    expected_target_row_version, idempotency_key, command_sha256,
    state, result_json, result_sha256, completed_at
  ) values (
    p_command_id, p_device_id, 'reconcile_cleanup', 'cleanup', p_cleanup_id,
    p_expected_row_version, p_idempotency_key, p_command_sha256,
    'applied', v_result, v_result_sha256, v_completed_at
  );
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, resource_id, reason_code, request_sha256
  ) values (
    p_device_id, 'owner_device', 'reconcile_cleanup', 'cleanup', p_cleanup_id,
    p_reason_code, p_command_sha256
  );
  return v_result;
end
$function$;

create function cloud_private.list_member_artifact_projections(p_limit integer default 50)
returns table (artifact_id uuid, job_id uuid, artifact_type text, sha256 text,
  byte_count bigint, state text, pinned boolean, retained_until timestamptz,
  row_version bigint, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $function$
declare v_member_id uuid := cloud_private.current_member_id();
begin
  if v_member_id is null or p_limit not between 1 and 100 then raise exception 'invalid member projection request' using errcode = '42501'; end if;
  return query select artifact.id, artifact.job_id, artifact.artifact_type, artifact.sha256,
    artifact.byte_count, artifact.state, artifact.pinned_at is not null,
    artifact.retention_expires_at, artifact.row_version, artifact.created_at
  from cloud_control.artifacts artifact where artifact.member_id = v_member_id
  order by artifact.created_at desc limit p_limit;
end
$function$;

-- A committed mutation must be exactly replayable after an HTTP response is lost. The pending
-- row is inserted before the mutable resource is locked, so concurrent copies serialize on the
-- unique operation key instead of racing the row-version CAS.
create table cloud_private.device_operation_receipts (
  operation_id uuid not null,
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  operation text not null check (operation in (
    'renew_lease','acknowledge_local_acceptance','append_progress',
    'deliver_result','acknowledge_deletion'
  )),
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  resource_id uuid not null,
  prior_row_version bigint not null check (prior_row_version >= 0),
  event_sequence bigint check (event_sequence is null or event_sequence >= 0),
  canonical_response jsonb check (
    canonical_response is null or (
      jsonb_typeof(canonical_response) = 'object'
      and octet_length(canonical_response::text) <= 8192
    )
  ),
  created_at timestamptz not null default statement_timestamp(),
  completed_at timestamptz,
  primary key (device_id, operation, idempotency_key),
  unique (device_id, operation_id),
  check ((canonical_response is null) = (completed_at is null))
);
create unique index device_operation_receipts_progress_sequence_idx
  on cloud_private.device_operation_receipts (resource_id, operation, event_sequence)
  where event_sequence is not null;

create function cloud_private.begin_device_operation_receipt_v2(
  p_device_id uuid, p_operation_id uuid, p_operation text,
  p_idempotency_key text, p_request_sha256 text, p_resource_id uuid,
  p_prior_row_version bigint, p_event_sequence bigint default null
)
returns table (created boolean, canonical_response jsonb)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_inserted integer;
  v_existing cloud_private.device_operation_receipts%rowtype;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_operation_id is null or p_resource_id is null
    or p_operation not in (
      'renew_lease','acknowledge_local_acceptance','append_progress',
      'deliver_result','acknowledge_deletion'
    )
    or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 !~ '^[0-9a-f]{64}$'
    or p_prior_row_version < 0
    or (p_event_sequence is not null and p_event_sequence < 0) then
    raise exception 'invalid device operation receipt binding' using errcode = '22023';
  end if;
  insert into cloud_private.device_operation_receipts (
    operation_id, device_id, operation, idempotency_key, request_sha256,
    resource_id, prior_row_version, event_sequence
  ) values (
    p_operation_id, p_device_id, p_operation, p_idempotency_key, p_request_sha256,
    p_resource_id, p_prior_row_version, p_event_sequence
  ) on conflict (device_id, operation, idempotency_key) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 1 then
    return query select true, null::jsonb;
    return;
  end if;
  select receipt.* into strict v_existing
  from cloud_private.device_operation_receipts receipt
  where receipt.device_id = p_device_id and receipt.operation = p_operation
    and receipt.idempotency_key = p_idempotency_key
  for update;
  if v_existing.operation_id <> p_operation_id
    or v_existing.request_sha256 <> p_request_sha256
    or v_existing.resource_id <> p_resource_id
    or v_existing.prior_row_version <> p_prior_row_version
    or v_existing.event_sequence is distinct from p_event_sequence then
    raise exception 'device operation idempotency conflict' using errcode = '23505';
  end if;
  if v_existing.canonical_response is null then
    raise exception 'device operation receipt is incomplete' using errcode = '40001';
  end if;
  return query select false, v_existing.canonical_response;
end
$function$;

create function cloud_private.complete_device_operation_receipt_v2(
  p_device_id uuid, p_operation text, p_idempotency_key text, p_response jsonb
)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
begin
  if p_response is null or jsonb_typeof(p_response) <> 'object'
    or octet_length(p_response::text) > 8192 then
    raise exception 'invalid canonical device response' using errcode = '22023';
  end if;
  update cloud_private.device_operation_receipts receipt set
    canonical_response = p_response, completed_at = statement_timestamp()
  where receipt.device_id = p_device_id and receipt.operation = p_operation
    and receipt.idempotency_key = p_idempotency_key
    and receipt.canonical_response is null;
  if not found then
    raise exception 'device operation receipt completion conflict' using errcode = '40001';
  end if;
  return p_response;
end
$function$;

create function cloud_private.renew_job_lease_v2(
  p_device_id uuid, p_operation_id uuid, p_idempotency_key text,
  p_request_sha256 text, p_job_id uuid, p_lease_token_sha256 text,
  p_expected_row_version bigint, p_lease_seconds integer
)
returns table (job_id uuid, lease_expires_at timestamptz, row_version bigint)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_receipt record; v_result record; v_response jsonb;
begin
  select * into strict v_receipt from cloud_private.begin_device_operation_receipt_v2(
    p_device_id, p_operation_id, 'renew_lease', p_idempotency_key,
    p_request_sha256, p_job_id, p_expected_row_version, null
  );
  if not v_receipt.created then
    return query select (v_receipt.canonical_response ->> 'jobId')::uuid,
      (v_receipt.canonical_response ->> 'leaseExpiresAt')::timestamptz,
      (v_receipt.canonical_response ->> 'rowVersion')::bigint;
    return;
  end if;
  select * into strict v_result from cloud_private.renew_job_lease(
    p_device_id, p_job_id, p_lease_token_sha256,
    p_expected_row_version, p_lease_seconds
  );
  v_response := jsonb_build_object(
    'jobId', v_result.job_id, 'leaseExpiresAt', v_result.lease_expires_at,
    'rowVersion', v_result.row_version
  );
  perform cloud_private.complete_device_operation_receipt_v2(
    p_device_id, 'renew_lease', p_idempotency_key, v_response
  );
  return query select v_result.job_id::uuid, v_result.lease_expires_at::timestamptz,
    v_result.row_version::bigint;
end
$function$;

create function cloud_private.advance_job_once_v2(
  p_device_id uuid, p_job_id uuid, p_lease_token_sha256 text,
  p_expected_row_version bigint, p_target_status text,
  p_safe_event_type text, p_safe_payload jsonb, p_evidence_sha256 text,
  p_local_mapping_key_sha256 text default null
)
returns table (result_job_id uuid, result_status text, result_row_version bigint)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_job cloud_control.jobs%rowtype; v_row_version bigint;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_target_status not in (
    'importing_local','accepted_local','running_local','result_pending_delivery',
    'cancelled','failed_retryable','failed_terminal','suspended'
  ) or p_safe_event_type !~ '^[a-z][a-z0-9_]{1,63}$'
    or p_safe_payload is null or jsonb_typeof(p_safe_payload) <> 'object'
    or octet_length(p_safe_payload::text) > 8192
    or p_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or (p_local_mapping_key_sha256 is not null
      and p_local_mapping_key_sha256 !~ '^[0-9a-f]{64}$') then
    raise exception 'invalid progress envelope' using errcode = '22023';
  end if;
  select job.* into v_job from cloud_control.jobs job
  where job.id = p_job_id for update;
  if not found or v_job.row_version <> p_expected_row_version then
    raise exception 'job version conflict' using errcode = '40001';
  end if;
  perform 1 from cloud_private.job_leases lease
  where lease.job_id = p_job_id and lease.device_id = p_device_id
    and lease.lease_token_sha256 = p_lease_token_sha256
    and lease.released_at is null and lease.expires_at > statement_timestamp()
  for update;
  if not found then raise exception 'active lease not found' using errcode = '42501'; end if;
  if p_target_status = 'accepted_local' then
    if p_local_mapping_key_sha256 is null then
      raise exception 'local mapping evidence is required' using errcode = '22023';
    end if;
    insert into cloud_private.local_mapping_events (
      job_id, member_id, event_kind, local_mapping_key_sha256, evidence_sha256
    ) values (
      p_job_id, v_job.member_id, 'accepted_local',
      p_local_mapping_key_sha256, p_evidence_sha256
    ) on conflict on constraint local_mapping_events_job_id_event_kind_evidence_sha256_key
      do nothing;
  end if;
  update cloud_control.jobs job set
    status = p_target_status,
    safe_error_code = case when p_target_status in ('failed_retryable','failed_terminal')
      then coalesce(p_safe_payload ->> 'code', 'processing_failed') else null end,
    safe_error_message = case when p_target_status in ('failed_retryable','failed_terminal')
      then left(coalesce(p_safe_payload ->> 'message', 'Processing failed.'), 500)
      else null end
  where job.id = p_job_id returning job.row_version into v_row_version;
  insert into cloud_control.job_events (
    job_id, member_id, sequence, event_type, safe_stage, safe_payload
  ) values (
    p_job_id, v_job.member_id, cloud_private.next_job_event_sequence(p_job_id),
    p_safe_event_type, p_target_status, p_safe_payload
  );
  if p_target_status = 'accepted_local' then
    update cloud_private.job_attempts attempt set state = 'accepted_local'
    where attempt.job_id = p_job_id and attempt.attempt_number = v_job.attempt_count;
  elsif p_target_status in ('cancelled','failed_retryable','failed_terminal') then
    update cloud_private.job_attempts attempt set
      state = case when p_target_status = 'cancelled' then 'cancelled' else 'failed' end,
      finished_at = statement_timestamp(),
      safe_failure_code = case when p_target_status = 'cancelled' then null
        else coalesce(p_safe_payload ->> 'code', 'processing_failed') end
    where attempt.job_id = p_job_id and attempt.attempt_number = v_job.attempt_count;
    update cloud_private.job_leases lease set
      released_at = statement_timestamp(),
      release_reason = case when p_target_status = 'cancelled' then 'cancelled' else 'failed' end
    where lease.job_id = p_job_id and lease.released_at is null;
  end if;
  return query select p_job_id, p_target_status, v_row_version;
end
$function$;

create function cloud_private.advance_job_v2(
  p_device_id uuid, p_operation_id uuid, p_idempotency_key text,
  p_request_sha256 text, p_operation text, p_event_sequence bigint,
  p_job_id uuid, p_lease_token_sha256 text, p_expected_row_version bigint,
  p_target_status text, p_safe_event_type text, p_safe_payload jsonb,
  p_evidence_sha256 text, p_local_mapping_key_sha256 text default null
)
returns table (job_id uuid, status text, row_version bigint)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_receipt record; v_result record; v_response jsonb; v_payload jsonb;
  v_upload cloud_control.uploads%rowtype;
begin
  if (p_operation = 'acknowledge_local_acceptance'
      and (p_target_status <> 'accepted_local' or p_event_sequence is not null))
    or (p_operation = 'append_progress' and p_event_sequence is null)
    or p_operation not in ('acknowledge_local_acceptance','append_progress') then
    raise exception 'invalid job advance operation binding' using errcode = '22023';
  end if;
  select * into strict v_receipt from cloud_private.begin_device_operation_receipt_v2(
    p_device_id, p_operation_id, p_operation, p_idempotency_key,
    p_request_sha256, p_job_id, p_expected_row_version, p_event_sequence
  );
  if not v_receipt.created then
    return query select (v_receipt.canonical_response ->> 'jobId')::uuid,
      v_receipt.canonical_response ->> 'status',
      (v_receipt.canonical_response ->> 'rowVersion')::bigint;
    return;
  end if;
  v_payload := p_safe_payload || case when p_event_sequence is null then '{}'::jsonb
    else jsonb_build_object('event_sequence', p_event_sequence) end;
  select * into strict v_result from cloud_private.advance_job_once_v2(
    p_device_id, p_job_id, p_lease_token_sha256, p_expected_row_version,
    p_target_status, p_safe_event_type, v_payload, p_evidence_sha256,
    p_local_mapping_key_sha256
  );
  if p_operation = 'acknowledge_local_acceptance' then
    for v_upload in
      select upload.* from cloud_control.job_sources source
      join cloud_control.uploads upload
        on upload.id = source.upload_id and upload.member_id = source.member_id
      where source.job_id = p_job_id and source.source_kind = 'member_upload'
        and upload.state in ('ready','importing','imported')
      order by source.ordinal
      for update of upload
    loop
      if v_upload.state <> 'imported' then
        update cloud_control.uploads upload set
          state = 'imported', imported_at = coalesce(upload.imported_at, statement_timestamp())
        where upload.id = v_upload.id and upload.member_id = v_upload.member_id
        returning upload.* into v_upload;
      end if;
      perform cloud_private.enqueue_ordinary_storage_cleanup_v2(
        'ingress', 'member_upload', v_upload.id, v_upload.member_id,
        v_upload.storage_object_key, 'import_completed', statement_timestamp()
      );
    end loop;
  end if;
  v_response := jsonb_build_object(
    'jobId', v_result.result_job_id, 'status', v_result.result_status,
    'rowVersion', v_result.result_row_version
  );
  perform cloud_private.complete_device_operation_receipt_v2(
    p_device_id, p_operation, p_idempotency_key, v_response
  );
  return query select v_result.result_job_id::uuid, v_result.result_status::text,
    v_result.result_row_version::bigint;
end
$function$;

-- Strict delivery replay binds every evidence field. A duplicate delivery ID or job with any
-- different evidence is a conflict; an INSERT that unexpectedly affects zero rows is impossible.
create function cloud_private.complete_job_delivery_once_v2(
  p_device_id uuid, p_job_id uuid, p_lease_token_sha256 text,
  p_expected_row_version bigint, p_artifact_id uuid, p_artifact_type text,
  p_storage_object_key text, p_artifact_sha256 text, p_byte_count bigint,
  p_provenance_summary jsonb, p_delivery_evidence_sha256 text
)
returns table (result_artifact_id uuid, result_row_version bigint, result_created boolean)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_job cloud_control.jobs%rowtype;
  v_row_version bigint;
  v_max_result_bytes bigint;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_artifact_id is null or p_artifact_sha256 !~ '^[0-9a-f]{64}$'
    or p_delivery_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or p_provenance_summary is null or jsonb_typeof(p_provenance_summary) <> 'object'
    or octet_length(p_provenance_summary::text) > 262144 then
    raise exception 'invalid completion envelope' using errcode = '22023';
  end if;
  select job.* into v_job from cloud_control.jobs job
  where job.id = p_job_id for update;
  if not found then raise exception 'job not found' using errcode = '42501'; end if;
  if v_job.status <> 'result_pending_delivery'
    or v_job.row_version <> p_expected_row_version then
    raise exception 'job version conflict at delivery' using errcode = '40001';
  end if;
  if p_storage_object_key not like v_job.member_id::text || '/' || p_job_id::text || '/%'
    or p_storage_object_key !~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
    or p_storage_object_key ~ '(^|/)[.]{1,2}(/|$)'
    or char_length(p_storage_object_key) not between 20 and 512 then
    raise exception 'result object key is not authoritative' using errcode = '22023';
  end if;
  select quota.max_result_bytes into strict v_max_result_bytes
  from cloud_control.members member
  join cloud_control.quota_profiles quota on quota.id = member.quota_profile_id
  where member.id = v_job.member_id;
  if p_byte_count < 1 or p_byte_count > v_max_result_bytes then
    raise exception 'result exceeds assigned quota' using errcode = '54000';
  end if;
  perform 1 from cloud_private.job_leases lease
  where lease.job_id = p_job_id and lease.device_id = p_device_id
    and lease.lease_token_sha256 = p_lease_token_sha256
    and lease.released_at is null and lease.expires_at > statement_timestamp()
  for update;
  if not found then raise exception 'active lease not found' using errcode = '42501'; end if;
  insert into cloud_control.artifacts (
    id, member_id, job_id, artifact_type, storage_object_key,
    sha256, byte_count, provenance_summary, retention_expires_at
  ) values (
    p_artifact_id, v_job.member_id, p_job_id, p_artifact_type,
    p_storage_object_key, p_artifact_sha256, p_byte_count,
    p_provenance_summary, statement_timestamp() + interval '30 days'
  );
  insert into cloud_private.local_mapping_events (
    job_id, member_id, event_kind, evidence_sha256
  ) values (
    p_job_id, v_job.member_id, 'delivery_verified', p_delivery_evidence_sha256
  ) on conflict on constraint local_mapping_events_job_id_event_kind_evidence_sha256_key
    do nothing;
  update cloud_control.jobs job set status = 'completed'
  where job.id = p_job_id returning job.row_version into v_row_version;
  update cloud_private.job_leases lease set
    released_at = statement_timestamp(), release_reason = 'completed'
  where lease.job_id = p_job_id and lease.released_at is null;
  update cloud_private.job_attempts attempt set
    state = 'completed', finished_at = statement_timestamp()
  where attempt.job_id = p_job_id and attempt.attempt_number = v_job.attempt_count;
  update cloud_private.quota_reservations reservation set
    state = 'consumed', finalized_at = statement_timestamp()
  where reservation.job_id = p_job_id and reservation.state = 'reserved';
  insert into cloud_control.job_events (
    job_id, member_id, sequence, event_type, safe_stage, safe_payload
  ) values (
    p_job_id, v_job.member_id, cloud_private.next_job_event_sequence(p_job_id),
    'job_completed', 'completed', jsonb_build_object('artifact_id', p_artifact_id)
  );
  return query select p_artifact_id, v_row_version, true;
end
$function$;

create or replace function cloud_private.complete_job_delivery_v2(
  p_device_id uuid, p_job_id uuid, p_lease_token_sha256 text,
  p_expected_row_version bigint, p_delivery_id uuid, p_artifact_type text,
  p_result_sha256 text, p_result_bytes bigint, p_provenance_summary jsonb,
  p_acceptance_evidence_sha256 text, p_delivery_evidence_sha256 text,
  p_safe_projection_version text, p_safe_projection_sha256 text
)
returns table (artifact_id uuid, row_version bigint, created boolean)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_job cloud_control.jobs%rowtype;
  v_existing cloud_private.delivery_records%rowtype;
  v_artifact cloud_control.artifacts%rowtype;
  v_object_key text;
  v_result record;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_safe_projection_version <> 'agng-result-v1'
    or p_safe_projection_sha256 !~ '^[0-9a-f]{64}$'
    or p_acceptance_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or p_delivery_evidence_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid typed delivery evidence' using errcode = '22023';
  end if;
  select job.* into v_job from cloud_control.jobs job
  where job.id = p_job_id for update;
  if not found then raise exception 'job not found' using errcode = '42501'; end if;
  if not exists (
    select 1 from cloud_control.members member
    where member.id = v_job.member_id and member.account_status = 'active'
  ) or exists (
    select 1 from cloud_control.deletion_requests deletion
    where deletion.member_id = v_job.member_id and deletion.completed_at is null
  ) then
    raise exception 'delivery is disabled for deleting member' using errcode = '42501';
  end if;
  v_object_key := v_job.member_id::text || '/' || p_job_id::text || '/' || p_delivery_id::text || '/result';
  select delivery.* into v_existing from cloud_private.delivery_records delivery
  where delivery.delivery_id = p_delivery_id or delivery.job_id = p_job_id
  for update;
  if found then
    select artifact.* into v_artifact from cloud_control.artifacts artifact
    where artifact.id = v_existing.delivery_id and artifact.job_id = v_existing.job_id;
    if v_existing.delivery_id = p_delivery_id
      and v_existing.job_id = p_job_id
      and v_existing.member_id = v_job.member_id
      and v_existing.device_id = p_device_id
      and v_existing.acceptance_evidence_sha256 = p_acceptance_evidence_sha256
      and v_existing.delivery_evidence_sha256 = p_delivery_evidence_sha256
      and v_existing.safe_projection_version = p_safe_projection_version
      and v_existing.safe_projection_sha256 = p_safe_projection_sha256
      and v_existing.result_sha256 = p_result_sha256
      and v_existing.result_bytes = p_result_bytes
      and found
      and v_artifact.member_id = v_job.member_id
      and v_artifact.artifact_type = p_artifact_type
      and v_artifact.storage_object_key = v_object_key
      and v_artifact.sha256 = p_result_sha256
      and v_artifact.byte_count = p_result_bytes
      and v_artifact.provenance_summary = p_provenance_summary then
      return query select p_delivery_id, v_job.row_version, false;
      return;
    end if;
    raise exception 'delivery evidence conflicts with canonical result' using errcode = '23505';
  end if;
  if v_job.provider_bearing and not exists (
    select 1 from cloud_private.provider_execution_authorizations provider_auth
    where provider_auth.job_id = p_job_id and provider_auth.device_id = p_device_id
      and provider_auth.lease_token_sha256 = p_lease_token_sha256
      and provider_auth.state = 'settled' and not provider_auth.settlement_only
  ) then
    raise exception 'provider-bearing delivery requires one settled authorization' using errcode = '42501';
  end if;
  select * into strict v_result from cloud_private.complete_job_delivery_once_v2(
    p_device_id, p_job_id, p_lease_token_sha256, p_expected_row_version,
    p_delivery_id, p_artifact_type, v_object_key, p_result_sha256,
    p_result_bytes, p_provenance_summary, p_delivery_evidence_sha256
  );
  insert into cloud_private.delivery_records (
    delivery_id, job_id, member_id, device_id, acceptance_evidence_sha256,
    delivery_evidence_sha256, safe_projection_version, safe_projection_sha256,
    result_sha256, result_bytes, acknowledged_at
  ) values (
    p_delivery_id, p_job_id, v_job.member_id, p_device_id,
    p_acceptance_evidence_sha256, p_delivery_evidence_sha256,
    p_safe_projection_version, p_safe_projection_sha256,
    p_result_sha256, p_result_bytes, statement_timestamp()
  );
  return query select v_result.result_artifact_id::uuid,
    v_result.result_row_version::bigint, v_result.result_created::boolean;
end
$function$;

create function cloud_private.complete_job_delivery_v3(
  p_device_id uuid, p_operation_id uuid, p_idempotency_key text,
  p_request_sha256 text, p_job_id uuid, p_lease_token_sha256 text,
  p_expected_row_version bigint, p_delivery_id uuid, p_artifact_type text,
  p_result_sha256 text, p_result_bytes bigint, p_provenance_summary jsonb,
  p_acceptance_evidence_sha256 text, p_delivery_evidence_sha256 text,
  p_safe_projection_version text, p_safe_projection_sha256 text
)
returns table (artifact_id uuid, row_version bigint, created boolean)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_receipt record; v_result record; v_response jsonb;
begin
  select * into strict v_receipt from cloud_private.begin_device_operation_receipt_v2(
    p_device_id, p_operation_id, 'deliver_result', p_idempotency_key,
    p_request_sha256, p_job_id, p_expected_row_version, null
  );
  if not v_receipt.created then
    return query select (v_receipt.canonical_response ->> 'artifactId')::uuid,
      (v_receipt.canonical_response ->> 'rowVersion')::bigint,
      (v_receipt.canonical_response ->> 'created')::boolean;
    return;
  end if;
  select * into strict v_result from cloud_private.complete_job_delivery_v2(
    p_device_id, p_job_id, p_lease_token_sha256, p_expected_row_version,
    p_delivery_id, p_artifact_type, p_result_sha256, p_result_bytes,
    p_provenance_summary, p_acceptance_evidence_sha256,
    p_delivery_evidence_sha256, p_safe_projection_version,
    p_safe_projection_sha256
  );
  v_response := jsonb_build_object(
    'artifactId', v_result.artifact_id, 'rowVersion', v_result.row_version,
    'created', v_result.created
  );
  perform cloud_private.complete_device_operation_receipt_v2(
    p_device_id, 'deliver_result', p_idempotency_key, v_response
  );
  return query select v_result.artifact_id::uuid, v_result.row_version::bigint,
    v_result.created::boolean;
end
$function$;

create function cloud_private.prepare_job_delivery_v4(
  p_device_id uuid, p_operation_id uuid, p_idempotency_key text,
  p_request_body_sha256 text, p_job_id uuid, p_lease_token_sha256 text,
  p_expected_job_row_version bigint, p_delivery_id uuid, p_artifact_type text,
  p_result_sha256 text, p_result_bytes bigint, p_provenance_summary jsonb,
  p_acceptance_evidence_sha256 text, p_delivery_evidence_sha256 text,
  p_safe_projection_version text, p_safe_projection_sha256 text
)
returns table (
  operation_id uuid, request_sha256 text, delivery_id uuid, artifact_id uuid,
  job_id uuid, storage_object_key text,
  content_type text, result_bytes bigint, result_sha256 text, state text,
  prepared_at timestamptz, write_not_after timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_existing cloud_private.egress_delivery_preparations%rowtype;
  v_job cloud_control.jobs%rowtype;
  v_object_key text;
  v_max_result_bytes bigint;
  v_inserted integer;
  v_write_not_after timestamptz;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_operation_id is null or p_delivery_id is null
    or char_length(p_idempotency_key) not between 16 and 200
    or p_request_body_sha256 !~ '^[0-9a-f]{64}$'
    or p_lease_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_expected_job_row_version < 1
    or p_artifact_type not in (
      'chat','monograph','dictionary_entry','summary','synthesis',
      'mental_map','conceptual_framework','schema','outline','flowchart'
    )
    or p_result_sha256 !~ '^[0-9a-f]{64}$'
    or p_result_bytes not between 1 and 2097152
    or p_provenance_summary is null or jsonb_typeof(p_provenance_summary) <> 'object'
    or octet_length(p_provenance_summary::text) > 262144
    or p_provenance_summary ->> 'detailVersion' is distinct from 'agng-member-artifact-detail-v1'
    or jsonb_typeof(p_provenance_summary -> 'displayName') is distinct from 'string'
    or char_length(trim(p_provenance_summary ->> 'displayName')) not between 1 and 240
    or jsonb_typeof(p_provenance_summary -> 'citations') is distinct from 'array'
    or jsonb_array_length(p_provenance_summary -> 'citations') > 64
    or jsonb_typeof(p_provenance_summary -> 'provenance') is distinct from 'object'
    or p_acceptance_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or p_delivery_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or p_safe_projection_version <> 'agng-result-v1'
    or p_safe_projection_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid egress delivery preparation' using errcode = '22023';
  end if;
  select preparation.* into v_existing
  from cloud_private.egress_delivery_preparations preparation
  where preparation.delivery_id = p_delivery_id
    or preparation.job_id = p_job_id
    or (preparation.device_id = p_device_id
      and preparation.operation_id = p_operation_id)
    or (preparation.device_id = p_device_id
      and preparation.idempotency_key = p_idempotency_key)
  order by preparation.prepared_at, preparation.delivery_id
  limit 1 for update;
  if found then
    if exists (
      select 1 from cloud_private.egress_delivery_preparations conflict
      where conflict.delivery_id <> v_existing.delivery_id and (
        conflict.delivery_id = p_delivery_id or conflict.job_id = p_job_id
        or (conflict.device_id = p_device_id and conflict.operation_id = p_operation_id)
        or (conflict.device_id = p_device_id and conflict.idempotency_key = p_idempotency_key)
      )
    ) or v_existing.delivery_id <> p_delivery_id
      or v_existing.job_id <> p_job_id
      or v_existing.device_id <> p_device_id
      or v_existing.operation_id <> p_operation_id
      or v_existing.idempotency_key <> p_idempotency_key
      or v_existing.request_body_sha256 <> p_request_body_sha256
      or v_existing.lease_token_sha256 <> p_lease_token_sha256
      or v_existing.expected_job_row_version <> p_expected_job_row_version
      or v_existing.artifact_type <> p_artifact_type
      or v_existing.result_sha256 <> p_result_sha256
      or v_existing.result_bytes <> p_result_bytes
      or v_existing.provenance_summary <> p_provenance_summary
      or v_existing.acceptance_evidence_sha256 <> p_acceptance_evidence_sha256
      or v_existing.delivery_evidence_sha256 <> p_delivery_evidence_sha256
      or v_existing.safe_projection_version <> p_safe_projection_version
      or v_existing.safe_projection_sha256 <> p_safe_projection_sha256 then
      raise exception 'egress delivery preparation idempotency conflict'
        using errcode = '23505';
    end if;
    if v_existing.state not in ('pending_write','finalized') then
      raise exception 'egress delivery is being deleted' using errcode = '42501';
    end if;
    if v_existing.state = 'pending_write' then
      perform 1 from cloud_control.members member
      where member.id = v_existing.member_id and member.account_status = 'active'
        and not exists (select 1 from cloud_control.deletion_requests deletion
          where deletion.member_id = member.id and deletion.completed_at is null)
      for update;
      if not found then
        raise exception 'egress delivery reauthorization is disabled'
          using errcode = '42501';
      end if;
      if v_existing.write_not_after <= statement_timestamp() then
        if v_existing.write_not_after + interval '5 minutes' > statement_timestamp() then
          raise exception 'prior egress write window is still reconciling'
            using errcode = '40001';
        end if;
        v_write_not_after := statement_timestamp() + interval '2 minutes';
        update cloud_private.egress_delivery_preparations preparation
        set write_not_after = v_write_not_after
        where preparation.delivery_id = v_existing.delivery_id
          and preparation.state = 'pending_write'
          and preparation.write_not_after = v_existing.write_not_after;
        if not found then
          raise exception 'egress write reauthorization raced another mutation'
            using errcode = '40001';
        end if;
        v_existing.write_not_after := v_write_not_after;
      end if;
    end if;
    return query select v_existing.operation_id, v_existing.request_body_sha256,
      v_existing.delivery_id, v_existing.delivery_id, v_existing.job_id,
      v_existing.storage_object_key, v_existing.content_type,
      v_existing.result_bytes, v_existing.result_sha256, v_existing.state,
      v_existing.prepared_at, v_existing.write_not_after;
    return;
  end if;

  select job.* into v_job from cloud_control.jobs job
  where job.id = p_job_id for update;
  if not found or v_job.row_version <> p_expected_job_row_version
    or v_job.status <> 'result_pending_delivery'
    or exists (select 1 from cloud_private.delivery_records delivery
      where delivery.job_id = p_job_id)
    or not exists (select 1 from cloud_control.members member
      where member.id = v_job.member_id and member.account_status = 'active')
    or exists (select 1 from cloud_control.deletion_requests deletion
      where deletion.member_id = v_job.member_id and deletion.completed_at is null)
    or not exists (
      select 1 from cloud_private.job_leases lease
      join cloud_private.job_attempts attempt
        on attempt.job_id = lease.job_id
        and attempt.member_id = lease.member_id
        and attempt.device_id = lease.device_id
        and attempt.attempt_number = lease.attempt_number
      join cloud_private.local_mapping_events mapping
        on mapping.job_id = lease.job_id and mapping.member_id = lease.member_id
        and mapping.event_kind = 'accepted_local'
        and mapping.evidence_sha256 = p_acceptance_evidence_sha256
      where lease.job_id = p_job_id and lease.device_id = p_device_id
        and lease.lease_token_sha256 = p_lease_token_sha256
        and lease.attempt_number = v_job.attempt_count
        and attempt.state = 'accepted_local'
    )
    or (v_job.provider_bearing and not exists (
      select 1 from cloud_private.provider_execution_authorizations provider_auth
      where provider_auth.job_id = p_job_id and provider_auth.device_id = p_device_id
        and provider_auth.lease_token_sha256 = p_lease_token_sha256
        and provider_auth.state = 'settled' and not provider_auth.settlement_only
    )) then
    raise exception 'job is not eligible for egress preparation' using errcode = '42501';
  end if;
  select quota.max_result_bytes into strict v_max_result_bytes
  from cloud_control.members member
  join cloud_control.quota_profiles quota on quota.id = member.quota_profile_id
  where member.id = v_job.member_id;
  if p_result_bytes > v_max_result_bytes then
    raise exception 'result exceeds assigned quota' using errcode = '54000';
  end if;
  v_object_key := v_job.member_id::text || '/' || p_job_id::text || '/' ||
    p_delivery_id::text || '/result';
  v_write_not_after := statement_timestamp() + interval '2 minutes';
  insert into cloud_private.egress_delivery_preparations (
    delivery_id, job_id, member_id, device_id, operation_id, idempotency_key,
    request_body_sha256, lease_token_sha256, expected_job_row_version,
    artifact_type, storage_object_key, content_type, result_sha256, result_bytes,
    provenance_summary, acceptance_evidence_sha256, delivery_evidence_sha256,
    safe_projection_version, safe_projection_sha256, write_not_after
  ) values (
    p_delivery_id, p_job_id, v_job.member_id, p_device_id, p_operation_id,
    p_idempotency_key, p_request_body_sha256, p_lease_token_sha256,
    p_expected_job_row_version, p_artifact_type, v_object_key, 'text/markdown',
    p_result_sha256, p_result_bytes, p_provenance_summary,
    p_acceptance_evidence_sha256, p_delivery_evidence_sha256,
    p_safe_projection_version, p_safe_projection_sha256, v_write_not_after
  ) on conflict do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    select preparation.* into strict v_existing
    from cloud_private.egress_delivery_preparations preparation
    where preparation.delivery_id = p_delivery_id
      or preparation.job_id = p_job_id
      or (preparation.device_id = p_device_id
        and preparation.operation_id = p_operation_id)
      or (preparation.device_id = p_device_id
        and preparation.idempotency_key = p_idempotency_key)
    order by preparation.prepared_at, preparation.delivery_id limit 1 for update;
    if v_existing.delivery_id <> p_delivery_id
      or v_existing.job_id <> p_job_id
      or v_existing.device_id <> p_device_id
      or v_existing.operation_id <> p_operation_id
      or v_existing.idempotency_key <> p_idempotency_key
      or v_existing.request_body_sha256 <> p_request_body_sha256
      or v_existing.lease_token_sha256 <> p_lease_token_sha256
      or v_existing.expected_job_row_version <> p_expected_job_row_version
      or v_existing.artifact_type <> p_artifact_type
      or v_existing.result_sha256 <> p_result_sha256
      or v_existing.result_bytes <> p_result_bytes
      or v_existing.provenance_summary <> p_provenance_summary
      or v_existing.acceptance_evidence_sha256 <> p_acceptance_evidence_sha256
      or v_existing.delivery_evidence_sha256 <> p_delivery_evidence_sha256
      or v_existing.safe_projection_version <> p_safe_projection_version
      or v_existing.safe_projection_sha256 <> p_safe_projection_sha256 then
      raise exception 'egress delivery preparation idempotency conflict'
        using errcode = '23505';
    end if;
  else
    select preparation.* into strict v_existing
    from cloud_private.egress_delivery_preparations preparation
    where preparation.delivery_id = p_delivery_id;
  end if;
  return query select v_existing.operation_id, v_existing.request_body_sha256,
    v_existing.delivery_id, v_existing.delivery_id, v_existing.job_id,
    v_existing.storage_object_key, v_existing.content_type,
    v_existing.result_bytes, v_existing.result_sha256, v_existing.state,
    v_existing.prepared_at, v_existing.write_not_after;
end
$function$;

create function cloud_private.finalize_job_delivery_v4(
  p_device_id uuid, p_operation_id uuid, p_idempotency_key text,
  p_request_body_sha256 text, p_delivery_id uuid,
  p_observed_storage_object_key text, p_observed_content_type text,
  p_observed_bytes bigint, p_observed_sha256 text
)
returns table (job_id uuid, artifact_id uuid, row_version bigint, created boolean)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_preparation cloud_private.egress_delivery_preparations%rowtype;
  v_job cloud_control.jobs%rowtype;
  v_row_version bigint;
  v_inspection_sha256 text;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_operation_id is null or char_length(p_idempotency_key) not between 16 and 200
    or p_request_body_sha256 !~ '^[0-9a-f]{64}$'
    or p_observed_content_type <> 'text/markdown'
    or p_observed_bytes not between 1 and 2097152
    or p_observed_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid egress delivery finalization' using errcode = '22023';
  end if;
  select preparation.* into v_preparation
  from cloud_private.egress_delivery_preparations preparation
  where preparation.delivery_id = p_delivery_id for update;
  if not found or v_preparation.device_id <> p_device_id
    or v_preparation.operation_id <> p_operation_id
    or v_preparation.idempotency_key <> p_idempotency_key
    or v_preparation.request_body_sha256 <> p_request_body_sha256
    or v_preparation.storage_object_key <> p_observed_storage_object_key
    or v_preparation.content_type <> p_observed_content_type
    or v_preparation.result_bytes <> p_observed_bytes
    or v_preparation.result_sha256 <> p_observed_sha256 then
    raise exception 'egress object observation mismatch' using errcode = '42501';
  end if;
  if v_preparation.state = 'finalized' then
    perform 1 from cloud_control.artifacts artifact
    join cloud_private.delivery_records delivery
      on delivery.delivery_id = artifact.id and delivery.job_id = artifact.job_id
    where artifact.id = v_preparation.artifact_id
      and artifact.job_id = v_preparation.job_id
      and artifact.storage_object_key = v_preparation.storage_object_key
      and artifact.sha256 = v_preparation.result_sha256
      and artifact.byte_count = v_preparation.result_bytes
      and delivery.safe_projection_sha256 = v_preparation.safe_projection_sha256
      and delivery.delivery_evidence_sha256 = v_preparation.delivery_evidence_sha256;
    if not found then
      raise exception 'finalized egress receipt is internally inconsistent'
        using errcode = '55000';
    end if;
    return query select v_preparation.job_id, v_preparation.artifact_id,
      v_preparation.artifact_row_version, false;
    return;
  end if;
  if v_preparation.state <> 'pending_write' then
    raise exception 'egress delivery is being deleted' using errcode = '42501';
  end if;
  if v_preparation.write_not_after + interval '5 minutes' <= statement_timestamp() then
    raise exception 'egress object observation arrived after its bounded window'
      using errcode = '42501';
  end if;
  v_inspection_sha256 := encode(pg_catalog.sha256(convert_to(
    'agng-egress-object-inspection-v1|' || v_preparation.storage_object_key || '|' ||
    v_preparation.content_type || '|' || v_preparation.result_bytes::text || '|' ||
    v_preparation.result_sha256, 'UTF8')), 'hex');
  select job.* into v_job from cloud_control.jobs job
  where job.id = v_preparation.job_id for update;
  if not found or v_job.member_id <> v_preparation.member_id
    or v_job.status <> 'result_pending_delivery'
    or v_job.row_version <> v_preparation.expected_job_row_version
    or not exists (select 1 from cloud_control.members member
      where member.id = v_preparation.member_id and member.account_status = 'active')
    or exists (select 1 from cloud_control.deletion_requests deletion
      where deletion.member_id = v_preparation.member_id and deletion.completed_at is null)
    or (v_job.provider_bearing and not exists (
      select 1 from cloud_private.provider_execution_authorizations provider_auth
      where provider_auth.job_id = v_preparation.job_id
        and provider_auth.device_id = v_preparation.device_id
        and provider_auth.lease_token_sha256 = v_preparation.lease_token_sha256
        and provider_auth.state = 'settled' and not provider_auth.settlement_only
    )) then
    raise exception 'egress delivery finalization is disabled' using errcode = '42501';
  end if;
  insert into cloud_control.artifacts (
    id, member_id, job_id, artifact_type, storage_object_key,
    sha256, byte_count, provenance_summary, retention_expires_at
  ) values (
    v_preparation.delivery_id, v_preparation.member_id, v_preparation.job_id,
    v_preparation.artifact_type, v_preparation.storage_object_key,
    v_preparation.result_sha256, v_preparation.result_bytes,
    v_preparation.provenance_summary, statement_timestamp() + interval '30 days'
  );
  insert into cloud_private.local_mapping_events (
    job_id, member_id, event_kind, evidence_sha256
  ) values (
    v_preparation.job_id, v_preparation.member_id, 'delivery_verified',
    v_preparation.delivery_evidence_sha256
  );
  update cloud_control.jobs job set status = 'completed'
  where job.id = v_preparation.job_id
    and job.status = 'result_pending_delivery'
    and job.row_version = v_preparation.expected_job_row_version
  returning job.row_version into v_row_version;
  if not found then
    raise exception 'prepared delivery job version changed' using errcode = '40001';
  end if;
  update cloud_private.job_leases lease set
    released_at = coalesce(lease.released_at, statement_timestamp()),
    release_reason = coalesce(lease.release_reason, 'completed')
  where lease.job_id = v_preparation.job_id
    and lease.device_id = v_preparation.device_id
    and lease.lease_token_sha256 = v_preparation.lease_token_sha256;
  update cloud_private.job_attempts attempt set
    state = 'completed', finished_at = coalesce(attempt.finished_at, statement_timestamp())
  where attempt.job_id = v_preparation.job_id
    and attempt.device_id = v_preparation.device_id
    and attempt.attempt_number = v_job.attempt_count
    and attempt.state = 'accepted_local';
  if not found then
    raise exception 'prepared delivery attempt binding changed' using errcode = '40001';
  end if;
  update cloud_private.quota_reservations reservation set
    state = 'consumed', finalized_at = statement_timestamp()
  where reservation.job_id = v_preparation.job_id and reservation.state = 'reserved';
  insert into cloud_control.job_events (
    job_id, member_id, sequence, event_type, safe_stage, safe_payload
  ) values (
    v_preparation.job_id, v_preparation.member_id,
    cloud_private.next_job_event_sequence(v_preparation.job_id),
    'job_completed', 'completed',
    jsonb_build_object('artifact_id', v_preparation.delivery_id)
  );
  insert into cloud_private.delivery_records (
    delivery_id, job_id, member_id, device_id, acceptance_evidence_sha256,
    delivery_evidence_sha256, safe_projection_version, safe_projection_sha256,
    result_sha256, result_bytes, acknowledged_at
  ) values (
    v_preparation.delivery_id, v_preparation.job_id, v_preparation.member_id,
    v_preparation.device_id, v_preparation.acceptance_evidence_sha256,
    v_preparation.delivery_evidence_sha256, v_preparation.safe_projection_version,
    v_preparation.safe_projection_sha256, v_preparation.result_sha256,
    v_preparation.result_bytes, statement_timestamp()
  );
  update cloud_private.egress_delivery_preparations preparation set
    state = 'finalized', artifact_id = v_preparation.delivery_id,
    artifact_row_version = v_row_version,
    inspection_sha256 = v_inspection_sha256,
    finalized_at = statement_timestamp()
  where preparation.delivery_id = p_delivery_id
    and preparation.state = 'pending_write';
  if not found then
    raise exception 'egress delivery finalization raced another mutation'
      using errcode = '40001';
  end if;
  return query select v_preparation.job_id, v_preparation.delivery_id,
    v_row_version, true;
end
$function$;

-- Account deletion is a control-plane barrier: no new provider or delivery work may cross it.
-- Existing provider authorization is marked settlement-only so an already-incurred call can be
-- accounted for exactly once; local deletion acknowledgement releases any remainder.
create or replace function cloud_private.admin_set_member_status(
  p_device_id uuid, p_member_id uuid, p_expected_row_version bigint,
  p_target_status text, p_reason_code text, p_idempotency_key text,
  p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_member cloud_control.members%rowtype;
  v_operation text;
  v_row_version bigint;
  v_existing cloud_private.owner_admin_commands%rowtype;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_target_status not in ('active','suspended')
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid owner member-status command' using errcode = '22023';
  end if;
  select command.* into v_existing from cloud_private.owner_admin_commands command
  where command.device_id = p_device_id
    and command.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.member_id <> p_member_id
      or v_existing.command_sha256 <> p_command_sha256 then
      raise exception 'owner member-status idempotency conflict' using errcode = '23505';
    end if;
    select member.row_version into strict v_row_version
    from cloud_control.members member where member.id = p_member_id;
    return v_row_version;
  end if;
  select member.* into v_member from cloud_control.members member
  where member.id = p_member_id for update;
  if not found or v_member.row_version <> p_expected_row_version then
    raise exception 'member version conflict' using errcode = '40001';
  end if;
  if not (
    (p_target_status = 'active'
      and v_member.account_status in ('pending_owner_approval','suspended'))
    or (p_target_status = 'suspended'
      and v_member.account_status in ('pending_owner_approval','active'))
  ) then
    raise exception 'member status transition is not permitted' using errcode = '42501';
  end if;
  v_operation := case p_target_status
    when 'active' then case when v_member.account_status = 'pending_owner_approval'
      then 'approve_member' else 'reactivate_member' end
    else 'suspend_member'
  end;
  update cloud_control.members member set account_status = p_target_status
  where member.id = p_member_id and member.row_version = p_expected_row_version
  returning member.row_version into v_row_version;
  if not found then
    raise exception 'member version conflict' using errcode = '40001';
  end if;
  insert into cloud_private.owner_admin_commands (
    device_id, member_id, operation, idempotency_key, reason_code, command_sha256
  ) values (
    p_device_id, p_member_id, v_operation, p_idempotency_key,
    p_reason_code, p_command_sha256
  );
  insert into cloud_private.audit_events (
    member_id, device_id, actor_kind, action, resource_kind, resource_id,
    reason_code, request_sha256
  ) values (
    p_member_id, p_device_id, 'owner_device', v_operation, 'member', p_member_id,
    p_reason_code, p_command_sha256
  );
  return v_row_version;
end
$function$;

create function cloud_private.scrub_member_cloud_pii_v2(p_member_id uuid)
returns void language plpgsql volatile security definer set search_path = ''
as $function$
begin
  if p_member_id is null then
    raise exception 'member PII scrub requires an identity' using errcode = '22023';
  end if;
  perform 1 from cloud_control.members member
  where member.id = p_member_id for update;
  if not found then
    raise exception 'member PII scrub target is missing' using errcode = 'P0002';
  end if;
  delete from cloud_private.job_payloads payload
  where payload.member_id = p_member_id;
  update cloud_control.member_profiles profile set
    display_name = '', locale = 'en-US', timezone = 'UTC',
    accessibility_preferences = '{}'::jsonb
  where profile.member_id = p_member_id and (
    profile.display_name <> '' or profile.locale <> 'en-US'
    or profile.timezone <> 'UTC'
    or profile.accessibility_preferences <> '{}'::jsonb
  );
  update cloud_control.member_settings settings set
    conversation_projection_enabled = false, memory_enabled = false,
    default_retention_days = 30, preferences = '{}'::jsonb
  where settings.member_id = p_member_id and (
    settings.conversation_projection_enabled or settings.memory_enabled
    or settings.default_retention_days <> 30
    or settings.preferences <> '{}'::jsonb
  );
  update cloud_control.memory_index memory set
    label = 'forgotten', state = 'forgotten', projection_sha256 = null,
    forgotten_at = coalesce(memory.forgotten_at, statement_timestamp())
  where memory.member_id = p_member_id and (
    memory.label <> 'forgotten' or memory.state <> 'forgotten'
    or memory.projection_sha256 is not null or memory.forgotten_at is null
  );
  update cloud_control.uploads upload set
    original_display_name = 'deleted-upload', detected_media_type = null,
    actual_bytes = null, sha256 = null, imported_at = null
  where upload.member_id = p_member_id and (
    upload.original_display_name <> 'deleted-upload'
    or upload.detected_media_type is not null or upload.actual_bytes is not null
    or upload.sha256 is not null or upload.imported_at is not null
  );
  update cloud_control.upload_manifests manifest set
    actual_sha256 = null, actual_bytes = null, safe_validation_code = null
  where manifest.member_id = p_member_id and (
    manifest.actual_sha256 is not null or manifest.actual_bytes is not null
    or manifest.safe_validation_code is not null
  );
  update cloud_control.artifacts artifact set provenance_summary = '{}'::jsonb
  where artifact.member_id = p_member_id
    and artifact.provenance_summary <> '{}'::jsonb;
end
$function$;

-- Deletion initiation is a lost-response-sensitive mutation. Keep only a bounded, non-content
-- canonical response beside the existing 30-day idempotency record so retries never observe a
-- later local/deletion row state or manufacture a new completion timestamp.
alter table cloud_private.idempotency_records
  add column canonical_response jsonb check (
    canonical_response is null or (
      jsonb_typeof(canonical_response) = 'object'
      and octet_length(canonical_response::text) <= 2048
    )
  ),
  add column owner_canonical_response jsonb check (
    owner_canonical_response is null or (
      jsonb_typeof(owner_canonical_response) = 'object'
      and octet_length(owner_canonical_response::text) <= 2048
    )
  ),
  add column owner_device_id uuid,
  add column owner_expected_row_version bigint check (
    owner_expected_row_version is null or owner_expected_row_version > 0
  ),
  add column owner_reason_code text check (
    owner_reason_code is null or owner_reason_code ~ '^[a-z][a-z0-9_]{1,63}$'
  ),
  add column owner_command_sha256 text check (
    owner_command_sha256 is null or owner_command_sha256 ~ '^[0-9a-f]{64}$'
  ),
  add constraint idempotency_owner_response_binding check (
    (
      owner_canonical_response is null
      and owner_device_id is null
      and owner_expected_row_version is null
      and owner_reason_code is null
      and owner_command_sha256 is null
    ) or (
      owner_canonical_response is not null
      and owner_device_id is not null
      and owner_expected_row_version is not null
      and owner_reason_code is not null
      and owner_command_sha256 is not null
    )
  );

drop function cloud_private.request_account_deletion(text,text);
create function cloud_private.request_account_deletion(
  p_idempotency_key text, p_request_sha256 text
)
returns table (
  deletion_request_id uuid, created boolean, local_state text
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_existing cloud_private.idempotency_records%rowtype;
  v_deletion_id uuid := gen_random_uuid();
  v_job record;
  v_export cloud_private.owner_export_preparations%rowtype;
  v_status text;
  v_row_version bigint;
  v_command_sha256 text;
begin
  if v_member_id is null then
    raise exception 'member context is missing' using errcode = '42501';
  end if;
  if char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid deletion request' using errcode = '22023';
  end if;
  select record.* into v_existing from cloud_private.idempotency_records record
  where record.member_id = v_member_id
    and record.operation = 'request_account_deletion'
    and record.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_sha256 <> p_request_sha256
      or v_existing.canonical_response is null then
      raise exception 'idempotency key content conflict' using errcode = '23505';
    end if;
    return query select
      (v_existing.canonical_response ->> 'deletionRequestId')::uuid,
      (v_existing.canonical_response ->> 'created')::boolean,
      v_existing.canonical_response ->> 'localState';
    return;
  end if;
  perform 1 from cloud_control.members member
  where member.id = v_member_id
    and member.account_status in ('pending_owner_approval','active','suspended')
  for update;
  if not found then
    raise exception 'member cannot request deletion in current state' using errcode = '55000';
  end if;
  insert into cloud_control.deletion_requests (id, member_id, request_kind)
  values (v_deletion_id, v_member_id, 'account');
  update cloud_control.members member set account_status = 'deletion_pending'
  where member.id = v_member_id;
  perform cloud_private.scrub_member_cloud_pii_v2(v_member_id);
  for v_export in
    select export.* from cloud_private.owner_export_preparations export
    where export.member_id = v_member_id and export.state <> 'deleted'
    order by export.prepared_at, export.export_id for update
  loop
    update cloud_private.owner_export_preparations export set
      state = 'deleting', document_json = null,
      safe_failure_code = 'member_deletion_active'
    where export.export_id = v_export.export_id;
    insert into cloud_private.cleanup_queue (
      member_id,object_kind,object_id,object_key_sha256,state,not_before,
      storage_bucket,storage_object_type,exact_object_key,cleanup_reason,
      write_barrier_not_before
    ) values (
      v_member_id,'egress_object',v_export.export_id,
      encode(pg_catalog.sha256(convert_to(v_export.storage_object_key,'UTF8')),'hex'),
      'pending',greatest(statement_timestamp(),v_export.write_not_after + interval '5 minutes'),
      'egress','member_export',v_export.storage_object_key,'owner_requested',
      greatest(statement_timestamp(),v_export.write_not_after + interval '5 minutes')
    ) on conflict (object_kind,object_id) where object_id is not null do nothing;
    update cloud_private.owner_action_requests_v2 request set
      state = 'failed_retryable',result_json = null,result_sha256 = null,completed_at = null
    where request.id = v_export.command_id and request.state <> 'failed_retryable';
  end loop;
  update cloud_control.deletion_requests deletion set
    cloud_state = 'complete',
    cloud_completed_at = coalesce(deletion.cloud_completed_at, statement_timestamp())
  where deletion.id = v_deletion_id;

  for v_job in
    select job.id, job.status from cloud_control.jobs job
    where job.member_id = v_member_id and job.status not in (
      'completed','cancelled','failed_terminal','expired','deleting','deleted'
    )
    order by job.id for update
  loop
    v_status := case
      when v_job.status in ('draft','awaiting_upload','queued_cloud') then 'cancelled'
      when v_job.status = 'quarantined' then 'deleting'
      when v_job.status = 'result_pending_delivery' then 'deleting'
      else 'cancel_requested'
    end;
    if v_job.status <> v_status then
      update cloud_control.jobs job set status = v_status where job.id = v_job.id
      returning job.row_version into v_row_version;
      insert into cloud_control.job_events (
        job_id, member_id, sequence, event_type, safe_stage
      ) values (
        v_job.id, v_member_id, cloud_private.next_job_event_sequence(v_job.id),
        'account_deletion_cancellation', v_status
      );
    else
      select job.row_version into strict v_row_version
      from cloud_control.jobs job where job.id = v_job.id;
    end if;
    if v_status = 'cancel_requested' then
      v_command_sha256 := encode(pg_catalog.sha256(convert_to(
        'agng-account-deletion-cancel-v1|' || v_deletion_id::text || '|' ||
        v_job.id::text || '|' || v_row_version::text || '|' || p_request_sha256,
        'UTF8')), 'hex');
      insert into cloud_private.local_control_commands (
        command_kind, member_id, job_id, command_sha256, target_row_version,
        request_sha256, event_sequence, expires_at
      ) values (
        'cancel_local_job', v_member_id, v_job.id, v_command_sha256,
        v_row_version, p_request_sha256, v_row_version,
        statement_timestamp() + interval '7 days'
      ) on conflict (command_sha256) do nothing;
    end if;
  end loop;
  update cloud_private.provider_execution_authorizations provider_auth
  set settlement_only = true
  where provider_auth.member_id = v_member_id and provider_auth.state = 'authorized';
  insert into cloud_private.retention_tombstones (
    deletion_request_id, pseudonymous_member_sha256, scope
  ) select v_deletion_id, identity.subject_sha256, 'account'
  from cloud_private.identity_mappings identity where identity.member_id = v_member_id;
  insert into cloud_private.idempotency_records (
    member_id, operation, idempotency_key, request_sha256,
    resource_kind, resource_id, expires_at, canonical_response
  ) values (
    v_member_id, 'request_account_deletion', p_idempotency_key,
    p_request_sha256, 'deletion_request', v_deletion_id,
    statement_timestamp() + interval '30 days',
    jsonb_build_object(
      'deletionRequestId', v_deletion_id,
      'created', true,
      'localState', 'pending'
    )
  );
  insert into cloud_private.audit_events (
    member_id, actor_kind, action, resource_kind, resource_id, request_sha256
  ) values (
    v_member_id, 'member', 'account_deletion_requested',
    'deletion_request', v_deletion_id, p_request_sha256
  );
  return query select v_deletion_id, true, 'pending'::text;
end
$function$;

create function cloud_private.admin_initiate_account_deletion_v2(
  p_device_id uuid, p_member_id uuid, p_expected_row_version bigint,
  p_reason_code text, p_idempotency_key text, p_command_sha256 text
)
returns table (
  deletion_request_id uuid, created boolean, member_row_version bigint,
  completed_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_member cloud_control.members%rowtype; v_result record;
  v_existing cloud_private.idempotency_records%rowtype;
  v_completed_at timestamptz;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_expected_row_version < 1 or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid owner deletion initiation' using errcode = '22023';
  end if;
  select record.* into v_existing from cloud_private.idempotency_records record
  where record.member_id = p_member_id
    and record.operation = 'request_account_deletion'
    and record.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_sha256 <> p_command_sha256
      or v_existing.owner_device_id is distinct from p_device_id
      or v_existing.owner_expected_row_version is distinct from p_expected_row_version
      or v_existing.owner_reason_code is distinct from p_reason_code
      or v_existing.owner_command_sha256 is distinct from p_command_sha256
      or v_existing.owner_canonical_response is null then
      raise exception 'owner deletion idempotency conflict' using errcode = '23505';
    end if;
    return query select
      (v_existing.owner_canonical_response ->> 'deletionRequestId')::uuid,
      (v_existing.owner_canonical_response ->> 'created')::boolean,
      (v_existing.owner_canonical_response ->> 'memberRowVersion')::bigint,
      (v_existing.owner_canonical_response ->> 'completedAt')::timestamptz;
    return;
  end if;
  select member.* into v_member from cloud_control.members member
  where member.id = p_member_id for update;
  if not found or v_member.row_version <> p_expected_row_version
    or v_member.account_status not in ('pending_owner_approval','active','suspended') then
    raise exception 'owner deletion target version conflict' using errcode = '40001';
  end if;
  perform pg_catalog.set_config('app.current_member_id', p_member_id::text, true);
  select * into strict v_result from cloud_private.request_account_deletion(
    p_idempotency_key, p_command_sha256
  );
  select member.* into strict v_member from cloud_control.members member
  where member.id = p_member_id;
  insert into cloud_private.audit_events (
    member_id, device_id, actor_kind, action, resource_kind, resource_id,
    reason_code, request_sha256
  ) values (
    p_member_id, p_device_id, 'owner_device', 'account_deletion_initiated',
    'deletion_request', v_result.deletion_request_id, p_reason_code, p_command_sha256
  );
  v_completed_at := statement_timestamp();
  update cloud_private.idempotency_records record set
    owner_device_id = p_device_id,
    owner_expected_row_version = p_expected_row_version,
    owner_reason_code = p_reason_code,
    owner_command_sha256 = p_command_sha256,
    owner_canonical_response = jsonb_build_object(
      'deletionRequestId', v_result.deletion_request_id,
      'created', v_result.created,
      'memberRowVersion', v_member.row_version,
      'completedAt', v_completed_at
    )
  where record.member_id = p_member_id
    and record.operation = 'request_account_deletion'
    and record.idempotency_key = p_idempotency_key
    and record.request_sha256 = p_command_sha256
    and record.owner_canonical_response is null;
  if not found then
    raise exception 'owner deletion receipt completion conflict' using errcode = '40001';
  end if;
  return query select v_result.deletion_request_id::uuid,
    v_result.created::boolean, v_member.row_version, v_completed_at;
end
$function$;

create or replace function cloud_private.finalize_deletion_if_ready_v2(p_deletion_id uuid)
returns boolean language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_deletion cloud_control.deletion_requests%rowtype;
  v_storage_clear boolean;
  v_identity_clear boolean;
  v_execution_clear boolean;
begin
  select deletion.* into v_deletion from cloud_control.deletion_requests deletion
  where deletion.id = p_deletion_id for update;
  if not found then return false; end if;
  perform 1 from cloud_control.members member
  where member.id = v_deletion.member_id for update;
  select not exists (
    select 1 from cloud_control.uploads upload
    where upload.member_id = v_deletion.member_id and (
      upload.state <> 'deleted'
      or (upload.provider_write_capability_not_after is not null and (
        upload.provider_write_barrier_deleted_at is null
        or upload.provider_write_barrier_deleted_at
          < upload.provider_write_capability_not_after + interval '5 minutes'
      ))
    )
  ) and not exists (
    select 1 from cloud_control.artifacts artifact
    where artifact.member_id = v_deletion.member_id and artifact.state <> 'deleted'
  ) and not exists (
    select 1 from cloud_private.egress_delivery_preparations preparation
    where preparation.member_id = v_deletion.member_id and preparation.state <> 'deleted'
  ) and not exists (
    select 1 from cloud_private.owner_export_preparations export
    where export.member_id = v_deletion.member_id and export.state <> 'deleted'
  ) into v_storage_clear;
  select not exists (
    select 1 from cloud_private.identity_mappings identity
    where identity.member_id = v_deletion.member_id
  ) into v_identity_clear;
  select not exists (
    select 1 from cloud_private.job_leases lease
    where lease.member_id = v_deletion.member_id and lease.released_at is null
  ) and not exists (
    select 1 from cloud_private.provider_execution_authorizations provider_auth
    where provider_auth.member_id = v_deletion.member_id
      and provider_auth.state in ('authorized','uncertain')
  ) and not exists (
    select 1 from cloud_control.jobs job
    where job.member_id = v_deletion.member_id and job.status not in (
      'completed','cancelled','failed_terminal','expired','quarantined','deleting','deleted'
    )
  ) into v_execution_clear;
  if v_storage_clear and v_deletion.storage_state <> 'complete' then
    update cloud_control.deletion_requests set storage_state = 'complete'
    where id = p_deletion_id;
  elsif not v_storage_clear and v_deletion.storage_state = 'complete' then
    update cloud_control.deletion_requests set storage_state = 'pending'
    where id = p_deletion_id;
  end if;
  if v_identity_clear and v_deletion.identity_state <> 'not_applicable'
    and v_deletion.identity_state <> 'complete' then
    update cloud_control.deletion_requests set identity_state = 'complete'
    where id = p_deletion_id;
  elsif not v_identity_clear and v_deletion.identity_state = 'complete' then
    update cloud_control.deletion_requests set identity_state = 'pending'
    where id = p_deletion_id;
  end if;
  select deletion.* into strict v_deletion from cloud_control.deletion_requests deletion
  where deletion.id = p_deletion_id;
  if v_deletion.cloud_state = 'complete' and v_storage_clear and v_identity_clear
    and v_execution_clear and v_deletion.local_state in ('not_applicable','acknowledged') then
    update cloud_control.deletion_requests set
      storage_state = 'complete',
      identity_state = case when identity_state = 'not_applicable'
        then identity_state else 'complete' end,
      tombstone_state = 'reconciled',
      completed_at = coalesce(completed_at, statement_timestamp())
    where id = p_deletion_id;
    update cloud_private.retention_tombstones set
      reconciled_at = coalesce(reconciled_at, statement_timestamp())
    where deletion_request_id = p_deletion_id;
    update cloud_control.members set account_status = 'deleted'
    where id = v_deletion.member_id and account_status = 'deletion_pending';
    return true;
  end if;
  return false;
end
$function$;

create function cloud_private.acknowledge_local_deletion_v3(
  p_device_id uuid, p_operation_id uuid, p_idempotency_key text,
  p_request_sha256 text, p_deletion_request_id uuid,
  p_command_sha256 text, p_evidence_sha256 text
)
returns table (deletion_request_id uuid, local_state text, completed boolean)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_receipt record;
  v_command cloud_private.local_control_commands%rowtype;
  v_deletion cloud_control.deletion_requests%rowtype;
  v_authorization cloud_private.provider_execution_authorizations%rowtype;
  v_completed boolean;
  v_response jsonb;
begin
  if p_command_sha256 !~ '^[0-9a-f]{64}$'
    or p_evidence_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid local deletion acknowledgement' using errcode = '22023';
  end if;
  select * into strict v_receipt from cloud_private.begin_device_operation_receipt_v2(
    p_device_id, p_operation_id, 'acknowledge_deletion', p_idempotency_key,
    p_request_sha256, p_deletion_request_id, 0, null
  );
  if not v_receipt.created then
    return query select (v_receipt.canonical_response ->> 'deletionRequestId')::uuid,
      v_receipt.canonical_response ->> 'localState',
      (v_receipt.canonical_response ->> 'completed')::boolean;
    return;
  end if;
  select command.* into v_command from cloud_private.local_control_commands command
  where command.deletion_request_id = p_deletion_request_id
    and command.command_kind = 'delete_local_member_data'
    and command.command_sha256 = p_command_sha256
  for update;
  if not found or v_command.state <> 'leased'
    or v_command.leased_device_id <> p_device_id then
    raise exception 'local deletion command binding mismatch' using errcode = '42501';
  end if;
  select deletion.* into v_deletion from cloud_control.deletion_requests deletion
  where deletion.id = p_deletion_request_id for update;
  if not found or v_deletion.local_state not in ('pending','sent','failed_retryable') then
    raise exception 'deletion is not awaiting local acknowledgment' using errcode = '55000';
  end if;
  for v_authorization in
    select provider_auth.*
    from cloud_private.provider_execution_authorizations provider_auth
    where provider_auth.member_id = v_deletion.member_id
      and provider_auth.state in ('authorized','uncertain')
    order by provider_auth.id for update
  loop
    if v_authorization.state = 'uncertain' then
      if not cloud_private.resolve_provider_uncertainty_accounting_v2(
        v_authorization.id, 'conservative_deletion_maximum', null, null, null, null,
        p_evidence_sha256, null, null
      ) then
        raise exception 'provider uncertainty deletion accounting raced another mutation'
          using errcode = '40001';
      end if;
    elsif not cloud_private.release_provider_execution_authorization_v2(
      v_authorization.id, false
    ) then
      raise exception 'started provider execution must report uncertainty before local deletion'
        using errcode = '42501';
    end if;
  end loop;
  update cloud_control.jobs job set status = 'cancelled'
  where job.member_id = v_deletion.member_id and job.status = 'cancel_requested';
  update cloud_private.job_leases lease set
    released_at = coalesce(lease.released_at, statement_timestamp()),
    release_reason = coalesce(lease.release_reason, 'cancelled')
  where lease.member_id = v_deletion.member_id and lease.released_at is null;
  update cloud_private.job_attempts attempt set
    state = 'cancelled', finished_at = coalesce(finished_at, statement_timestamp())
  where attempt.member_id = v_deletion.member_id
    and attempt.state in ('claimed','accepted_local');
  update cloud_control.deletion_requests set
    local_state = 'acknowledged',
    local_acknowledged_at = coalesce(local_acknowledged_at, statement_timestamp())
  where id = p_deletion_request_id;
  update cloud_private.retention_tombstones tombstone set
    local_acknowledged_at = coalesce(tombstone.local_acknowledged_at, statement_timestamp())
  where tombstone.deletion_request_id = p_deletion_request_id;
  update cloud_private.local_control_commands command set
    state = 'acknowledged', acknowledged_at = statement_timestamp(),
    leased_device_id = null, leased_at = null, request_sha256 = p_request_sha256
  where command.id = v_command.id;
  insert into cloud_private.audit_events (
    member_id, device_id, actor_kind, action, resource_kind, resource_id,
    request_sha256, safe_details
  ) values (
    v_deletion.member_id, p_device_id, 'owner_device',
    'local_deletion_acknowledged', 'deletion_request', p_deletion_request_id,
    p_evidence_sha256, jsonb_build_object('command_sha256', p_command_sha256)
  );
  v_completed := cloud_private.finalize_deletion_if_ready_v2(p_deletion_request_id);
  v_response := jsonb_build_object(
    'deletionRequestId', p_deletion_request_id,
    'localState', 'acknowledged', 'completed', v_completed
  );
  perform cloud_private.complete_device_operation_receipt_v2(
    p_device_id, 'acknowledge_deletion', p_idempotency_key, v_response
  );
  return query select p_deletion_request_id, 'acknowledged'::text, v_completed;
end
$function$;

create function cloud_private.claim_ordinary_storage_cleanup_v2(
  p_lifetime_seconds integer default 120
)
returns table (
  claim_id uuid, cleanup_id uuid, member_id uuid, resource_id uuid,
  storage_bucket text, storage_object_type text, cleanup_reason text,
  cleanup_pass text, exact_object_key text, write_barrier_not_before timestamptz,
  expected_resource_row_version bigint, expected_cleanup_row_version bigint,
  attempt integer, claim_token text, expires_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_queue cloud_private.cleanup_queue%rowtype;
  v_upload cloud_control.uploads%rowtype;
  v_artifact cloud_control.artifacts%rowtype;
  v_export cloud_private.owner_export_preparations%rowtype;
  v_preparation cloud_private.egress_delivery_preparations%rowtype;
  v_claim_id uuid := gen_random_uuid();
  v_claim_token text := encode(gen_random_bytes(32), 'hex');
  v_cleanup_pass text;
  v_target_sha256 text;
  v_resource_row_version bigint;
  v_cleanup_row_version bigint;
  v_attempt integer;
  v_expires_at timestamptz;
begin
  if p_lifetime_seconds not between 60 and 300 then
    raise exception 'invalid storage cleanup claim lifetime' using errcode = '22023';
  end if;
  with expired as (
    update cloud_private.ordinary_storage_cleanup_claims claim set
      state = 'expired', finalized_at = statement_timestamp(), safe_code = 'claim_expired'
    where claim.state = 'leased' and claim.expires_at <= statement_timestamp()
    returning claim.cleanup_id, claim.attempt
  )
  update cloud_private.cleanup_queue queue set
    state = 'failed_retryable', not_before = statement_timestamp()
  where queue.state = 'running' and exists (
    select 1 from expired
    where expired.cleanup_id = queue.id and expired.attempt = queue.attempt_count
  );

  select queue.* into v_queue from cloud_private.cleanup_queue queue
  where queue.object_kind in ('ingress_object','egress_object')
    and queue.state in ('pending','failed_retryable')
    and queue.attempt_count < 10
    and queue.not_before <= statement_timestamp()
    and queue.write_barrier_not_before <= statement_timestamp()
    and queue.storage_bucket is not null
    and queue.storage_object_type is not null
    and queue.exact_object_key is not null
    and queue.object_key_sha256 = encode(pg_catalog.sha256(
      convert_to(queue.exact_object_key, 'UTF8')), 'hex')
    and not exists (
      select 1 from cloud_control.deletion_requests deletion
      where deletion.member_id = queue.member_id and deletion.request_kind = 'account'
        and deletion.completed_at is null
    )
    and (
      (queue.storage_object_type = 'member_upload' and exists (
        select 1 from cloud_control.uploads upload
        where upload.id = queue.object_id and upload.member_id = queue.member_id
          and upload.storage_object_key = queue.exact_object_key
          and upload.state in ('imported','quarantined','expired','deleting')
      )) or
      (queue.storage_object_type = 'result_artifact' and exists (
        select 1 from cloud_control.artifacts artifact
        where artifact.id = queue.object_id and artifact.member_id = queue.member_id
          and artifact.storage_object_key = queue.exact_object_key
          and artifact.state in ('quarantined','deleting')
          and not exists (
            select 1 from cloud_private.egress_delivery_preparations preparation
            where preparation.delivery_id = artifact.id
              and preparation.write_not_after + interval '5 minutes'
                > statement_timestamp()
          )
      )) or
      (queue.storage_object_type = 'member_export' and exists (
        select 1 from cloud_private.owner_export_preparations export
        where export.export_id = queue.object_id and export.member_id = queue.member_id
          and export.storage_object_key = queue.exact_object_key
          and export.state in ('deleting','failed_terminal')
      )) or
      (queue.storage_object_type = 'orphaned_delivery' and exists (
        select 1 from cloud_private.egress_delivery_preparations preparation
        join cloud_control.jobs job on job.id = preparation.job_id
          and job.member_id = preparation.member_id
        where preparation.delivery_id = queue.object_id
          and preparation.member_id = queue.member_id
          and preparation.storage_object_key = queue.exact_object_key
          and preparation.state in ('pending_write','deleting')
          and preparation.write_not_after + interval '5 minutes' <= statement_timestamp()
          and preparation.artifact_id is null
          and job.status in (
            'cancelled','failed_terminal','expired','quarantined','deleting','deleted'
          )
      ))
    )
  order by queue.not_before, queue.created_at, queue.id
  limit 1 for update skip locked;
  if not found then return; end if;

  v_cleanup_pass := case
    when v_queue.storage_object_type = 'member_upload'
      and v_queue.prompt_delete_completed_at is null then 'prompt_delete'
    else 'barrier_sweep'
  end;
  if v_queue.storage_object_type = 'member_upload' then
    select upload.* into strict v_upload from cloud_control.uploads upload
    where upload.id = v_queue.object_id and upload.member_id = v_queue.member_id
      and upload.storage_object_key = v_queue.exact_object_key
    for update;
    v_resource_row_version := v_upload.row_version;
  elsif v_queue.storage_object_type = 'result_artifact' then
    select artifact.* into strict v_artifact from cloud_control.artifacts artifact
    where artifact.id = v_queue.object_id and artifact.member_id = v_queue.member_id
      and artifact.storage_object_key = v_queue.exact_object_key
    for update;
    v_resource_row_version := v_artifact.row_version;
  elsif v_queue.storage_object_type = 'member_export' then
    select export.* into strict v_export
    from cloud_private.owner_export_preparations export
    where export.export_id = v_queue.object_id and export.member_id = v_queue.member_id
      and export.storage_object_key = v_queue.exact_object_key
    for update;
    v_resource_row_version := v_export.row_version;
  else
    select preparation.* into strict v_preparation
    from cloud_private.egress_delivery_preparations preparation
    where preparation.delivery_id = v_queue.object_id
      and preparation.member_id = v_queue.member_id
      and preparation.storage_object_key = v_queue.exact_object_key
      and preparation.artifact_id is null
    for update;
    if v_preparation.write_not_after + interval '5 minutes' > statement_timestamp() then
      raise exception 'orphaned delivery write barrier has not elapsed' using errcode = '42501';
    end if;
    update cloud_private.egress_delivery_preparations preparation set state = 'deleting'
    where preparation.delivery_id = v_preparation.delivery_id
      and preparation.state = 'pending_write'
    returning preparation.row_version into v_resource_row_version;
    v_resource_row_version := coalesce(v_resource_row_version, v_preparation.row_version);
  end if;

  v_attempt := v_queue.attempt_count + 1;
  v_target_sha256 := encode(pg_catalog.sha256(convert_to(
    v_queue.storage_bucket || '|' || v_queue.storage_object_type || '|'
      || v_queue.exact_object_key, 'UTF8')), 'hex');
  v_expires_at := statement_timestamp() + make_interval(secs => p_lifetime_seconds);
  update cloud_private.cleanup_queue queue set
    state = 'running', attempt_count = v_attempt, safe_failure_code = null
  where queue.id = v_queue.id and queue.row_version = v_queue.row_version
  returning queue.row_version into v_cleanup_row_version;
  if not found then raise exception 'storage cleanup claim raced' using errcode = '40001'; end if;
  insert into cloud_private.ordinary_storage_cleanup_claims (
    id, cleanup_id, member_id, resource_id, storage_bucket, storage_object_type,
    exact_object_key, target_sha256, claim_token_sha256,
    expected_resource_row_version, expected_cleanup_row_version, cleanup_pass,
    attempt, expires_at
  ) values (
    v_claim_id, v_queue.id, v_queue.member_id, v_queue.object_id,
    v_queue.storage_bucket, v_queue.storage_object_type, v_queue.exact_object_key,
    v_target_sha256, encode(pg_catalog.sha256(convert_to(v_claim_token, 'UTF8')), 'hex'),
    v_resource_row_version, v_cleanup_row_version, v_cleanup_pass,
    v_attempt, v_expires_at
  );
  return query select v_claim_id, v_queue.id, v_queue.member_id, v_queue.object_id,
    v_queue.storage_bucket, v_queue.storage_object_type, v_queue.cleanup_reason,
    v_cleanup_pass, v_queue.exact_object_key, v_queue.write_barrier_not_before,
    v_resource_row_version, v_cleanup_row_version, v_attempt, v_claim_token, v_expires_at;
end
$function$;

create function cloud_private.complete_ordinary_storage_cleanup_v2(
  p_claim_id uuid, p_claim_token text, p_outcome text, p_safe_code text
)
returns table (
  cleanup_id uuid, resource_id uuid, storage_bucket text, storage_object_type text,
  outcome text, safe_code text, row_version bigint, completed_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_claim cloud_private.ordinary_storage_cleanup_claims%rowtype;
  v_queue cloud_private.cleanup_queue%rowtype;
  v_upload cloud_control.uploads%rowtype;
  v_artifact cloud_control.artifacts%rowtype;
  v_export cloud_private.owner_export_preparations%rowtype;
  v_preparation cloud_private.egress_delivery_preparations%rowtype;
  v_row_version bigint;
  v_completed_at timestamptz;
  v_next_not_before timestamptz;
  v_response jsonb;
begin
  if p_claim_token !~ '^[0-9a-f]{64}$'
    or p_outcome not in ('applied','already_absent')
    or p_safe_code !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'invalid storage cleanup completion' using errcode = '22023';
  end if;
  select claim.* into v_claim from cloud_private.ordinary_storage_cleanup_claims claim
  where claim.id = p_claim_id for update;
  if not found or v_claim.claim_token_sha256 <> encode(pg_catalog.sha256(
      convert_to(p_claim_token, 'UTF8')), 'hex') then
    raise exception 'storage cleanup claim token mismatch' using errcode = '42501';
  end if;
  if v_claim.state = 'complete' then
    if v_claim.outcome <> p_outcome or v_claim.safe_code <> p_safe_code
      or v_claim.canonical_response is null then
      raise exception 'storage cleanup completion idempotency conflict' using errcode = '23505';
    end if;
    return query select
      (v_claim.canonical_response ->> 'cleanupId')::uuid,
      (v_claim.canonical_response ->> 'resourceId')::uuid,
      v_claim.canonical_response ->> 'storageBucket',
      v_claim.canonical_response ->> 'objectType',
      v_claim.canonical_response ->> 'outcome',
      v_claim.canonical_response ->> 'safeCode',
      (v_claim.canonical_response ->> 'rowVersion')::bigint,
      (v_claim.canonical_response ->> 'completedAt')::timestamptz;
    return;
  end if;
  if v_claim.state <> 'leased' or v_claim.expires_at <= statement_timestamp() then
    raise exception 'storage cleanup claim is not active' using errcode = '42501';
  end if;
  select queue.* into v_queue from cloud_private.cleanup_queue queue
  where queue.id = v_claim.cleanup_id for update;
  if not found or v_queue.state <> 'running'
    or v_queue.row_version <> v_claim.expected_cleanup_row_version
    or v_queue.exact_object_key <> v_claim.exact_object_key
    or v_queue.write_barrier_not_before > statement_timestamp() then
    raise exception 'storage cleanup queue binding mismatch' using errcode = '40001';
  end if;

  if v_claim.cleanup_pass = 'prompt_delete' then
    if v_claim.storage_object_type <> 'member_upload'
      or v_queue.prompt_delete_completed_at is not null then
      raise exception 'invalid prompt cleanup pass' using errcode = '23514';
    end if;
    select upload.* into strict v_upload from cloud_control.uploads upload
    where upload.id = v_claim.resource_id and upload.member_id = v_claim.member_id
      and upload.storage_object_key = v_claim.exact_object_key
    for update;
    v_next_not_before := greatest(
      statement_timestamp(),
      coalesce(v_upload.provider_write_capability_not_after + interval '5 minutes',
        statement_timestamp())
    );
    update cloud_private.cleanup_queue queue set
      state = 'pending', not_before = v_next_not_before,
      write_barrier_not_before = v_next_not_before,
      prompt_delete_completed_at = statement_timestamp(),
      completed_at = null, safe_failure_code = null
    where queue.id = v_claim.cleanup_id
    returning queue.row_version into v_row_version;
    v_completed_at := null;
  elsif v_claim.storage_object_type = 'member_upload' then
    select upload.* into strict v_upload from cloud_control.uploads upload
    where upload.id = v_claim.resource_id and upload.member_id = v_claim.member_id
      and upload.storage_object_key = v_claim.exact_object_key
    for update;
    if v_upload.provider_write_capability_not_after is not null
      and v_upload.provider_write_capability_not_after + interval '5 minutes'
        > statement_timestamp() then
      raise exception 'storage cleanup provider-write barrier has not elapsed'
        using errcode = '42501';
    end if;
    if v_upload.state <> 'deleted'
      and v_upload.row_version <> v_claim.expected_resource_row_version then
      raise exception 'storage cleanup upload version conflict' using errcode = '40001';
    end if;
    if v_upload.state = 'deleted' then
      null;
    elsif v_queue.cleanup_reason = 'import_completed' and v_upload.state = 'imported' then
      update cloud_control.uploads upload set
        provider_write_barrier_deleted_at = case
          when upload.provider_write_capability_not_after is null then null
          else statement_timestamp()
        end
      where upload.id = v_upload.id;
    else
      update cloud_control.uploads upload set
        state = 'deleted', original_display_name = 'deleted-upload',
        detected_media_type = null, actual_bytes = null, sha256 = null,
        imported_at = null, deleted_at = coalesce(upload.deleted_at, statement_timestamp()),
        provider_write_barrier_deleted_at = case
          when upload.provider_write_capability_not_after is null
            then upload.provider_write_barrier_deleted_at
          else statement_timestamp()
        end
      where upload.id = v_upload.id;
      update cloud_control.upload_manifests manifest set
        validation_state = 'deleted', actual_sha256 = null, actual_bytes = null
      where manifest.upload_id = v_upload.id and manifest.member_id = v_upload.member_id;
    end if;
    v_completed_at := statement_timestamp();
    update cloud_private.cleanup_queue queue set
      state = 'complete', completed_at = v_completed_at, safe_failure_code = null
    where queue.id = v_claim.cleanup_id
    returning queue.row_version into v_row_version;
  elsif v_claim.storage_object_type = 'result_artifact' then
    select artifact.* into strict v_artifact from cloud_control.artifacts artifact
    where artifact.id = v_claim.resource_id and artifact.member_id = v_claim.member_id
      and artifact.storage_object_key = v_claim.exact_object_key
    for update;
    if v_artifact.state <> 'deleted'
      and v_artifact.row_version <> v_claim.expected_resource_row_version then
      raise exception 'storage cleanup artifact version conflict' using errcode = '40001';
    end if;
    if v_artifact.state <> 'deleted' then
      update cloud_control.artifacts artifact set
        state = 'deleted', provenance_summary = '{}'::jsonb,
        deleted_at = coalesce(artifact.deleted_at, statement_timestamp())
      where artifact.id = v_artifact.id;
    end if;
    update cloud_private.egress_delivery_preparations preparation set
      state = 'deleted', deleted_at = coalesce(preparation.deleted_at, statement_timestamp())
    where preparation.delivery_id = v_claim.resource_id
      and preparation.member_id = v_claim.member_id
      and preparation.storage_object_key = v_claim.exact_object_key
      and preparation.state <> 'deleted';
    v_completed_at := statement_timestamp();
    update cloud_private.cleanup_queue queue set
      state = 'complete', completed_at = v_completed_at, safe_failure_code = null
    where queue.id = v_claim.cleanup_id
    returning queue.row_version into v_row_version;
  elsif v_claim.storage_object_type = 'member_export' then
    select export.* into strict v_export
    from cloud_private.owner_export_preparations export
    where export.export_id = v_claim.resource_id
      and export.member_id = v_claim.member_id
      and export.storage_object_key = v_claim.exact_object_key
    for update;
    if v_export.state <> 'deleted'
      and v_export.row_version <> v_claim.expected_resource_row_version then
      raise exception 'storage cleanup member export version conflict' using errcode = '40001';
    end if;
    if v_export.state <> 'deleted' then
      update cloud_private.owner_export_preparations export set
        state = 'deleted', document_json = null,
        deleted_at = coalesce(export.deleted_at, statement_timestamp())
      where export.export_id = v_export.export_id;
    end if;
    v_completed_at := statement_timestamp();
    update cloud_private.cleanup_queue queue set
      state = 'complete', completed_at = v_completed_at, safe_failure_code = null
    where queue.id = v_claim.cleanup_id
    returning queue.row_version into v_row_version;
  else
    select preparation.* into strict v_preparation
    from cloud_private.egress_delivery_preparations preparation
    where preparation.delivery_id = v_claim.resource_id
      and preparation.member_id = v_claim.member_id
      and preparation.storage_object_key = v_claim.exact_object_key
      and preparation.artifact_id is null
    for update;
    if v_preparation.state <> 'deleted'
      and v_preparation.row_version <> v_claim.expected_resource_row_version then
      raise exception 'storage cleanup preparation version conflict' using errcode = '40001';
    end if;
    if v_preparation.state <> 'deleted' then
      update cloud_private.egress_delivery_preparations preparation set
        state = 'deleted', deleted_at = coalesce(preparation.deleted_at, statement_timestamp())
      where preparation.delivery_id = v_preparation.delivery_id;
    end if;
    v_completed_at := statement_timestamp();
    update cloud_private.cleanup_queue queue set
      state = 'complete', completed_at = v_completed_at, safe_failure_code = null
    where queue.id = v_claim.cleanup_id
    returning queue.row_version into v_row_version;
  end if;

  v_response := jsonb_build_object(
    'cleanupId', v_claim.cleanup_id,
    'resourceId', v_claim.resource_id,
    'storageBucket', v_claim.storage_bucket,
    'objectType', v_claim.storage_object_type,
    'outcome', p_outcome,
    'safeCode', p_safe_code,
    'rowVersion', v_row_version,
    'completedAt', v_completed_at
  );
  update cloud_private.ordinary_storage_cleanup_claims claim set
    state = 'complete', outcome = p_outcome, safe_code = p_safe_code,
    finalized_at = statement_timestamp(), canonical_response = v_response
  where claim.id = p_claim_id and claim.state = 'leased';
  return query select v_claim.cleanup_id, v_claim.resource_id, v_claim.storage_bucket,
    v_claim.storage_object_type, p_outcome, p_safe_code, v_row_version, v_completed_at;
end
$function$;

create function cloud_private.fail_ordinary_storage_cleanup_v2(
  p_claim_id uuid, p_claim_token text, p_safe_code text
)
returns table (
  cleanup_id uuid, resource_id uuid, storage_bucket text, storage_object_type text,
  outcome text, safe_code text, row_version bigint, completed_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_claim cloud_private.ordinary_storage_cleanup_claims%rowtype;
  v_queue cloud_private.cleanup_queue%rowtype;
  v_queue_state text;
  v_outcome text;
  v_row_version bigint;
  v_response jsonb;
begin
  if p_claim_token !~ '^[0-9a-f]{64}$'
    or p_safe_code !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'invalid storage cleanup failure' using errcode = '22023';
  end if;
  select claim.* into v_claim from cloud_private.ordinary_storage_cleanup_claims claim
  where claim.id = p_claim_id for update;
  if not found or v_claim.claim_token_sha256 <> encode(pg_catalog.sha256(
      convert_to(p_claim_token, 'UTF8')), 'hex') then
    raise exception 'storage cleanup claim token mismatch' using errcode = '42501';
  end if;
  if v_claim.state = 'retry_scheduled' then
    if v_claim.safe_code <> p_safe_code or v_claim.canonical_response is null then
      raise exception 'storage cleanup failure idempotency conflict' using errcode = '23505';
    end if;
    return query select
      (v_claim.canonical_response ->> 'cleanupId')::uuid,
      (v_claim.canonical_response ->> 'resourceId')::uuid,
      v_claim.canonical_response ->> 'storageBucket',
      v_claim.canonical_response ->> 'objectType',
      v_claim.canonical_response ->> 'outcome',
      v_claim.canonical_response ->> 'safeCode',
      (v_claim.canonical_response ->> 'rowVersion')::bigint,
      (v_claim.canonical_response ->> 'completedAt')::timestamptz;
    return;
  end if;
  if v_claim.state <> 'leased' then
    raise exception 'storage cleanup claim cannot fail' using errcode = '42501';
  end if;
  select queue.* into strict v_queue from cloud_private.cleanup_queue queue
  where queue.id = v_claim.cleanup_id for update;
  if v_queue.state <> 'running'
    or v_queue.row_version <> v_claim.expected_cleanup_row_version then
    raise exception 'storage cleanup failure queue binding mismatch' using errcode = '40001';
  end if;
  v_queue_state := case when v_claim.attempt >= 10
    then 'failed_terminal' else 'failed_retryable' end;
  v_outcome := case when v_queue_state = 'failed_terminal'
    then 'failed_terminal' else 'retry_scheduled' end;
  update cloud_private.cleanup_queue queue set
    state = v_queue_state, safe_failure_code = p_safe_code,
    not_before = case when v_queue_state = 'failed_retryable'
      then statement_timestamp() + make_interval(
        secs => least(3600, 30 * power(2, least(v_claim.attempt - 1, 6))::integer)
      )
      else queue.not_before end
  where queue.id = v_claim.cleanup_id
  returning queue.row_version into v_row_version;
  v_response := jsonb_build_object(
    'cleanupId', v_claim.cleanup_id,
    'resourceId', v_claim.resource_id,
    'storageBucket', v_claim.storage_bucket,
    'objectType', v_claim.storage_object_type,
    'outcome', v_outcome,
    'safeCode', p_safe_code,
    'rowVersion', v_row_version,
    'completedAt', null
  );
  update cloud_private.ordinary_storage_cleanup_claims claim set
    state = 'retry_scheduled', safe_code = p_safe_code,
    finalized_at = statement_timestamp(), canonical_response = v_response
  where claim.id = p_claim_id and claim.state = 'leased';
  return query select v_claim.cleanup_id, v_claim.resource_id,
    v_claim.storage_bucket, v_claim.storage_object_type, v_outcome,
    p_safe_code, v_row_version, null::timestamptz;
end
$function$;

create function cloud_private.cleanup_expired_pairing_material_v2(p_limit integer default 100)
returns integer language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_count integer;
  v_authorization cloud_private.device_key_ceremony_authorizations%rowtype;
  v_authority cloud_private.device_key_ceremony_owner_authorities%rowtype;
  v_device cloud_private.bridge_devices%rowtype;
  v_key cloud_private.device_key_versions%rowtype;
  v_restored_row_version bigint;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid pairing material cleanup limit' using errcode = '22023';
  end if;
  with expired as (
    select session.id from cloud_private.pairing_sessions session
    where session.expires_at + interval '1 day' <= statement_timestamp()
    order by session.expires_at, session.id limit p_limit for update skip locked
  )
  delete from cloud_private.pairing_sessions session using expired
  where session.id = expired.id;
  get diagnostics v_count = row_count;

  -- An expired ceremony has not installed its proposed key. Restore the exact prior
  -- device/key tuple before expiring the authorization so a fresh, independently
  -- authorized recovery can start. Every transition is fenced by the immutable
  -- authorization identity; an inconsistent state aborts maintenance fail-closed.
  for v_authorization in
    select authz.* from cloud_private.device_key_ceremony_authorizations authz
    where authz.state='authorized' and authz.expires_at<=statement_timestamp()
    order by authz.expires_at,authz.authorization_id
    limit p_limit for update skip locked
  loop
    select device.* into v_device from cloud_private.bridge_devices device
    where device.id=v_authorization.device_id for update;
    if not found or v_device.current_key_version<>v_authorization.current_key_version then
      raise exception 'expired device-key ceremony device state conflict'
        using errcode='40001';
    end if;
    select key.* into v_key from cloud_private.device_key_versions key
    where key.device_id=v_authorization.device_id
      and key.key_version=v_authorization.current_key_version for update;
    if not found then
      raise exception 'expired device-key ceremony prior key is missing'
        using errcode='40001';
    end if;

    if v_authorization.ceremony_kind='re_pair' then
      if v_device.status<>'rotating'
        or v_device.row_version<>v_authorization.expected_device_row_version
        or v_key.state<>'revoked'
        or v_key.revoked_at is null
        or v_key.rotation_evidence_sha256 is distinct from v_authorization.command_sha256 then
        raise exception 'expired repair ceremony rollback state conflict'
          using errcode='40001';
      end if;
      update cloud_private.device_key_versions key set
        state='active',revoked_at=null,rotation_evidence_sha256=null
      where key.device_id=v_authorization.device_id
        and key.key_version=v_authorization.current_key_version
        and key.state='revoked' and key.revoked_at is not null
        and key.rotation_evidence_sha256=v_authorization.command_sha256;
      if not found then
        raise exception 'expired repair ceremony key rollback conflict'
          using errcode='40001';
      end if;
      update cloud_private.bridge_devices device set
        status='active',revoked_at=null,revoke_reason=null
      where device.id=v_authorization.device_id
        and device.status='rotating'
        and device.current_key_version=v_authorization.current_key_version
        and device.row_version=v_authorization.expected_device_row_version
      returning device.row_version into v_restored_row_version;
      if not found
        or v_restored_row_version<>v_authorization.expected_device_row_version+1 then
        raise exception 'expired repair ceremony device rollback conflict'
          using errcode='40001';
      end if;
      insert into cloud_private.audit_events (
        device_id,actor_kind,action,resource_kind,resource_id,reason_code,request_sha256
      ) values (
        v_authorization.device_id,'system','device_key_ceremony_expired_rolled_back',
        'device',v_authorization.device_id,'ceremony_expired',v_authorization.command_sha256
      );
    elsif v_device.status='rotating' then
      if v_device.row_version<>v_authorization.expected_device_row_version+1
        or v_key.state<>'active' then
        raise exception 'expired rotation ceremony rollback state conflict'
          using errcode='40001';
      end if;
      update cloud_private.bridge_devices device set status='active',revoke_reason=null
      where device.id=v_authorization.device_id and device.status='rotating'
        and device.current_key_version=v_authorization.current_key_version
        and device.row_version=v_authorization.expected_device_row_version+1;
      if not found then
        raise exception 'expired rotation ceremony device rollback conflict'
          using errcode='40001';
      end if;
    elsif v_device.status<>'active'
      or v_device.row_version<>v_authorization.expected_device_row_version
      or v_key.state<>'active' then
      raise exception 'expired unused rotation authorization state conflict'
        using errcode='40001';
    end if;

    update cloud_private.device_key_ceremony_sessions session set state='expired'
    where session.authorization_id=v_authorization.authorization_id
      and session.state in ('pending','challenged');
    update cloud_private.device_key_ceremony_authorizations authz set state='expired'
    where authz.authorization_id=v_authorization.authorization_id
      and authz.state='authorized';
    if not found then
      raise exception 'device-key ceremony authorization expiry conflict'
        using errcode='40001';
    end if;
    v_count := v_count + 1;
  end loop;

  delete from cloud_private.device_key_ceremony_authorizations authz
  where authz.state='expired'
    and authz.expires_at+interval '1 day'<=statement_timestamp();

  -- Identity and provider-dashboard repair staging revokes the old key before the
  -- browser receives an authorization. Expiry must therefore roll that staging
  -- mutation back atomically; merely expiring the authority strands the device.
  for v_authority in
    select authority.* from cloud_private.device_key_ceremony_owner_authorities authority
    where authority.state='pending' and authority.expires_at<=statement_timestamp()
    order by authority.expires_at,authority.command_id
    limit p_limit for update skip locked
  loop
    select device.* into v_device from cloud_private.bridge_devices device
    where device.id=v_authority.device_id for update;
    if not found or v_device.current_key_version<>v_authority.current_key_version then
      raise exception 'expired device-key authority device state conflict'
        using errcode='40001';
    end if;
    select key.* into v_key from cloud_private.device_key_versions key
    where key.device_id=v_authority.device_id
      and key.key_version=v_authority.current_key_version for update;
    if not found then
      raise exception 'expired device-key authority prior key is missing'
        using errcode='40001';
    end if;

    if v_authority.ceremony_kind='re_pair' then
      if v_device.status<>'rotating'
        or v_device.row_version<>v_authority.expected_device_row_version
        or v_key.state<>'revoked'
        or v_key.revoked_at is null
        or v_key.rotation_evidence_sha256 is distinct from v_authority.command_sha256 then
        raise exception 'expired repair authority rollback state conflict'
          using errcode='40001';
      end if;
      update cloud_private.device_key_versions key set
        state='active',revoked_at=null,rotation_evidence_sha256=null
      where key.device_id=v_authority.device_id
        and key.key_version=v_authority.current_key_version
        and key.state='revoked' and key.revoked_at is not null
        and key.rotation_evidence_sha256=v_authority.command_sha256;
      if not found then
        raise exception 'expired repair authority key rollback conflict'
          using errcode='40001';
      end if;
      update cloud_private.bridge_devices device set
        status='active',revoked_at=null,revoke_reason=null
      where device.id=v_authority.device_id and device.status='rotating'
        and device.current_key_version=v_authority.current_key_version
        and device.row_version=v_authority.expected_device_row_version
      returning device.row_version into v_restored_row_version;
      if not found or v_restored_row_version<>v_authority.expected_device_row_version+1 then
        raise exception 'expired repair authority device rollback conflict'
          using errcode='40001';
      end if;
      insert into cloud_private.audit_events (
        device_id,actor_kind,action,resource_kind,resource_id,reason_code,request_sha256
      ) values (
        v_authority.device_id,'system','device_repair_authority_expired_rolled_back',
        'device',v_authority.device_id,'ceremony_expired',v_authority.command_sha256
      );
    elsif v_device.status<>'active'
      or v_device.row_version<>v_authority.expected_device_row_version
      or v_key.state<>'active' then
      raise exception 'expired rotation authority state conflict'
        using errcode='40001';
    end if;

    update cloud_private.device_key_ceremony_owner_authorities authority set state='expired'
    where authority.command_id=v_authority.command_id and authority.state='pending';
    if not found then
      raise exception 'device-key authority expiry conflict' using errcode='40001';
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$function$;

create function cloud_private.prepare_stale_egress_cleanup_v2(p_limit integer default 100)
returns integer language plpgsql volatile security definer set search_path = ''
as $function$
declare v_preparation cloud_private.egress_delivery_preparations%rowtype;
  v_count integer := 0;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid stale egress cleanup limit' using errcode = '22023';
  end if;
  for v_preparation in
    select preparation.* from cloud_private.egress_delivery_preparations preparation
    join cloud_control.jobs job on job.id = preparation.job_id
      and job.member_id = preparation.member_id
    where preparation.state = 'pending_write'
      and preparation.write_not_after + interval '5 minutes' <= statement_timestamp()
      and preparation.artifact_id is null
      and job.status in (
        'cancelled','failed_terminal','expired','quarantined','deleting','deleted'
      )
    order by preparation.write_not_after, preparation.delivery_id
    limit p_limit for update skip locked
  loop
    insert into cloud_private.cleanup_queue (
      member_id, object_kind, object_id, object_key_sha256, not_before,
      storage_bucket, storage_object_type, exact_object_key, cleanup_reason,
      write_barrier_not_before
    ) values (
      v_preparation.member_id, 'egress_object', v_preparation.delivery_id,
      encode(pg_catalog.sha256(convert_to(v_preparation.storage_object_key, 'UTF8')), 'hex'),
      v_preparation.write_not_after + interval '5 minutes', 'egress',
      'orphaned_delivery', v_preparation.storage_object_key, 'orphaned_delivery',
      v_preparation.write_not_after + interval '5 minutes'
    ) on conflict (object_kind, object_id) where object_id is not null do nothing;
    update cloud_private.egress_delivery_preparations preparation set state = 'deleting'
    where preparation.delivery_id = v_preparation.delivery_id
      and preparation.state = 'pending_write';
    if found then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end
$function$;

create function cloud_private.run_cloud_maintenance_v2(p_limit integer default 100)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare v_jobs integer; v_retention integer; v_quota integer; v_provider integer;
  v_nonces integer; v_pairing integer; v_egress integer; v_exports integer;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid aggregate maintenance limit' using errcode = '22023';
  end if;
  v_jobs := cloud_private.reconcile_expired_jobs_v2(p_limit);
  v_retention := cloud_private.cleanup_global_retention_v2(p_limit);
  v_quota := cloud_private.expire_quota_reservations_v2(p_limit);
  v_provider := cloud_private.expire_provider_execution_authorizations_v2(p_limit);
  v_nonces := cloud_private.cleanup_expired_device_nonces(p_limit);
  v_pairing := cloud_private.cleanup_expired_pairing_material_v2(p_limit);
  v_egress := cloud_private.prepare_stale_egress_cleanup_v2(p_limit);
  v_exports := cloud_private.prepare_expired_owner_exports_v2(p_limit);
  return jsonb_build_object(
    'jobsExpiredOrCancellationRequested', v_jobs,
    'retentionTransitions', v_retention,
    'quotaReservationsExpired', v_quota,
    'providerAuthorizationsReleased', v_provider,
    'deviceNoncesDeleted', v_nonces,
    'pairingRecordsDeleted', v_pairing,
    'egressPreparationsQueuedForDeletion', v_egress,
    'ownerExportsQueuedForDeletion', v_exports,
    'affected', v_jobs + v_retention + v_quota + v_provider + v_nonces + v_pairing
      + v_egress + v_exports
  );
end
$function$;

-- The station snapshot is an authoritative pseudonymous mirror. It carries complete signed policy
-- manifests and monotonic change markers, but never identity subjects, email, object paths, or
-- corpus/request/result bodies.
create or replace function cloud_private.fetch_control_snapshot_v2(
  p_device_id uuid, p_cursor bigint, p_limit integer
)
returns jsonb language plpgsql stable security definer set search_path = ''
as $function$
declare
  v_generated_at timestamptz := statement_timestamp();
  v_next_cursor bigint; v_body jsonb;
  v_global jsonb; v_quotas jsonb; v_members jsonb; v_uploads jsonb; v_jobs jsonb;
  v_devices jsonb; v_profiles jsonb; v_releases jsonb; v_deletions jsonb;
  v_outbox jsonb; v_tombstones jsonb;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_limit not between 1 and 50 or p_cursor < 0 then
    raise exception 'invalid control snapshot cursor' using errcode = '22023';
  end if;
  select coalesce(max(page.sequence), p_cursor) into v_next_cursor from (
    select change.sequence from cloud_private.control_change_log change
    where change.sequence > p_cursor order by change.sequence limit p_limit
  ) page;
  select jsonb_strip_nulls(jsonb_build_object(
    'rowVersion', controls.row_version, 'intakeState', controls.intake_state,
    'providerSpendPaused', controls.provider_spend_paused,
    'safetyState', controls.safety_state,
    'usageAllocationUnits', controls.usage_allocation_units,
    'usageConsumedUnits', controls.usage_consumed_units,
    'currentPrivacyVersion', controls.current_privacy_version,
    'currentTermsVersion', controls.current_terms_version,
    'updatedAt', controls.updated_at
  )) into strict v_global from cloud_control.global_controls controls where controls.singleton;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_quotas from (
    select quota.id, coalesce(quota.retired_at, quota.created_at) updated_at,
      jsonb_build_object(
        'id', quota.id, 'rowVersion', quota.row_version,
        'updatedAt', coalesce(quota.retired_at, quota.created_at),
        'code', quota.code, 'version', quota.version, 'state', quota.state,
        'definitionChecksum', quota.definition_checksum,
        'maxFileBytes', quota.max_file_bytes, 'maxFilesPerJob', quota.max_files_per_job,
        'maxPendingIngressBytes', quota.max_pending_ingress_bytes,
        'maxRetainedSources', quota.max_retained_sources,
        'maxActiveJobs', quota.max_active_jobs,
        'maxQueuedOrRunningJobs', quota.max_queued_or_running_jobs,
        'maxProviderJobsPerDay', quota.max_provider_jobs_per_day,
        'maxResultBytes', quota.max_result_bytes,
        'providerTokenLimit', quota.provider_token_limit,
        'providerBudgetMicrousd', quota.provider_budget_microusd
      ) payload
    from cloud_control.quota_profiles quota
    where exists (select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'quota_profile' and change.resource_id = quota.id)
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_members from (
    select member.id, member.updated_at,
      jsonb_strip_nulls(jsonb_build_object(
        'id', member.id, 'rowVersion', member.row_version,
        'updatedAt', member.updated_at, 'status', member.account_status,
        'quotaProfileId', quota.id, 'quotaProfileVersion', quota.version,
        'quotaDefinitionChecksum', quota.definition_checksum,
        'providerAllowance', case when quota.id is null then null else jsonb_build_object(
          'jobsPerDay', quota.max_provider_jobs_per_day,
          'tokensPerDay', quota.provider_token_limit,
          'budgetMicrousd', quota.provider_budget_microusd,
          'enabled', quota.state = 'active' and quota.max_provider_jobs_per_day > 0
            and quota.provider_token_limit > 0 and quota.provider_budget_microusd > 0
        ) end
      )) payload
    from cloud_control.members member
    left join cloud_control.quota_profiles quota on quota.id = member.quota_profile_id
    where exists (select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'member' and change.resource_id = member.id)
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_uploads from (
    select upload.id, upload.updated_at,
      jsonb_build_object('id', upload.id, 'rowVersion', upload.row_version,
        'updatedAt', upload.updated_at, 'memberId', upload.member_id,
        'state', upload.state) payload
    from cloud_control.uploads upload where exists (
      select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'upload' and change.resource_id = upload.id)
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_jobs from (
    select job.id, job.updated_at,
      jsonb_build_object('id', job.id, 'rowVersion', job.row_version,
        'updatedAt', job.updated_at, 'memberId', job.member_id,
        'state', job.status, 'providerBearing', job.provider_bearing) payload
    from cloud_control.jobs job where exists (
      select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'job' and change.resource_id = job.id)
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_devices from (
    select device.id, coalesce(device.revoked_at, device.paired_at, device.created_at) updated_at,
      jsonb_build_object('id', device.id, 'rowVersion', device.row_version,
        'updatedAt', coalesce(device.revoked_at, device.paired_at, device.created_at),
        'status', case device.status when 'pending' then 'enrollment_pending'
          when 'rotating' then 'rotation_pending' else device.status end,
        'keyVersion', device.current_key_version) payload
    from cloud_private.bridge_devices device where exists (
      select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'device' and change.resource_id = device.id)
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_profiles from (
    select profile.id, coalesce(profile.revoked_at, profile.effective_at, profile.created_at) updated_at,
      jsonb_build_object(
        'id', profile.id, 'rowVersion', profile.row_version,
        'updatedAt', coalesce(profile.revoked_at, profile.effective_at, profile.created_at),
        'familyId', profile.family_id, 'version', profile.version,
        'state', profile.state, 'checksum', profile.checksum,
        'displayName', profile.opaque_name,
        'allowedSourceModes', profile.allowed_source_modes,
        'allowedRequestKinds', profile.allowed_request_kinds,
        'retrievalLimit', profile.retrieval_limit,
        'outputCharacterLimit', profile.output_character_limit,
        'citationExcerptLimit', profile.citation_excerpt_limit,
        'providerTokenLimit', profile.provider_token_limit,
        'providerBudgetMicrousd', profile.provider_budget_microusd,
        'semanticProcessingAllowed', profile.semantic_processing_allowed,
        'ontologyChecksum', profile.ontology_checksum,
        'terminologyChecksum', profile.terminology_checksum,
        'readingProtocolChecksum', profile.reading_protocol_checksum,
        'systemPromptChecksum', profile.system_prompt_checksum,
        'modelPolicy', jsonb_build_object(
          'policyVersion', 'agng-model-policy-v1', 'id', profile.model_policy_id,
          'model', profile.model_name,
          'inputMicrousdPerMillionTokens', profile.input_microusd_per_million_tokens,
          'outputMicrousdPerMillionTokens', profile.output_microusd_per_million_tokens,
          'checksum', profile.model_policy_checksum),
        'maxInputTokens', profile.max_input_tokens,
        'maxOutputTokens', profile.max_output_tokens
      ) payload
    from cloud_control.public_processing_profiles profile where exists (
      select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'processing_profile' and change.resource_id = profile.id)
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_releases from (
    select release.id, coalesce(release.revoked_at, release.effective_at, release.created_at) updated_at,
      jsonb_build_object(
        'id', release.id, 'rowVersion', release.row_version,
        'updatedAt', coalesce(release.revoked_at, release.effective_at, release.created_at),
        'familyId', release.family_id,
        'processingProfileId', release.processing_profile_id,
        'version', release.version, 'state', release.state,
        'checksum', release.checksum, 'sourceCount', release.source_count,
        'aliases', coalesce((select jsonb_agg(jsonb_build_object(
          'aliasId', alias.id, 'opaqueAlias', alias.opaque_alias,
          'publicTitle', alias.public_title, 'revisionChecksum', alias.revision_checksum,
          'citationExcerptLimit', alias.citation_excerpt_limit
        ) order by alias.opaque_alias, alias.id)
        from cloud_control.published_source_aliases alias
        where alias.release_id = release.id), '[]'::jsonb)
      ) payload
    from cloud_control.published_source_releases release where exists (
      select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'source_release' and change.resource_id = release.id)
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_deletions from (
    select deletion.id, coalesce(deletion.completed_at, deletion.requested_at) updated_at,
      jsonb_build_object('id', deletion.id, 'rowVersion', deletion.row_version,
        'updatedAt', coalesce(deletion.completed_at, deletion.requested_at),
        'memberId', deletion.member_id, 'cloudState', deletion.cloud_state,
        'storageState', deletion.storage_state, 'identityState', deletion.identity_state,
        'localState', deletion.local_state) payload
    from cloud_control.deletion_requests deletion where exists (
      select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'deletion' and change.resource_id = deletion.id)
  ) row;
  select coalesce(jsonb_agg(row.payload order by row.updated_at, row.id), '[]'::jsonb)
  into v_outbox from (
    select command.id, coalesce(command.acknowledged_at, command.leased_at, command.issued_at) updated_at,
      jsonb_build_object('id', command.id, 'rowVersion', command.row_version,
        'updatedAt', coalesce(command.acknowledged_at, command.leased_at, command.issued_at),
        'commandKind', command.command_kind, 'state', command.state,
        'targetId', coalesce(command.job_id, command.deletion_request_id)) payload
    from cloud_private.local_control_commands command where exists (
      select 1 from cloud_private.control_change_log change
      where change.sequence > p_cursor and change.sequence <= v_next_cursor
        and change.resource_kind = 'outbox' and change.resource_id = command.id)
  ) row;
  select coalesce(jsonb_agg(jsonb_build_object(
    'sequence', change.sequence::text, 'resourceKind', change.resource_kind,
    'resourceId', change.resource_id, 'rowVersion', change.row_version,
    'changedAt', change.changed_at
  ) order by change.sequence), '[]'::jsonb) into v_tombstones
  from cloud_private.control_change_log change
  where change.sequence > p_cursor and change.sequence <= v_next_cursor;
  v_body := jsonb_build_object(
    'snapshotVersion', 'agng-control-snapshot-v1', 'generatedAt', v_generated_at,
    'nextCursor', v_next_cursor::text, 'globalControls', v_global,
    'quotaProfiles', v_quotas, 'members', v_members, 'uploads', v_uploads,
    'jobs', v_jobs, 'devices', v_devices, 'processingProfiles', v_profiles,
    'sourceReleases', v_releases, 'deletions', v_deletions, 'outbox', v_outbox,
    'tombstones', v_tombstones
  );
  return v_body;
end
$function$;

-- Owner member mutations use a durable exact receipt. The earlier owner_admin_commands relation
-- remains audit history, but it cannot recover the committed row version after a lost response.
create table cloud_private.owner_member_operation_receipts_v2 (
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  operation text not null check (operation in ('set_member_status','assign_quota_profile')),
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  command_sha256 text not null check (command_sha256 ~ '^[0-9a-f]{64}$'),
  member_id uuid not null references cloud_control.members(id) on delete restrict,
  expected_row_version bigint not null check (expected_row_version > 0),
  target_sha256 text not null check (target_sha256 ~ '^[0-9a-f]{64}$'),
  reason_code text not null check (reason_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  canonical_response jsonb check (
    canonical_response is null or (
      jsonb_typeof(canonical_response) = 'object'
      and octet_length(canonical_response::text) <= 2048
    )
  ),
  created_at timestamptz not null default statement_timestamp(),
  completed_at timestamptz,
  primary key (device_id, operation, idempotency_key),
  unique (device_id, idempotency_key),
  check ((canonical_response is null) = (completed_at is null))
);

create function cloud_private.admin_set_member_status_v2(
  p_device_id uuid,p_member_id uuid,p_expected_row_version bigint,
  p_target_status text,p_reason_code text,p_idempotency_key text,p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path=''
as $function$
declare
  v_receipt cloud_private.owner_member_operation_receipts_v2%rowtype;
  v_member cloud_control.members%rowtype;
  v_inserted integer; v_operation text; v_row_version bigint; v_response jsonb;
  v_target_sha256 text;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_member_id is null or p_expected_row_version < 1
    or p_target_status not in ('active','suspended')
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid owner member-status command' using errcode='22023';
  end if;
  v_target_sha256:=encode(pg_catalog.sha256(convert_to(p_target_status,'UTF8')),'hex');
  insert into cloud_private.owner_member_operation_receipts_v2 (
    device_id,operation,idempotency_key,command_sha256,member_id,
    expected_row_version,target_sha256,reason_code
  ) values (
    p_device_id,'set_member_status',p_idempotency_key,p_command_sha256,p_member_id,
    p_expected_row_version,v_target_sha256,p_reason_code
  ) on conflict (device_id,operation,idempotency_key) do nothing;
  get diagnostics v_inserted=row_count;
  select receipt.* into strict v_receipt
  from cloud_private.owner_member_operation_receipts_v2 receipt
  where receipt.device_id=p_device_id and receipt.operation='set_member_status'
    and receipt.idempotency_key=p_idempotency_key for update;
  if v_receipt.command_sha256<>p_command_sha256 or v_receipt.member_id<>p_member_id
    or v_receipt.expected_row_version<>p_expected_row_version
    or v_receipt.target_sha256<>v_target_sha256 or v_receipt.reason_code<>p_reason_code then
    raise exception 'owner member-status idempotency conflict' using errcode='23505';
  end if;
  if v_inserted=0 then
    if v_receipt.canonical_response is null then
      raise exception 'owner member-status receipt is incomplete' using errcode='40001';
    end if;
    return (v_receipt.canonical_response->>'rowVersion')::bigint;
  end if;
  select member.* into v_member from cloud_control.members member
  where member.id=p_member_id for update;
  if not found or v_member.row_version<>p_expected_row_version then
    raise exception 'member version conflict' using errcode='40001';
  end if;
  if not (
    (p_target_status='active' and v_member.account_status in ('pending_owner_approval','suspended'))
    or (p_target_status='suspended'
      and v_member.account_status in ('pending_owner_approval','active'))
  ) then
    raise exception 'member status transition is not permitted' using errcode='42501';
  end if;
  v_operation:=case when p_target_status='active' then
    case when v_member.account_status='pending_owner_approval'
      then 'approve_member' else 'reactivate_member' end
    else 'suspend_member' end;
  update cloud_control.members member set account_status=p_target_status
  where member.id=p_member_id and member.row_version=p_expected_row_version
  returning member.row_version into v_row_version;
  if not found then raise exception 'member version conflict' using errcode='40001'; end if;
  insert into cloud_private.owner_admin_commands (
    device_id,member_id,operation,idempotency_key,reason_code,command_sha256
  ) values (
    p_device_id,p_member_id,v_operation,p_idempotency_key,p_reason_code,p_command_sha256
  );
  v_response:=jsonb_build_object(
    'memberId',p_member_id,'targetStatus',p_target_status,'rowVersion',v_row_version
  );
  update cloud_private.owner_member_operation_receipts_v2 receipt set
    canonical_response=v_response,completed_at=statement_timestamp()
  where receipt.device_id=p_device_id and receipt.operation='set_member_status'
    and receipt.idempotency_key=p_idempotency_key and receipt.canonical_response is null;
  if not found then raise exception 'owner member-status receipt completion conflict' using errcode='40001'; end if;
  insert into cloud_private.audit_events (
    member_id,device_id,actor_kind,action,resource_kind,resource_id,
    reason_code,request_sha256,safe_details
  ) values (
    p_member_id,p_device_id,'owner_device',v_operation,'member',p_member_id,
    p_reason_code,p_command_sha256,jsonb_build_object('resulting_row_version',v_row_version)
  );
  return v_row_version;
end
$function$;

create function cloud_private.admin_assign_quota_v2(
  p_device_id uuid,p_member_id uuid,p_expected_row_version bigint,
  p_quota_profile_id uuid,p_reason_code text,p_idempotency_key text,p_command_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path=''
as $function$
declare
  v_receipt cloud_private.owner_member_operation_receipts_v2%rowtype;
  v_inserted integer; v_row_version bigint; v_response jsonb; v_target_sha256 text;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_member_id is null or p_quota_profile_id is null or p_expected_row_version < 1
    or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid owner quota-assignment command' using errcode='22023';
  end if;
  v_target_sha256:=encode(pg_catalog.sha256(
    convert_to(p_quota_profile_id::text,'UTF8')),'hex');
  insert into cloud_private.owner_member_operation_receipts_v2 (
    device_id,operation,idempotency_key,command_sha256,member_id,
    expected_row_version,target_sha256,reason_code
  ) values (
    p_device_id,'assign_quota_profile',p_idempotency_key,p_command_sha256,p_member_id,
    p_expected_row_version,v_target_sha256,p_reason_code
  ) on conflict (device_id,operation,idempotency_key) do nothing;
  get diagnostics v_inserted=row_count;
  select receipt.* into strict v_receipt
  from cloud_private.owner_member_operation_receipts_v2 receipt
  where receipt.device_id=p_device_id and receipt.operation='assign_quota_profile'
    and receipt.idempotency_key=p_idempotency_key for update;
  if v_receipt.command_sha256<>p_command_sha256 or v_receipt.member_id<>p_member_id
    or v_receipt.expected_row_version<>p_expected_row_version
    or v_receipt.target_sha256<>v_target_sha256 or v_receipt.reason_code<>p_reason_code then
    raise exception 'owner quota-assignment idempotency conflict' using errcode='23505';
  end if;
  if v_inserted=0 then
    if v_receipt.canonical_response is null then
      raise exception 'owner quota-assignment receipt is incomplete' using errcode='40001';
    end if;
    return (v_receipt.canonical_response->>'rowVersion')::bigint;
  end if;
  perform 1 from cloud_control.quota_profiles quota
  where quota.id=p_quota_profile_id and quota.state='active' for share;
  if not found then raise exception 'quota profile is not active' using errcode='42501'; end if;
  update cloud_control.members member set quota_profile_id=p_quota_profile_id
  where member.id=p_member_id and member.row_version=p_expected_row_version
  returning member.row_version into v_row_version;
  if not found then raise exception 'member version conflict' using errcode='40001'; end if;
  insert into cloud_private.owner_admin_commands (
    device_id,member_id,operation,idempotency_key,reason_code,command_sha256
  ) values (
    p_device_id,p_member_id,'assign_quota',p_idempotency_key,p_reason_code,p_command_sha256
  );
  v_response:=jsonb_build_object(
    'memberId',p_member_id,'quotaProfileId',p_quota_profile_id,'rowVersion',v_row_version
  );
  update cloud_private.owner_member_operation_receipts_v2 receipt set
    canonical_response=v_response,completed_at=statement_timestamp()
  where receipt.device_id=p_device_id and receipt.operation='assign_quota_profile'
    and receipt.idempotency_key=p_idempotency_key and receipt.canonical_response is null;
  if not found then raise exception 'owner quota-assignment receipt completion conflict' using errcode='40001'; end if;
  insert into cloud_private.audit_events (
    member_id,device_id,actor_kind,action,resource_kind,resource_id,
    reason_code,request_sha256,safe_details
  ) values (
    p_member_id,p_device_id,'owner_device','quota_assigned','member',p_member_id,
    p_reason_code,p_command_sha256,jsonb_build_object('resulting_row_version',v_row_version)
  );
  return v_row_version;
end
$function$;

-- Account deletion retains only a pseudonymous tenant anchor, the deletion tombstone, and bounded
-- exact-replay material. A completed maintenance claim must not retain an exact Storage key or the
-- raw Identity mapping identifier.
alter table cloud_private.deletion_maintenance_claims
  add column minimized_at timestamptz,
  add column replay_expires_at timestamptz,
  add column canonical_response jsonb check (
    canonical_response is null or (
      jsonb_typeof(canonical_response) = 'object'
      and octet_length(canonical_response::text) <= 4096
    )
  );
alter table cloud_private.deletion_maintenance_claims
  drop constraint deletion_maintenance_claims_check1,
  drop constraint deletion_maintenance_claims_check2;
update cloud_private.deletion_maintenance_claims claim set
  object_key = null,
  identity_mapping_id = null,
  minimized_at = coalesce(claim.finalized_at, statement_timestamp()),
  replay_expires_at = greatest(
    coalesce(claim.finalized_at, statement_timestamp()) + interval '30 days',
    statement_timestamp() + interval '1 second'
  )
where claim.state <> 'leased';
alter table cloud_private.deletion_maintenance_claims
  add constraint deletion_maintenance_claims_target_lifecycle_check check (
    (
      state = 'leased'
      and minimized_at is null
      and replay_expires_at is null
      and (
        (phase = 'identity_mapping' and identity_mapping_id is not null and object_key is null)
        or
        (phase <> 'identity_mapping' and object_key is not null and identity_mapping_id is null)
      )
    )
    or
    (
      state <> 'leased'
      and object_key is null
      and identity_mapping_id is null
      and minimized_at is not null
      and replay_expires_at > minimized_at
    )
  );

create function cloud_private.minimize_deletion_claim_target_v1()
returns trigger language plpgsql volatile security invoker set search_path = ''
as $function$
begin
  if old.state = 'leased' and new.state <> 'leased' then
    new.object_key := null;
    new.identity_mapping_id := null;
    new.minimized_at := coalesce(new.finalized_at, statement_timestamp());
    new.replay_expires_at := new.minimized_at + interval '30 days';
  end if;
  return new;
end
$function$;
create trigger deletion_maintenance_claims_minimize_target_v1
before update on cloud_private.deletion_maintenance_claims
for each row execute function cloud_private.minimize_deletion_claim_target_v1();

-- Audit is append-only for every ordinary caller. The deletion minimizer is an ungranted
-- SECURITY DEFINER routine owned by cloud_schema_owner; its transaction-local gate permits only
-- removal of the departing member's superseded audit rows before one non-content audit remains.
create or replace function cloud_private.reject_update_or_delete()
returns trigger
language plpgsql
volatile
security invoker
set search_path = ''
as $function$
begin
  if tg_op = 'DELETE'
    and current_user = 'cloud_schema_owner'
    and pg_catalog.current_setting('app.account_deletion_minimization', true) = 'v1' then
    return old;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = '55000';
end
$function$;

-- A deleted subject digest is a permanent pseudonymous deny-list entry. The raw subject is never
-- retained after Identity deletion, and a later Identity recreation cannot recover the old tenant.
create unique index retention_tombstones_account_subject_idx
on cloud_private.retention_tombstones (pseudonymous_member_sha256)
where scope = 'account';

create or replace function cloud_private.register_identity_subject(
  p_netlify_subject text,
  p_subject_sha256 text
)
returns table (member_id uuid, created boolean)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_member_id uuid;
begin
  if p_netlify_subject is null or char_length(p_netlify_subject) not between 8 and 255 then
    raise exception 'invalid identity subject' using errcode = '22023';
  end if;
  if p_subject_sha256 is null or p_subject_sha256 !~ '^[0-9a-f]{64}$'
    or p_subject_sha256 <> encode(
      pg_catalog.sha256(convert_to(p_netlify_subject, 'UTF8')), 'hex'
    ) then
    raise exception 'invalid subject digest' using errcode = '22023';
  end if;
  if exists (
    select 1 from cloud_private.retention_tombstones tombstone
    where tombstone.scope = 'account'
      and tombstone.pseudonymous_member_sha256 = p_subject_sha256
  ) then
    raise exception 'identity subject was permanently deleted' using errcode = '42501';
  end if;
  select identity.member_id into v_member_id
  from cloud_private.identity_mappings identity
  where identity.netlify_subject = p_netlify_subject;
  if found then
    if not exists (
      select 1 from cloud_private.identity_mappings identity
      where identity.member_id = v_member_id
        and identity.subject_sha256 = p_subject_sha256
        and identity.revoked_at is null
    ) then
      raise exception 'identity subject binding conflict' using errcode = '23505';
    end if;
    return query select v_member_id, false;
    return;
  end if;
  v_member_id := gen_random_uuid();
  insert into cloud_control.members (id, quota_profile_id) values (v_member_id, null);
  insert into cloud_control.member_profiles (member_id) values (v_member_id);
  insert into cloud_control.member_settings (member_id) values (v_member_id);
  insert into cloud_private.identity_mappings (
    member_id, netlify_subject, subject_sha256
  ) values (v_member_id, p_netlify_subject, p_subject_sha256);
  insert into cloud_private.audit_events (
    member_id, actor_kind, action, resource_kind, resource_id
  ) values (v_member_id, 'identity_event', 'identity_registered', 'member', v_member_id);
  return query select v_member_id, true;
end
$function$;

create function cloud_private.minimize_account_deletion_v1(
  p_deletion_id uuid, p_final boolean
)
returns void language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_deletion cloud_control.deletion_requests%rowtype;
  v_member cloud_control.members%rowtype;
  v_counter cloud_private.member_quota_counters%rowtype;
  v_global_counter cloud_private.global_quota_counters%rowtype;
  v_job_ids uuid[];
  v_upload_ids uuid[];
  v_artifact_ids uuid[];
  v_cleanup_ids uuid[];
  v_other_deletion_ids uuid[];
  v_removed_command_ids uuid[];
  v_owner_action_ids uuid[];
  v_member_evidence_ids uuid[];
  v_audit_phase text := case when p_final then 'completed' else 'pending_local' end;
begin
  select deletion.* into v_deletion from cloud_control.deletion_requests deletion
  where deletion.id = p_deletion_id for update;
  if not found or v_deletion.request_kind <> 'account' then
    raise exception 'account deletion minimization target is missing' using errcode = 'P0002';
  end if;
  select member.* into strict v_member from cloud_control.members member
  where member.id = v_deletion.member_id for update;
  if v_deletion.cloud_state <> 'complete'
    or v_deletion.storage_state <> 'complete'
    or v_deletion.identity_state not in ('not_applicable','complete')
    or exists (
      select 1 from cloud_private.identity_mappings identity
      where identity.member_id = v_deletion.member_id
    )
    or exists (
      select 1 from cloud_control.uploads upload
      where upload.member_id = v_deletion.member_id and upload.state <> 'deleted'
    )
    or exists (
      select 1 from cloud_control.artifacts artifact
      where artifact.member_id = v_deletion.member_id and artifact.state <> 'deleted'
    )
    or exists (
      select 1 from cloud_private.egress_delivery_preparations preparation
      where preparation.member_id = v_deletion.member_id
        and (preparation.state <> 'deleted'
          or preparation.deleted_at is null
          or preparation.deleted_at < preparation.write_not_after + interval '5 minutes')
    )
    or exists (
      select 1 from cloud_private.owner_export_preparations export
      where export.member_id = v_deletion.member_id
        and (export.state <> 'deleted'
          or export.deleted_at is null
          or export.deleted_at < export.write_not_after + interval '5 minutes')
    )
    or exists (
      select 1 from cloud_private.provider_execution_authorizations provider_auth
      where provider_auth.member_id = v_deletion.member_id
        and provider_auth.state in ('authorized','uncertain')
    )
    or exists (
      select 1 from cloud_private.deletion_maintenance_claims claim
      where claim.deletion_request_id = p_deletion_id and claim.state = 'leased'
    ) then
    raise exception 'account deletion is not safe to minimize' using errcode = '55000';
  end if;
  if p_final and v_deletion.local_state not in ('not_applicable','acknowledged') then
    raise exception 'local deletion is not acknowledged' using errcode = '55000';
  end if;

  select coalesce(array_agg(job.id), '{}'::uuid[]) into v_job_ids
  from cloud_control.jobs job where job.member_id = v_deletion.member_id;
  select coalesce(array_agg(upload.id), '{}'::uuid[]) into v_upload_ids
  from cloud_control.uploads upload where upload.member_id = v_deletion.member_id;
  select coalesce(array_agg(artifact.id), '{}'::uuid[]) into v_artifact_ids
  from cloud_control.artifacts artifact where artifact.member_id = v_deletion.member_id;
  select coalesce(array_agg(queue.id), '{}'::uuid[]) into v_cleanup_ids
  from cloud_private.cleanup_queue queue where queue.member_id = v_deletion.member_id;
  select coalesce(array_agg(deletion.id), '{}'::uuid[]) into v_other_deletion_ids
  from cloud_control.deletion_requests deletion
  where deletion.member_id = v_deletion.member_id and deletion.id <> p_deletion_id;
  select coalesce(array_agg(command.id), '{}'::uuid[]) into v_removed_command_ids
  from cloud_private.local_control_commands command
  where command.member_id = v_deletion.member_id
    and (p_final or command.deletion_request_id is distinct from p_deletion_id);
  select coalesce(array_agg(request.id), '{}'::uuid[]) into v_owner_action_ids
  from cloud_private.owner_action_requests_v2 request
  where (request.target_kind = 'member' and request.target_id = v_deletion.member_id)
    or (request.target_kind = 'upload' and request.target_id = any(v_upload_ids))
    or (request.target_kind = 'job' and request.target_id = any(v_job_ids))
    or (request.target_kind = 'artifact' and request.target_id = any(v_artifact_ids))
    or (request.target_kind = 'cleanup' and request.target_id = any(v_cleanup_ids))
    or (request.target_kind = 'deletion'
      and (request.target_id = p_deletion_id or request.target_id = any(v_other_deletion_ids)))
    or request.id in (
      select export.command_id from cloud_private.owner_export_preparations export
      where export.member_id = v_deletion.member_id
    );
  select coalesce(array_agg(evidence.command_id), '{}'::uuid[])
  into v_member_evidence_ids
  from cloud_private.owner_command_evidence_v2 evidence
  where evidence.command_id = any(v_owner_action_ids)
    or evidence.command_sha256 in (
      select command.command_sha256 from cloud_private.owner_admin_commands command
      where command.member_id = v_deletion.member_id
      union
      select receipt.command_sha256
      from cloud_private.owner_member_operation_receipts_v2 receipt
      where receipt.member_id = v_deletion.member_id
      union
      select command.command_sha256 from cloud_private.local_control_commands command
      where command.member_id = v_deletion.member_id
      union
      select audit.request_sha256 from cloud_private.audit_events audit
      where audit.member_id = v_deletion.member_id and audit.request_sha256 is not null
    );

  -- Remove member-attributable quota reservations without corrupting the cross-tenant aggregate.
  select counter.* into v_counter from cloud_private.member_quota_counters counter
  where counter.member_id = v_deletion.member_id for update;
  if found then
    select global_counter.* into strict v_global_counter
    from cloud_private.global_quota_counters global_counter
    where global_counter.singleton for update;
    if v_global_counter.active_jobs < v_counter.active_jobs
      or v_global_counter.concurrent_provider_jobs < v_counter.concurrent_ai_jobs
      or v_global_counter.provider_microusd_reserved
        < v_counter.provider_microusd_reserved_month then
      raise exception 'global quota counters are inconsistent with member reservations'
        using errcode = '23514';
    end if;
    update cloud_private.global_quota_counters global_counter set
      active_jobs = global_counter.active_jobs - v_counter.active_jobs,
      concurrent_provider_jobs =
        global_counter.concurrent_provider_jobs - v_counter.concurrent_ai_jobs,
      provider_microusd_reserved = global_counter.provider_microusd_reserved
        - v_counter.provider_microusd_reserved_month,
      updated_at = statement_timestamp(),
      row_version = global_counter.row_version + 1
    where global_counter.singleton;
  end if;

  update cloud_private.job_leases lease set
    released_at = coalesce(lease.released_at, statement_timestamp()),
    release_reason = coalesce(lease.release_reason, 'deleted')
  where lease.member_id = v_deletion.member_id and lease.released_at is null;
  update cloud_private.job_attempts attempt set
    state = 'cancelled', finished_at = coalesce(attempt.finished_at, statement_timestamp())
  where attempt.member_id = v_deletion.member_id
    and attempt.state in ('claimed','accepted_local');

  delete from cloud_private.owner_command_evidence_v2 evidence
  where evidence.command_id = any(v_member_evidence_ids);
  delete from cloud_private.owner_action_requests_v2 request
  where request.id = any(v_owner_action_ids);
  delete from cloud_private.owner_export_preparations export
  where export.member_id = v_deletion.member_id;
  delete from cloud_private.cleanup_queue queue
  where queue.member_id = v_deletion.member_id;
  delete from cloud_private.device_operation_receipts receipt
  where receipt.resource_id = any(v_job_ids)
    or (receipt.operation = 'acknowledge_deletion'
      and receipt.resource_id = any(v_other_deletion_ids));
  delete from cloud_private.member_operation_receipts receipt
  where receipt.member_id = v_deletion.member_id;
  delete from cloud_private.provider_execution_authorizations provider_auth
  where provider_auth.member_id = v_deletion.member_id;
  delete from cloud_private.provider_call_guards guard
  where guard.member_id = v_deletion.member_id;
  delete from cloud_private.idempotency_records record
  where record.member_id = v_deletion.member_id
    and not (
      record.operation = 'request_account_deletion'
      and record.resource_kind = 'deletion_request'
      and record.resource_id = p_deletion_id
      and record.expires_at > statement_timestamp()
    );
  delete from cloud_private.owner_member_operation_receipts_v2 receipt
  where receipt.member_id = v_deletion.member_id;
  delete from cloud_private.owner_admin_commands command
  where command.member_id = v_deletion.member_id;
  delete from cloud_private.revocation_records revocation
  where revocation.member_id = v_deletion.member_id;
  delete from cloud_private.incident_records incident
  where incident.member_id = v_deletion.member_id;
  delete from cloud_private.moderation_cases moderation
  where moderation.member_id = v_deletion.member_id;
  delete from cloud_private.local_control_commands command
  where command.id = any(v_removed_command_ids);
  delete from cloud_control.memory_index memory
  where memory.member_id = v_deletion.member_id;
  delete from cloud_control.jobs job where job.member_id = v_deletion.member_id;
  delete from cloud_control.uploads upload where upload.member_id = v_deletion.member_id;
  delete from cloud_private.quota_ledger ledger
  where ledger.member_id = v_deletion.member_id;
  delete from cloud_private.member_quota_counters counter
  where counter.member_id = v_deletion.member_id;
  delete from cloud_control.member_profiles profile
  where profile.member_id = v_deletion.member_id;
  delete from cloud_control.member_settings settings
  where settings.member_id = v_deletion.member_id;
  delete from cloud_private.retention_tombstones tombstone
  where tombstone.deletion_request_id = any(v_other_deletion_ids);
  delete from cloud_control.deletion_requests deletion
  where deletion.id = any(v_other_deletion_ids);

  perform pg_catalog.set_config('app.account_deletion_minimization', 'v1', true);
  delete from cloud_private.audit_events audit
  where audit.member_id = v_deletion.member_id
    and not (
      audit.action = 'account_deletion_minimized'
      and audit.resource_kind = 'deletion_request'
      and audit.resource_id = p_deletion_id
      and audit.request_sha256 is null
      and audit.safe_details = jsonb_build_object(
        'phase', v_audit_phase, 'retained', 'pseudonymous_tombstone'
      )
    );
  if not exists (
    select 1 from cloud_private.audit_events audit
    where audit.member_id = v_deletion.member_id
      and audit.action = 'account_deletion_minimized'
      and audit.resource_kind = 'deletion_request'
      and audit.resource_id = p_deletion_id
      and audit.request_sha256 is null
      and audit.safe_details = jsonb_build_object(
        'phase', v_audit_phase, 'retained', 'pseudonymous_tombstone'
      )
  ) then
    insert into cloud_private.audit_events (
      member_id, actor_kind, action, resource_kind, resource_id, safe_details
    ) values (
      v_deletion.member_id, 'system', 'account_deletion_minimized',
      'deletion_request', p_deletion_id,
      jsonb_build_object('phase', v_audit_phase, 'retained', 'pseudonymous_tombstone')
    );
  end if;
  perform pg_catalog.set_config('app.account_deletion_minimization', '', true);

  delete from cloud_private.control_change_log change
  where (change.resource_kind = 'upload' and change.resource_id = any(v_upload_ids))
    or (change.resource_kind = 'job' and change.resource_id = any(v_job_ids))
    or (change.resource_kind = 'outbox' and change.resource_id = any(v_removed_command_ids))
    or (change.resource_kind = 'deletion'
      and (change.resource_id = p_deletion_id
        or change.resource_id = any(v_other_deletion_ids)))
    or (change.resource_kind = 'member' and change.resource_id = v_deletion.member_id);
  update cloud_control.members member set
    quota_profile_id = null,
    privacy_version_accepted = null,
    terms_version_accepted = null,
    policy_accepted_at = null,
    approved_at = null,
    suspended_at = null
  where member.id = v_deletion.member_id;
  update cloud_control.deletion_requests deletion set
    target_id = null,
    safe_failure_code = null
  where deletion.id = p_deletion_id;
end
$function$;

create or replace function cloud_private.finalize_deletion_if_ready_v2(p_deletion_id uuid)
returns boolean language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_deletion cloud_control.deletion_requests%rowtype;
  v_storage_clear boolean;
  v_identity_clear boolean;
  v_provider_clear boolean;
begin
  select deletion.* into v_deletion from cloud_control.deletion_requests deletion
  where deletion.id = p_deletion_id for update;
  if not found then return false; end if;
  perform 1 from cloud_control.members member
  where member.id = v_deletion.member_id for update;
  select not exists (
    select 1 from cloud_control.uploads upload
    where upload.member_id = v_deletion.member_id and (
      upload.state <> 'deleted'
      or (upload.provider_write_capability_not_after is not null and (
        upload.provider_write_barrier_deleted_at is null
        or upload.provider_write_barrier_deleted_at
          < upload.provider_write_capability_not_after + interval '5 minutes'
      ))
    )
  ) and not exists (
    select 1 from cloud_control.artifacts artifact
    where artifact.member_id = v_deletion.member_id and artifact.state <> 'deleted'
  ) and not exists (
    select 1 from cloud_private.egress_delivery_preparations preparation
    where preparation.member_id = v_deletion.member_id
      and (preparation.state <> 'deleted'
        or preparation.deleted_at is null
        or preparation.deleted_at < preparation.write_not_after + interval '5 minutes')
  ) and not exists (
    select 1 from cloud_private.owner_export_preparations export
    where export.member_id = v_deletion.member_id
      and (export.state <> 'deleted'
        or export.deleted_at is null
        or export.deleted_at < export.write_not_after + interval '5 minutes')
  ) into v_storage_clear;
  select not exists (
    select 1 from cloud_private.identity_mappings identity
    where identity.member_id = v_deletion.member_id
  ) into v_identity_clear;
  select not exists (
    select 1 from cloud_private.provider_execution_authorizations provider_auth
    where provider_auth.member_id = v_deletion.member_id
      and provider_auth.state in ('authorized','uncertain')
  ) into v_provider_clear;
  if v_storage_clear and v_deletion.storage_state <> 'complete' then
    update cloud_control.deletion_requests set storage_state = 'complete'
    where id = p_deletion_id;
  elsif not v_storage_clear and v_deletion.storage_state = 'complete' then
    update cloud_control.deletion_requests set storage_state = 'pending'
    where id = p_deletion_id;
  end if;
  if v_identity_clear and v_deletion.identity_state <> 'not_applicable'
    and v_deletion.identity_state <> 'complete' then
    update cloud_control.deletion_requests set identity_state = 'complete'
    where id = p_deletion_id;
  elsif not v_identity_clear and v_deletion.identity_state = 'complete' then
    update cloud_control.deletion_requests set identity_state = 'pending'
    where id = p_deletion_id;
  end if;
  select deletion.* into strict v_deletion from cloud_control.deletion_requests deletion
  where deletion.id = p_deletion_id;
  if v_deletion.cloud_state = 'complete' and v_storage_clear
    and v_identity_clear and v_provider_clear then
    perform cloud_private.minimize_account_deletion_v1(p_deletion_id, false);
    select deletion.* into strict v_deletion from cloud_control.deletion_requests deletion
    where deletion.id = p_deletion_id;
  end if;
  if v_deletion.cloud_state = 'complete' and v_storage_clear
    and v_identity_clear and v_provider_clear
    and v_deletion.local_state in ('not_applicable','acknowledged') then
    update cloud_control.deletion_requests set
      storage_state = 'complete',
      identity_state = case when identity_state = 'not_applicable'
        then identity_state else 'complete' end,
      tombstone_state = 'reconciled',
      completed_at = coalesce(completed_at, statement_timestamp())
    where id = p_deletion_id;
    update cloud_private.retention_tombstones set
      reconciled_at = coalesce(reconciled_at, statement_timestamp())
    where deletion_request_id = p_deletion_id;
    update cloud_control.members member set
      account_status = 'deleted', quota_profile_id = null,
      privacy_version_accepted = null, terms_version_accepted = null,
      policy_accepted_at = null, approved_at = null, suspended_at = null
    where member.id = v_deletion.member_id
      and member.account_status = 'deletion_pending';
    perform cloud_private.minimize_account_deletion_v1(p_deletion_id, true);
    return true;
  end if;
  return false;
end
$function$;

-- Mark a claim terminal before deleting its Identity mapping. The target-minimization trigger
-- clears the FK and raw target while keeping the exact response replayable for thirty days.
create or replace function cloud_private.acknowledge_deletion_maintenance_v2(
  p_claim_id uuid, p_claim_token_sha256 text, p_outcome text, p_safe_code text
)
returns table (
  claim_id uuid, deletion_id uuid, phase text, outcome text, safe_code text,
  row_version bigint, completed_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_claim cloud_private.deletion_maintenance_claims%rowtype;
  v_deletion cloud_control.deletion_requests%rowtype;
begin
  if p_claim_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_outcome not in ('applied','already_absent')
    or p_safe_code !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'invalid deletion maintenance acknowledgement' using errcode = '22023';
  end if;
  select claim.* into v_claim from cloud_private.deletion_maintenance_claims claim
  where claim.id = p_claim_id for update;
  if not found or v_claim.claim_token_sha256 <> p_claim_token_sha256 then
    raise exception 'deletion maintenance claim mismatch' using errcode = '42501';
  end if;
  if v_claim.state = 'complete' then
    if v_claim.outcome <> p_outcome or v_claim.safe_code <> p_safe_code
      or v_claim.canonical_response is null then
      raise exception 'deletion acknowledgement idempotency conflict' using errcode = '23505';
    end if;
    return query select
      (v_claim.canonical_response ->> 'claimId')::uuid,
      (v_claim.canonical_response ->> 'deletionId')::uuid,
      v_claim.canonical_response ->> 'phase',
      v_claim.canonical_response ->> 'outcome',
      v_claim.canonical_response ->> 'safeCode',
      (v_claim.canonical_response ->> 'rowVersion')::bigint,
      (v_claim.canonical_response ->> 'completedAt')::timestamptz;
    return;
  end if;
  if v_claim.state <> 'leased' or v_claim.expires_at <= statement_timestamp() then
    raise exception 'deletion maintenance claim is stale' using errcode = '42501';
  end if;
  if v_claim.phase = 'ingress_storage' then
    perform 1 from cloud_control.uploads upload
    where upload.member_id = v_claim.member_id
      and upload.storage_object_key = v_claim.object_key
      and (upload.provider_write_capability_not_after is null
        or upload.provider_write_capability_not_after + interval '5 minutes'
          <= statement_timestamp())
    for update;
    if not found then
      raise exception 'ingress provider write barrier has not elapsed'
        using errcode = '42501';
    end if;
    update cloud_control.uploads upload set
      state = 'deleted', original_display_name = 'deleted-upload',
      detected_media_type = null, actual_bytes = null, sha256 = null,
      imported_at = null, deleted_at = coalesce(upload.deleted_at, statement_timestamp()),
      provider_write_barrier_deleted_at = case
        when upload.provider_write_capability_not_after is null
          then upload.provider_write_barrier_deleted_at
        else statement_timestamp()
      end
    where upload.member_id = v_claim.member_id
      and upload.storage_object_key = v_claim.object_key;
  elsif v_claim.phase = 'egress_storage' then
    if exists (
      select 1 from cloud_private.egress_delivery_preparations preparation
      where preparation.member_id = v_claim.member_id
        and preparation.storage_object_key = v_claim.object_key
        and preparation.write_not_after + interval '5 minutes' > statement_timestamp()
    ) or exists (
      select 1 from cloud_private.owner_export_preparations export
      where export.member_id = v_claim.member_id
        and export.storage_object_key = v_claim.object_key
        and export.write_not_after + interval '5 minutes' > statement_timestamp()
    ) then
      raise exception 'egress provider write barrier has not elapsed'
        using errcode = '42501';
    end if;
    update cloud_control.artifacts artifact set
      state = 'deleted', provenance_summary = '{}'::jsonb,
      deleted_at = coalesce(artifact.deleted_at, statement_timestamp())
    where artifact.member_id = v_claim.member_id
      and artifact.storage_object_key = v_claim.object_key
      and artifact.state <> 'deleted';
    update cloud_private.egress_delivery_preparations preparation set
      state = 'deleted', deleted_at = coalesce(preparation.deleted_at, statement_timestamp())
    where preparation.member_id = v_claim.member_id
      and preparation.storage_object_key = v_claim.object_key
      and preparation.write_not_after + interval '5 minutes' <= statement_timestamp()
      and preparation.state <> 'deleted';
    update cloud_private.owner_export_preparations export set
      state = 'deleted', document_json = null,
      deleted_at = coalesce(export.deleted_at, statement_timestamp())
    where export.member_id = v_claim.member_id
      and export.storage_object_key = v_claim.object_key
      and export.write_not_after + interval '5 minutes' <= statement_timestamp()
      and export.state <> 'deleted';
  end if;
  update cloud_private.deletion_maintenance_claims claim set
    state = 'complete', outcome = p_outcome, safe_code = p_safe_code,
    finalized_at = statement_timestamp()
  where claim.id = p_claim_id;
  if v_claim.phase = 'identity_mapping' then
    delete from cloud_private.identity_mappings mapping
    where mapping.id = v_claim.identity_mapping_id
      and mapping.member_id = v_claim.member_id;
  end if;
  select deletion.* into strict v_deletion from cloud_control.deletion_requests deletion
  where deletion.id = v_claim.deletion_request_id for update;
  if v_claim.phase in ('ingress_storage','egress_storage')
    and not exists (
      select 1 from cloud_control.uploads upload
      where upload.member_id = v_claim.member_id and (
        upload.state <> 'deleted'
        or (upload.provider_write_capability_not_after is not null and (
          upload.provider_write_barrier_deleted_at is null
          or upload.provider_write_barrier_deleted_at
            < upload.provider_write_capability_not_after + interval '5 minutes'
        ))
      )
    )
    and not exists (
      select 1 from cloud_control.artifacts artifact
      where artifact.member_id = v_claim.member_id and artifact.state <> 'deleted'
    )
    and not exists (
      select 1 from cloud_private.egress_delivery_preparations preparation
      where preparation.member_id = v_claim.member_id
        and (preparation.state <> 'deleted'
          or preparation.deleted_at is null
          or preparation.deleted_at < preparation.write_not_after + interval '5 minutes')
    )
    and not exists (
      select 1 from cloud_private.owner_export_preparations export
      where export.member_id = v_claim.member_id
        and (export.state <> 'deleted'
          or export.deleted_at is null
          or export.deleted_at < export.write_not_after + interval '5 minutes')
    ) then
    update cloud_control.deletion_requests set storage_state = 'complete'
    where id = v_claim.deletion_request_id;
  elsif v_claim.phase = 'identity_mapping'
    and not exists (
      select 1 from cloud_private.identity_mappings mapping
      where mapping.member_id = v_claim.member_id
    ) then
    update cloud_control.deletion_requests set identity_state = 'complete'
    where id = v_claim.deletion_request_id;
  end if;
  perform cloud_private.finalize_deletion_if_ready_v2(v_claim.deletion_request_id);
  select deletion.* into strict v_deletion from cloud_control.deletion_requests deletion
  where deletion.id = v_claim.deletion_request_id;
  update cloud_private.deletion_maintenance_claims claim set
    canonical_response = jsonb_build_object(
      'claimId', v_claim.id,
      'deletionId', v_claim.deletion_request_id,
      'phase', v_claim.phase,
      'outcome', p_outcome,
      'safeCode', p_safe_code,
      'rowVersion', v_deletion.row_version,
      'completedAt', v_deletion.completed_at
    )
  where claim.id = p_claim_id and claim.canonical_response is null
  returning claim.* into strict v_claim;
  return query select
    (v_claim.canonical_response ->> 'claimId')::uuid,
    (v_claim.canonical_response ->> 'deletionId')::uuid,
    v_claim.canonical_response ->> 'phase',
    v_claim.canonical_response ->> 'outcome',
    v_claim.canonical_response ->> 'safeCode',
    (v_claim.canonical_response ->> 'rowVersion')::bigint,
    (v_claim.canonical_response ->> 'completedAt')::timestamptz;
end
$function$;

create or replace function cloud_private.fail_deletion_maintenance_v2(
  p_claim_id uuid, p_claim_token_sha256 text, p_safe_code text
)
returns table (
  claim_id uuid, deletion_id uuid, phase text, outcome text, safe_code text,
  row_version bigint, completed_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_claim cloud_private.deletion_maintenance_claims%rowtype;
  v_row_version bigint;
begin
  if p_claim_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_safe_code !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'invalid deletion maintenance failure' using errcode = '22023';
  end if;
  select claim.* into v_claim from cloud_private.deletion_maintenance_claims claim
  where claim.id = p_claim_id for update;
  if not found or v_claim.claim_token_sha256 <> p_claim_token_sha256 then
    raise exception 'deletion maintenance claim mismatch' using errcode = '42501';
  end if;
  if v_claim.state = 'retry_scheduled' then
    if v_claim.safe_code <> p_safe_code or v_claim.canonical_response is null then
      raise exception 'deletion failure idempotency conflict' using errcode = '23505';
    end if;
    return query select
      (v_claim.canonical_response ->> 'claimId')::uuid,
      (v_claim.canonical_response ->> 'deletionId')::uuid,
      v_claim.canonical_response ->> 'phase',
      v_claim.canonical_response ->> 'outcome',
      v_claim.canonical_response ->> 'safeCode',
      (v_claim.canonical_response ->> 'rowVersion')::bigint,
      (v_claim.canonical_response ->> 'completedAt')::timestamptz;
    return;
  end if;
  if v_claim.state <> 'leased' then
    raise exception 'deletion maintenance claim cannot retry' using errcode = '42501';
  end if;
  update cloud_control.deletion_requests deletion set
    storage_state = case when v_claim.phase in ('ingress_storage','egress_storage')
      then 'failed_retryable' else deletion.storage_state end,
    identity_state = case when v_claim.phase = 'identity_mapping'
      then 'failed_retryable' else deletion.identity_state end,
    safe_failure_code = p_safe_code
  where deletion.id = v_claim.deletion_request_id
  returning deletion.row_version into v_row_version;
  update cloud_private.deletion_maintenance_claims claim set
    state = 'retry_scheduled',
    safe_code = p_safe_code,
    finalized_at = statement_timestamp(),
    canonical_response = jsonb_build_object(
      'claimId', v_claim.id,
      'deletionId', v_claim.deletion_request_id,
      'phase', v_claim.phase,
      'outcome', 'retry_scheduled',
      'safeCode', p_safe_code,
      'rowVersion', v_row_version,
      'completedAt', null
    )
  where claim.id = p_claim_id
  returning claim.* into strict v_claim;
  return query select
    (v_claim.canonical_response ->> 'claimId')::uuid,
    (v_claim.canonical_response ->> 'deletionId')::uuid,
    v_claim.canonical_response ->> 'phase',
    v_claim.canonical_response ->> 'outcome',
    v_claim.canonical_response ->> 'safeCode',
    (v_claim.canonical_response ->> 'rowVersion')::bigint,
    (v_claim.canonical_response ->> 'completedAt')::timestamptz;
end
$function$;

create function cloud_private.cleanup_deletion_replay_material_v1(
  p_limit integer default 100
)
returns integer language plpgsql volatile security definer set search_path = ''
as $function$
declare v_count integer := 0; v_rows integer;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid deletion replay cleanup limit' using errcode = '22023';
  end if;
  delete from cloud_private.deletion_maintenance_claims claim
  where claim.id in (
    select candidate.id from cloud_private.deletion_maintenance_claims candidate
    where candidate.minimized_at is not null
      and candidate.replay_expires_at <= statement_timestamp()
    order by candidate.replay_expires_at, candidate.id limit p_limit
    for update skip locked
  );
  get diagnostics v_rows = row_count;
  v_count := v_count + v_rows;
  delete from cloud_private.device_operation_receipts receipt
  where (receipt.device_id, receipt.operation, receipt.idempotency_key) in (
    select candidate.device_id, candidate.operation, candidate.idempotency_key
    from cloud_private.device_operation_receipts candidate
    where candidate.operation = 'acknowledge_deletion'
      and candidate.completed_at <= statement_timestamp() - interval '30 days'
    order by candidate.completed_at, candidate.operation_id limit p_limit
    for update skip locked
  );
  get diagnostics v_rows = row_count;
  v_count := v_count + v_rows;
  delete from cloud_private.idempotency_records record
  where record.id in (
    select candidate.id from cloud_private.idempotency_records candidate
    where candidate.expires_at <= statement_timestamp()
    order by candidate.expires_at, candidate.id limit p_limit
    for update skip locked
  );
  get diagnostics v_rows = row_count;
  return v_count + v_rows;
end
$function$;

create or replace function cloud_private.run_cloud_maintenance_v2(p_limit integer default 100)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $function$
declare v_jobs integer; v_retention integer; v_quota integer; v_provider integer;
  v_nonces integer; v_pairing integer; v_egress integer; v_exports integer;
  v_deletion_replay integer;
begin
  if p_limit not between 1 and 500 then
    raise exception 'invalid aggregate maintenance limit' using errcode = '22023';
  end if;
  v_jobs := cloud_private.reconcile_expired_jobs_v2(p_limit);
  v_retention := cloud_private.cleanup_global_retention_v2(p_limit);
  v_quota := cloud_private.expire_quota_reservations_v2(p_limit);
  v_provider := cloud_private.expire_provider_execution_authorizations_v2(p_limit);
  v_nonces := cloud_private.cleanup_expired_device_nonces(p_limit);
  v_pairing := cloud_private.cleanup_expired_pairing_material_v2(p_limit);
  v_egress := cloud_private.prepare_stale_egress_cleanup_v2(p_limit);
  v_exports := cloud_private.prepare_expired_owner_exports_v2(p_limit);
  v_deletion_replay := cloud_private.cleanup_deletion_replay_material_v1(p_limit);
  return jsonb_build_object(
    'jobsExpiredOrCancellationRequested', v_jobs,
    'retentionTransitions', v_retention,
    'quotaReservationsExpired', v_quota,
    'providerAuthorizationsReleased', v_provider,
    'deviceNoncesDeleted', v_nonces,
    'pairingRecordsDeleted', v_pairing,
    'egressPreparationsQueuedForDeletion', v_egress,
    'ownerExportsQueuedForDeletion', v_exports,
    'deletionReplayRecordsDeleted', v_deletion_replay,
    'affected', v_jobs + v_retention + v_quota + v_provider + v_nonces + v_pairing
      + v_egress + v_exports + v_deletion_replay
  );
end
$function$;

create function cloud_private.record_station_heartbeat_v2(
  p_device_id uuid,p_state text,p_contract_major integer,p_contract_minor integer,
  p_build_identity text,p_bounded_capacity integer,p_bounded_queue_depth integer,
  p_request_sha256 text
)
returns bigint language plpgsql volatile security definer set search_path=''
as $function$
declare v_row_version bigint;
begin
  if cloud_private.current_device_id() is distinct from p_device_id
    or p_request_sha256 !~ '^[0-9a-f]{64}$'
    or not exists (
      select 1 from cloud_private.device_nonces nonce
      where nonce.device_id=p_device_id and nonce.request_sha256=p_request_sha256
        and nonce.canonical_path='/bridge/v1/heartbeat'
    ) then
    raise exception 'heartbeat is not bound to the consumed signed request' using errcode='42501';
  end if;
  v_row_version:=cloud_private.record_station_heartbeat(
    p_device_id,p_state,p_contract_major,p_contract_minor,p_build_identity,
    p_bounded_capacity,p_bounded_queue_depth
  );
  insert into cloud_private.audit_events (
    device_id,actor_kind,action,resource_kind,resource_id,request_sha256,safe_details
  ) values (
    p_device_id,'owner_device','station_heartbeat_recorded','bridge_device',p_device_id,
    p_request_sha256,jsonb_build_object('station_row_version',v_row_version)
  );
  return v_row_version;
end
$function$;

create function cloud_private.issue_pairing_challenge_v2(
  p_session_id uuid,p_code_sha256 text,p_challenge_sha256 text,
  p_request_sha256 text,p_expires_at timestamptz
)
returns table (challenge_id uuid,proposed_device_id uuid,key_version integer)
language plpgsql volatile security definer set search_path=''
as $function$
declare v_challenge_id uuid;
begin
  v_challenge_id:=cloud_private.issue_pairing_challenge(
    p_session_id,p_code_sha256,p_challenge_sha256,p_request_sha256,p_expires_at
  );
  return query select v_challenge_id,session.proposed_device_id,session.key_version
  from cloud_private.pairing_sessions session
  where session.id=p_session_id and session.state='challenged';
  if not found then
    raise exception 'pairing challenge projection is unavailable' using errcode='42501';
  end if;
end
$function$;

-- New tables are private, forced-RLS relations. Direct artifact/event JSON access is removed from
-- the portal role; only typed routines above remain.
do $rls$
declare relation record;
begin
  for relation in select namespace.nspname schema_name, class.relname table_name
    from pg_catalog.pg_class class join pg_catalog.pg_namespace namespace on namespace.oid = class.relnamespace
    where namespace.nspname = 'cloud_private' and class.relkind in ('r','p')
      and class.relname in ('device_key_versions','pairing_sessions','pairing_challenges','pairing_attempts',
        'member_quota_counters','global_quota_counters','quota_ledger','provider_call_guards',
        'provider_execution_authorizations','delivery_records','egress_delivery_preparations','ingress_download_authorizations',
        'local_control_commands','deletion_maintenance_claims','control_change_log','owner_command_evidence_v2',
        'owner_action_requests_v2','device_operation_receipts','member_operation_receipts',
        'owner_member_operation_receipts_v2',
        'ordinary_storage_cleanup_claims','owner_export_preparations',
        'owner_export_claim_receipts','device_key_ceremony_owner_authorities',
        'device_key_ceremony_authorizations',
        'device_key_ceremony_sessions','device_key_ceremony_challenges')
  loop
    execute format('alter table %I.%I enable row level security', relation.schema_name, relation.table_name);
    execute format('alter table %I.%I force row level security', relation.schema_name, relation.table_name);
    execute format('create policy cloud_schema_owner_all on %I.%I for all to cloud_schema_owner using (true) with check (true)', relation.schema_name, relation.table_name);
  end loop;
end
$rls$;

create policy portal_member_quota_counter_select
on cloud_private.member_quota_counters for select to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()));

revoke all on all tables in schema cloud_private from public;
revoke execute on all functions in schema cloud_private from public;
revoke select on cloud_control.artifacts, cloud_control.job_events from cloud_portal_runtime;
grant execute on function cloud_private.list_member_job_projections(integer) to cloud_portal_runtime;
grant execute on function cloud_private.get_member_job_projection(uuid) to cloud_portal_runtime;
grant execute on function cloud_private.list_member_artifact_projections(integer) to cloud_portal_runtime;
grant execute on function cloud_private.list_member_memory_projections(integer) to cloud_portal_runtime;
grant execute on function cloud_private.list_member_upload_projections(integer) to cloud_portal_runtime;
grant execute on function cloud_private.get_member_artifact_projection(uuid) to cloud_portal_runtime;
grant execute on function cloud_private.get_member_artifact_detail_v2(uuid) to cloud_portal_runtime;
grant execute on function cloud_private.authorize_member_artifact_download(uuid) to cloud_portal_runtime;
grant execute on function cloud_private.authorize_member_upload_validation(uuid) to cloud_portal_runtime;
revoke execute on function cloud_private.update_member_profile_v2(text,text,text,bigint,text)
  from cloud_portal_runtime;
revoke execute on function cloud_private.accept_member_policies(text,text,text)
  from cloud_portal_runtime;
revoke execute on function cloud_private.forget_named_memory(uuid,bigint,text)
  from cloud_portal_runtime;
revoke execute on function cloud_private.request_job_cancellation(uuid,bigint,text)
  from cloud_portal_runtime;
grant execute on function cloud_private.update_member_profile_v3(text,text,text,bigint,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.accept_member_policies_v2(text,text,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.forget_named_memory_v2(uuid,bigint,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.request_job_cancellation_v2(uuid,bigint,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.set_member_artifact_pin_v2(uuid,bigint,boolean,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.request_member_artifact_deletion_v2(uuid,bigint,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.cleanup_member_retention_v2(integer) to cloud_portal_runtime;
revoke execute on function cloud_private.reserve_upload_v2(uuid,text,text,text,text,text,bigint,text,integer)
  from cloud_portal_runtime;
grant execute on function cloud_private.reserve_upload_v3(uuid,text,text,text,text,text,bigint,text,text,integer)
  to cloud_portal_runtime;
revoke execute on function cloud_private.finalize_upload_validation(uuid,bigint,text,text,text)
  from cloud_portal_runtime;
grant execute on function cloud_private.complete_upload_validation_v2(
  uuid,text,text,bigint,bigint,text,text,text
) to cloud_portal_runtime;
revoke execute on function cloud_private.submit_job(
  text,text,text,uuid,integer,uuid,integer,boolean,uuid[],uuid[],jsonb
) from cloud_portal_runtime;
grant execute on function cloud_private.submit_job_v2(
  text,text,text,uuid,integer,uuid,integer,boolean,uuid[],uuid[],jsonb
) to cloud_portal_runtime;
grant execute on function cloud_private.request_account_deletion(text,text)
  to cloud_portal_runtime;
grant select (
  member_id, provider_jobs_day, provider_tokens_reserved_day, provider_tokens_used_day,
  provider_microusd_reserved_month, provider_microusd_used_month
) on cloud_private.member_quota_counters to cloud_portal_runtime;
grant execute on function cloud_private.create_pairing_session(uuid,text,uuid,bytea,text,integer,integer,text,timestamptz) to cloud_portal_runtime;
grant execute on function cloud_private.bind_pairing_operator(text,text,text) to cloud_portal_runtime;
grant execute on function cloud_private.issue_pairing_challenge(uuid,text,text,text,timestamptz) to cloud_portal_runtime;
grant execute on function cloud_private.consume_verified_pairing_proof(uuid,uuid,text,text,text,text) to cloud_portal_runtime;
grant execute on function cloud_private.lock_pairing_proof_material(uuid,uuid,text) to cloud_portal_runtime;
grant execute on function cloud_private.assert_device_key_ceremony_operator_v2(uuid,uuid,uuid)
  to cloud_portal_runtime;
grant execute on function cloud_private.stage_identity_device_repair_authority_v2(
  uuid,uuid,uuid,bigint,integer,text,text,text,integer
) to cloud_portal_runtime;
grant execute on function cloud_private.authorize_device_key_ceremony_v2(uuid,uuid,integer)
  to cloud_portal_runtime;
grant execute on function cloud_private.lock_device_key_ceremony_authorization_v2(uuid,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.create_device_key_ceremony_session_v2(
  uuid,text,uuid,uuid,uuid,text,integer,integer,text,bytea,text,text,text,text,timestamptz
) to cloud_portal_runtime;
grant execute on function cloud_private.issue_device_key_ceremony_challenge_v2(
  uuid,uuid,text,text,text,text,timestamptz
) to cloud_portal_runtime;
grant execute on function cloud_private.lock_device_key_ceremony_proof_v2(uuid,uuid,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.consume_verified_device_key_ceremony_v2(
  uuid,uuid,text,text,text,text
) to cloud_portal_runtime;
grant execute on function cloud_private.lookup_device_key_ceremony_confirmation_v2(
  uuid,text,uuid,uuid,uuid,text,text,uuid,integer,integer,text,text,text,bigint,uuid,text,text
) to cloud_portal_runtime;
grant execute on function cloud_private.lock_active_device_key(uuid,integer) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.consume_verified_device_request(uuid,integer,text,text,text,text,text,text,text,timestamptz,integer) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.cleanup_expired_device_nonces(integer) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.expire_quota_reservations_v2(integer) to cloud_bridge_gateway_runtime;
revoke execute on function cloud_private.renew_job_lease(uuid,uuid,text,bigint,integer)
  from cloud_bridge_gateway_runtime;
revoke execute on function cloud_private.advance_job(uuid,uuid,text,bigint,text,text,jsonb,text,text)
  from cloud_bridge_gateway_runtime;
revoke execute on function cloud_private.complete_job_delivery(uuid,uuid,text,bigint,uuid,text,text,text,bigint,jsonb,text)
  from cloud_bridge_gateway_runtime;
revoke execute on function cloud_private.complete_job_delivery_v2(uuid,uuid,text,bigint,uuid,text,text,bigint,jsonb,text,text,text,text)
  from cloud_bridge_gateway_runtime;
revoke execute on function cloud_private.acknowledge_local_deletion_v2(uuid,uuid,text)
  from cloud_bridge_gateway_runtime;
grant execute on function cloud_private.renew_job_lease_v2(uuid,uuid,text,text,uuid,text,bigint,integer)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.advance_job_v2(uuid,uuid,text,text,text,bigint,uuid,text,bigint,text,text,jsonb,text,text)
  to cloud_bridge_gateway_runtime;
revoke execute on function cloud_private.complete_job_delivery_v3(uuid,uuid,text,text,uuid,text,bigint,uuid,text,text,bigint,jsonb,text,text,text,text)
  from cloud_bridge_gateway_runtime;
grant execute on function cloud_private.prepare_job_delivery_v4(
  uuid,uuid,text,text,uuid,text,bigint,uuid,text,text,bigint,jsonb,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.finalize_job_delivery_v4(
  uuid,uuid,text,text,uuid,text,text,bigint,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.acknowledge_local_deletion_v3(uuid,uuid,text,text,uuid,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.claim_next_job_v2(uuid,text,integer,integer) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.claim_mailbox_v2(uuid,text,integer,integer)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.authorize_ingress_download_v2(
  uuid,uuid,text,uuid,text,bigint,uuid,uuid,text,bigint,text,text,integer
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.authorize_provider_execution_v2(
  uuid,uuid,text,uuid,text,bigint,text,uuid,integer,text,uuid,integer,text,text,
  text,text,bigint,bigint,bigint,bigint,integer
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.begin_provider_execution_v2(
  uuid,uuid,text,text,uuid,text,bigint,uuid,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.report_provider_execution_uncertain_v2(
  uuid,uuid,text,text,uuid,text,bigint,bigint,uuid,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.release_unused_provider_authorization_v2(
  uuid,uuid,text,text,uuid,text,bigint,uuid,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.abort_provider_execution_before_call_v2(
  uuid,uuid,text,text,uuid,text,bigint,uuid,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.settle_provider_execution_v2(
  uuid,uuid,text,text,uuid,text,bigint,bigint,uuid,text,text,text,
  bigint,bigint,bigint,bigint,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.fetch_control_snapshot_v2(uuid,bigint,integer)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.acknowledge_local_control_command_v2(uuid,uuid,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_set_global_intake_v2(uuid,bigint,text,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_set_provider_spend_v2(uuid,bigint,boolean,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_resolve_provider_uncertainty_v2(
  uuid,uuid,uuid,uuid,bigint,text,bigint,bigint,bigint,bigint,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_initiate_account_deletion_v2(uuid,uuid,bigint,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_publish_quota_definition_v2(
  uuid,uuid,bigint,text,integer,text,text,bigint,integer,bigint,integer,integer,
  integer,integer,bigint,integer,bigint,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_publish_processing_profile_definition_v2(
  uuid,uuid,bigint,uuid,integer,text,text,text,text[],text[],integer,integer,integer,
  integer,bigint,boolean,text,text,text,text,text,text,text,bigint,bigint,integer,
  integer,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_publish_source_release_definition_v2(
  uuid,uuid,bigint,uuid,uuid,integer,text,text,jsonb,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.revoke_current_device_v2(uuid,bigint,integer,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.record_owner_command_evidence_v2(
  uuid,uuid,text,text,text,text,text,text,text,text,bigint
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.stage_signed_device_rotation_authority_v2(
  uuid,uuid,uuid,bigint,integer,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant usage on schema cloud_private to cloud_migration;
grant execute on function cloud_private.admin_create_device_repair_breakglass_v2(
  uuid,uuid,uuid,uuid,bigint,integer,text,text,text,integer
) to cloud_migration;
grant execute on function cloud_private.admin_publish_resource_v2(uuid,text,uuid,bigint,text,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_mutate_upload_v2(uuid,uuid,bigint,text,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_mutate_job_v2(uuid,uuid,bigint,text,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_schedule_local_job_command_v2(uuid,uuid,uuid,bigint,text,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_reconcile_deletion_v2(uuid,uuid,bigint,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_queue_owner_action_v2(uuid,uuid,text,text,uuid,bigint,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.read_owner_action_result_v2(uuid,uuid,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.read_owner_member_export_document_v2(uuid,uuid,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_inspect_bounded_audit_v2(uuid,uuid,text,uuid,bigint,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_reconcile_cleanup_action_v2(uuid,uuid,uuid,bigint,text,text,text)
  to cloud_bridge_gateway_runtime;

grant usage on schema cloud_private to cloud_retention_runtime;
grant execute on function cloud_private.run_cloud_maintenance_v2(integer)
  to cloud_retention_runtime;

grant usage on schema cloud_private to cloud_owner_export_runtime;
grant execute on function cloud_private.claim_owner_member_export_v2(text,integer)
  to cloud_owner_export_runtime;
grant execute on function cloud_private.finalize_owner_member_export_claim_v2(uuid,text,text,text,bigint,text)
  to cloud_owner_export_runtime;
grant execute on function cloud_private.fail_owner_member_export_claim_v2(uuid,text,text)
  to cloud_owner_export_runtime;

grant usage on schema cloud_private to cloud_deletion_maintenance_runtime;
grant execute on function cloud_private.claim_deletion_maintenance_v2(text,integer)
  to cloud_deletion_maintenance_runtime;
grant execute on function cloud_private.acknowledge_deletion_maintenance_v2(uuid,text,text,text)
  to cloud_deletion_maintenance_runtime;
grant execute on function cloud_private.fail_deletion_maintenance_v2(uuid,text,text)
  to cloud_deletion_maintenance_runtime;
grant execute on function cloud_private.claim_ordinary_storage_cleanup_v2(integer)
  to cloud_deletion_maintenance_runtime;
grant execute on function cloud_private.complete_ordinary_storage_cleanup_v2(uuid,text,text,text)
  to cloud_deletion_maintenance_runtime;
grant execute on function cloud_private.fail_ordinary_storage_cleanup_v2(uuid,text,text)
  to cloud_deletion_maintenance_runtime;

-- Final runtime authority is deny-first. Earlier migrations intentionally document the protocol's
-- evolution, but none of their broad table grants or superseded routines survive this block.
revoke update (display_name,locale,timezone,accessibility_preferences)
  on cloud_control.member_profiles from cloud_portal_runtime;
revoke update (conversation_projection_enabled,memory_enabled,default_retention_days,preferences)
  on cloud_control.member_settings from cloud_portal_runtime;
revoke all privileges on all tables in schema cloud_control from
  cloud_portal_runtime,cloud_bridge_gateway_runtime,cloud_retention_runtime,
  cloud_deletion_maintenance_runtime,cloud_owner_export_runtime;
revoke all privileges on all tables in schema cloud_private from
  cloud_portal_runtime,cloud_bridge_gateway_runtime,cloud_retention_runtime,
  cloud_deletion_maintenance_runtime,cloud_owner_export_runtime;
revoke all privileges on all sequences in schema cloud_control from
  cloud_portal_runtime,cloud_bridge_gateway_runtime,cloud_retention_runtime,
  cloud_deletion_maintenance_runtime,cloud_owner_export_runtime;
revoke all privileges on all sequences in schema cloud_private from
  cloud_portal_runtime,cloud_bridge_gateway_runtime,cloud_retention_runtime,
  cloud_deletion_maintenance_runtime,cloud_owner_export_runtime;
revoke execute on all functions in schema cloud_control from
  cloud_portal_runtime,cloud_bridge_gateway_runtime,cloud_retention_runtime,
  cloud_deletion_maintenance_runtime,cloud_owner_export_runtime;
revoke execute on all functions in schema cloud_private from
  cloud_portal_runtime,cloud_bridge_gateway_runtime,cloud_retention_runtime,
  cloud_deletion_maintenance_runtime,cloud_owner_export_runtime;
revoke all privileges on schema cloud_control,cloud_private from
  cloud_portal_runtime,cloud_bridge_gateway_runtime,cloud_retention_runtime,
  cloud_deletion_maintenance_runtime,cloud_owner_export_runtime;
revoke execute on all functions in schema cloud_control from public;
revoke execute on all functions in schema cloud_private from public;

do $final_managed_roles$
declare role_name text;
begin
  foreach role_name in array array['anon','authenticated','service_role'] loop
    if exists (select 1 from pg_catalog.pg_roles where rolname=role_name) then
      execute format('revoke all privileges on all tables in schema cloud_control from %I',role_name);
      execute format('revoke all privileges on all tables in schema cloud_private from %I',role_name);
      execute format('revoke all privileges on all sequences in schema cloud_control from %I',role_name);
      execute format('revoke all privileges on all sequences in schema cloud_private from %I',role_name);
      execute format('revoke execute on all functions in schema cloud_control from %I',role_name);
      execute format('revoke execute on all functions in schema cloud_private from %I',role_name);
      execute format('revoke all privileges on schema cloud_control from %I',role_name);
      execute format('revoke all privileges on schema cloud_private from %I',role_name);
    end if;
  end loop;
end
$final_managed_roles$;

grant usage on schema cloud_control,cloud_private to cloud_portal_runtime;
grant select (singleton,current_privacy_version,current_terms_version)
  on cloud_control.global_controls to cloud_portal_runtime;
grant select (
  id,version,max_file_bytes,max_files_per_job,max_queued_or_running_jobs,max_result_bytes,
  max_provider_jobs_per_day,provider_token_limit,provider_budget_microusd
) on cloud_control.quota_profiles to cloud_portal_runtime;
grant select (
  id,account_status,quota_profile_id,privacy_version_accepted,terms_version_accepted,updated_at
) on cloud_control.members to cloud_portal_runtime;
grant select (member_id,display_name,locale,timezone,updated_at,row_version)
  on cloud_control.member_profiles to cloud_portal_runtime;
grant select (
  member_id,conversation_projection_enabled,memory_enabled,default_retention_days,updated_at
) on cloud_control.member_settings to cloud_portal_runtime;
grant select (
  id,version,row_version,checksum,opaque_name,state,allowed_source_modes,
  allowed_request_kinds,semantic_processing_allowed,model_policy_id,model_policy_checksum,
  model_name,input_microusd_per_million_tokens,output_microusd_per_million_tokens,
  max_input_tokens,max_output_tokens,provider_token_limit,provider_budget_microusd,
  output_character_limit,citation_excerpt_limit,effective_at
) on cloud_control.public_processing_profiles to cloud_portal_runtime;
grant select (id,version,row_version,processing_profile_id,checksum,state,effective_at)
  on cloud_control.published_source_releases to cloud_portal_runtime;
grant select (id,release_id,opaque_alias,public_title,citation_excerpt_limit)
  on cloud_control.published_source_aliases to cloud_portal_runtime;
grant select (
  singleton,state,last_heartbeat_at,safe_build_identity,bounded_capacity,
  bounded_queue_depth,updated_at
) on cloud_control.station_status to cloud_portal_runtime;
grant select (
  member_id,provider_jobs_day,provider_tokens_reserved_day,provider_tokens_used_day,
  provider_microusd_reserved_month,provider_microusd_used_month
) on cloud_private.member_quota_counters to cloud_portal_runtime;
grant execute on function cloud_private.current_member_id() to cloud_portal_runtime;
grant execute on function cloud_private.set_member_context(uuid) to cloud_portal_runtime;
grant execute on function cloud_private.resolve_identity_subject(text) to cloud_portal_runtime;
grant execute on function cloud_private.register_identity_subject(text,text) to cloud_portal_runtime;
grant execute on function cloud_private.set_verified_pairing_context(text) to cloud_portal_runtime;
grant execute on function cloud_private.bind_pairing_operator(text,text,text) to cloud_portal_runtime;
grant execute on function cloud_private.create_pairing_session(
  uuid,text,uuid,bytea,text,integer,integer,text,timestamptz
) to cloud_portal_runtime;
grant execute on function cloud_private.issue_pairing_challenge_v2(
  uuid,text,text,text,timestamptz
) to cloud_portal_runtime;
grant execute on function cloud_private.lock_pairing_proof_material(uuid,uuid,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.consume_verified_pairing_proof(
  uuid,uuid,text,text,text,text
) to cloud_portal_runtime;
grant execute on function cloud_private.assert_device_key_ceremony_operator_v2(uuid,uuid,uuid)
  to cloud_portal_runtime;
grant execute on function cloud_private.stage_identity_device_repair_authority_v2(
  uuid,uuid,uuid,bigint,integer,text,text,text,integer
) to cloud_portal_runtime;
grant execute on function cloud_private.authorize_device_key_ceremony_v2(uuid,uuid,integer)
  to cloud_portal_runtime;
grant execute on function cloud_private.lock_device_key_ceremony_authorization_v2(uuid,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.create_device_key_ceremony_session_v2(
  uuid,text,uuid,uuid,uuid,text,integer,integer,text,bytea,text,text,text,text,timestamptz
) to cloud_portal_runtime;
grant execute on function cloud_private.issue_device_key_ceremony_challenge_v2(
  uuid,uuid,text,text,text,text,timestamptz
) to cloud_portal_runtime;
grant execute on function cloud_private.lock_device_key_ceremony_proof_v2(uuid,uuid,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.consume_verified_device_key_ceremony_v2(
  uuid,uuid,text,text,text,text
) to cloud_portal_runtime;
grant execute on function cloud_private.lookup_device_key_ceremony_confirmation_v2(
  uuid,text,uuid,uuid,uuid,text,text,uuid,integer,integer,text,text,text,bigint,uuid,text,text
) to cloud_portal_runtime;
grant execute on function cloud_private.list_member_job_projections(integer)
  to cloud_portal_runtime;
grant execute on function cloud_private.get_member_job_projection(uuid)
  to cloud_portal_runtime;
grant execute on function cloud_private.list_member_artifact_projections(integer)
  to cloud_portal_runtime;
grant execute on function cloud_private.list_member_memory_projections(integer)
  to cloud_portal_runtime;
grant execute on function cloud_private.list_member_upload_projections(integer)
  to cloud_portal_runtime;
grant execute on function cloud_private.get_member_artifact_projection(uuid)
  to cloud_portal_runtime;
grant execute on function cloud_private.get_member_artifact_detail_v2(uuid)
  to cloud_portal_runtime;
grant execute on function cloud_private.authorize_member_artifact_download(uuid)
  to cloud_portal_runtime;
grant execute on function cloud_private.authorize_member_upload_validation(uuid)
  to cloud_portal_runtime;
grant execute on function cloud_private.update_member_profile_v3(text,text,text,bigint,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.accept_member_policies_v2(text,text,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.save_named_memory(uuid,uuid,text,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.forget_named_memory_v2(uuid,bigint,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.set_member_artifact_pin_v2(uuid,bigint,boolean,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.request_member_artifact_deletion_v2(uuid,bigint,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.cleanup_member_retention_v2(integer)
  to cloud_portal_runtime;
grant execute on function cloud_private.reserve_upload_v3(
  uuid,text,text,text,text,text,bigint,text,text,integer
) to cloud_portal_runtime;
grant execute on function cloud_private.complete_upload_validation_v2(
  uuid,text,text,bigint,bigint,text,text,text
) to cloud_portal_runtime;
grant execute on function cloud_private.submit_job_v2(
  text,text,text,uuid,integer,uuid,integer,boolean,uuid[],uuid[],jsonb
) to cloud_portal_runtime;
grant execute on function cloud_private.request_job_cancellation_v2(uuid,bigint,text,text)
  to cloud_portal_runtime;
grant execute on function cloud_private.request_account_deletion(text,text)
  to cloud_portal_runtime;

grant usage on schema cloud_private to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.lock_active_device_key(uuid,integer)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.consume_verified_device_request(
  uuid,integer,text,text,text,text,text,text,text,timestamptz,integer
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.record_station_heartbeat_v2(
  uuid,text,integer,integer,text,integer,integer,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.claim_mailbox_v2(uuid,text,integer,integer)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.authorize_ingress_download_v2(
  uuid,uuid,text,uuid,text,bigint,uuid,uuid,text,bigint,text,text,integer
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.authorize_provider_execution_v2(
  uuid,uuid,text,uuid,text,bigint,text,uuid,integer,text,uuid,integer,text,text,
  text,text,bigint,bigint,bigint,bigint,integer
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.begin_provider_execution_v2(
  uuid,uuid,text,text,uuid,text,bigint,uuid,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.report_provider_execution_uncertain_v2(
  uuid,uuid,text,text,uuid,text,bigint,bigint,uuid,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.release_unused_provider_authorization_v2(
  uuid,uuid,text,text,uuid,text,bigint,uuid,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.abort_provider_execution_before_call_v2(
  uuid,uuid,text,text,uuid,text,bigint,uuid,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.settle_provider_execution_v2(
  uuid,uuid,text,text,uuid,text,bigint,bigint,uuid,text,text,text,
  bigint,bigint,bigint,bigint,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.prepare_job_delivery_v4(
  uuid,uuid,text,text,uuid,text,bigint,uuid,text,text,bigint,jsonb,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.finalize_job_delivery_v4(
  uuid,uuid,text,text,uuid,text,text,bigint,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.renew_job_lease_v2(
  uuid,uuid,text,text,uuid,text,bigint,integer
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.advance_job_v2(
  uuid,uuid,text,text,text,bigint,uuid,text,bigint,text,text,jsonb,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.acknowledge_local_deletion_v3(
  uuid,uuid,text,text,uuid,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.fetch_control_snapshot_v2(uuid,bigint,integer)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.acknowledge_local_control_command_v2(
  uuid,uuid,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_set_member_status_v2(
  uuid,uuid,bigint,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_assign_quota_v2(
  uuid,uuid,bigint,uuid,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_set_global_intake_v2(uuid,bigint,text,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_set_provider_spend_v2(uuid,bigint,boolean,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_resolve_provider_uncertainty_v2(
  uuid,uuid,uuid,uuid,bigint,text,bigint,bigint,bigint,bigint,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_initiate_account_deletion_v2(uuid,uuid,bigint,text,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_publish_quota_definition_v2(
  uuid,uuid,bigint,text,integer,text,text,bigint,integer,bigint,integer,integer,
  integer,integer,bigint,integer,bigint,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_publish_processing_profile_definition_v2(
  uuid,uuid,bigint,uuid,integer,text,text,text,text[],text[],integer,integer,integer,
  integer,bigint,boolean,text,text,text,text,text,text,text,bigint,bigint,integer,
  integer,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_publish_source_release_definition_v2(
  uuid,uuid,bigint,uuid,uuid,integer,text,text,jsonb,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.revoke_current_device_v2(
  uuid,bigint,integer,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.record_owner_command_evidence_v2(
  uuid,uuid,text,text,text,text,text,text,text,text,bigint
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.stage_signed_device_rotation_authority_v2(
  uuid,uuid,uuid,bigint,integer,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_publish_resource_v2(
  uuid,text,uuid,bigint,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_mutate_upload_v2(
  uuid,uuid,bigint,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_mutate_job_v2(
  uuid,uuid,bigint,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_schedule_local_job_command_v2(
  uuid,uuid,uuid,bigint,text,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_reconcile_deletion_v2(
  uuid,uuid,bigint,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_queue_owner_action_v2(
  uuid,uuid,text,text,uuid,bigint,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.read_owner_action_result_v2(uuid,uuid,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.read_owner_member_export_document_v2(uuid,uuid,text,text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_inspect_bounded_audit_v2(
  uuid,uuid,text,uuid,bigint,text,text,text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_reconcile_cleanup_action_v2(
  uuid,uuid,uuid,bigint,text,text,text
) to cloud_bridge_gateway_runtime;

grant usage on schema cloud_private to cloud_retention_runtime;
grant execute on function cloud_private.run_cloud_maintenance_v2(integer)
  to cloud_retention_runtime;

grant usage on schema cloud_private to cloud_owner_export_runtime;
grant execute on function cloud_private.claim_owner_member_export_v2(text,integer)
  to cloud_owner_export_runtime;
grant execute on function cloud_private.finalize_owner_member_export_claim_v2(
  uuid,text,text,text,bigint,text
) to cloud_owner_export_runtime;
grant execute on function cloud_private.fail_owner_member_export_claim_v2(uuid,text,text)
  to cloud_owner_export_runtime;

grant usage on schema cloud_private to cloud_deletion_maintenance_runtime;
grant execute on function cloud_private.claim_deletion_maintenance_v2(text,integer)
  to cloud_deletion_maintenance_runtime;
grant execute on function cloud_private.acknowledge_deletion_maintenance_v2(uuid,text,text,text)
  to cloud_deletion_maintenance_runtime;
grant execute on function cloud_private.fail_deletion_maintenance_v2(uuid,text,text)
  to cloud_deletion_maintenance_runtime;
grant execute on function cloud_private.claim_ordinary_storage_cleanup_v2(integer)
  to cloud_deletion_maintenance_runtime;
grant execute on function cloud_private.complete_ordinary_storage_cleanup_v2(uuid,text,text,text)
  to cloud_deletion_maintenance_runtime;
grant execute on function cloud_private.fail_ordinary_storage_cleanup_v2(uuid,text,text)
  to cloud_deletion_maintenance_runtime;

grant usage on schema cloud_private to cloud_migration;
grant execute on function cloud_private.admin_create_device_repair_breakglass_v2(
  uuid,uuid,uuid,uuid,bigint,integer,text,text,text,integer
) to cloud_migration;

reset role;
