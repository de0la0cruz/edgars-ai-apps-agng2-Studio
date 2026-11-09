set local role cloud_schema_owner;

create function cloud_private.current_member_id()
returns uuid
language sql
stable
security invoker
set search_path = ''
as $function$
  select case
    when pg_catalog.current_setting('app.current_member_id', true)
      ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
    then pg_catalog.current_setting('app.current_member_id', true)::uuid
    else null::uuid
  end
$function$;

create function cloud_private.set_member_context(p_member_id uuid)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $function$
begin
  if p_member_id is null then
    raise exception 'member context is required' using errcode = '22023';
  end if;
  -- true makes the setting transaction-local and safe for transaction pooling.
  perform pg_catalog.set_config('app.current_member_id', p_member_id::text, true);
end
$function$;

create function cloud_private.current_device_id()
returns uuid
language sql
stable
security invoker
set search_path = ''
as $function$
  select case
    when pg_catalog.current_setting('app.current_device_id', true)
      ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$'
    then pg_catalog.current_setting('app.current_device_id', true)::uuid
    else null::uuid
  end
$function$;

create function cloud_private.set_verified_device_context(p_device_id uuid)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $function$
begin
  if p_device_id is null then
    raise exception 'device context is required' using errcode = '22023';
  end if;
  -- The raw device gateway calls this only after signature, nonce, timestamp,
  -- protocol, route, and device checks. The value cannot outlive the transaction.
  perform pg_catalog.set_config('app.current_device_id', p_device_id::text, true);
end
$function$;

create function cloud_private.current_pairing_subject_sha256()
returns text
language sql
stable
security invoker
set search_path = ''
as $function$
  select case
    when pg_catalog.current_setting('app.current_pairing_subject_sha256', true)
      ~ '^[0-9a-f]{64}$'
    then pg_catalog.current_setting('app.current_pairing_subject_sha256', true)
    else null::text
  end
$function$;

create function cloud_private.set_verified_pairing_context(p_subject_sha256 text)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $function$
begin
  if p_subject_sha256 is null or p_subject_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid pairing subject context' using errcode = '22023';
  end if;
  perform pg_catalog.set_config(
    'app.current_pairing_subject_sha256',
    p_subject_sha256,
    true
  );
end
$function$;

create function cloud_private.assert_active_device(p_device_id uuid)
returns void
language plpgsql
stable
security invoker
set search_path = ''
as $function$
begin
  if cloud_private.current_device_id() is distinct from p_device_id then
    raise exception 'verified device context does not match' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from cloud_private.bridge_devices as device
    where device.id = p_device_id
      and device.status = 'active'
      and device.revoked_at is null
  ) then
    raise exception 'device is not active' using errcode = '42501';
  end if;
end
$function$;

create function cloud_private.next_job_event_sequence(p_job_id uuid)
returns bigint
language sql
volatile
security invoker
set search_path = ''
as $function$
  select coalesce(max(event.sequence), 0) + 1
  from cloud_control.job_events as event
  where event.job_id = p_job_id
$function$;

create function cloud_private.bump_row_version()
returns trigger
language plpgsql
volatile
security invoker
set search_path = ''
as $function$
begin
  new.row_version := old.row_version + 1;
  return new;
end
$function$;

create function cloud_private.bump_row_version_and_time()
returns trigger
language plpgsql
volatile
security invoker
set search_path = ''
as $function$
begin
  new.row_version := old.row_version + 1;
  new.updated_at := statement_timestamp();
  return new;
end
$function$;

create function cloud_private.enforce_member_transition()
returns trigger
language plpgsql
volatile
security invoker
set search_path = ''
as $function$
declare
  transition_allowed boolean := false;
begin
  if new.id is distinct from old.id or new.created_at is distinct from old.created_at then
    raise exception 'member identity is immutable' using errcode = '23514';
  end if;

  if new.account_status = old.account_status then
    transition_allowed := true;
  elsif old.account_status = 'pending_owner_approval'
    and new.account_status in ('active', 'suspended', 'deletion_pending') then
    transition_allowed := true;
  elsif old.account_status = 'active'
    and new.account_status in ('suspended', 'deletion_pending') then
    transition_allowed := true;
  elsif old.account_status = 'suspended'
    and new.account_status in ('active', 'deletion_pending') then
    transition_allowed := true;
  elsif old.account_status = 'deletion_pending' and new.account_status = 'deleted' then
    transition_allowed := true;
  end if;

  if not transition_allowed then
    raise exception 'illegal member state transition: % -> %',
      old.account_status, new.account_status using errcode = '23514';
  end if;

  if new.account_status = 'active' and old.account_status <> 'active' then
    new.approved_at := coalesce(new.approved_at, statement_timestamp());
    new.suspended_at := null;
  elsif new.account_status = 'suspended' and old.account_status <> 'suspended' then
    new.suspended_at := statement_timestamp();
  elsif new.account_status = 'deletion_pending' and old.account_status <> 'deletion_pending' then
    new.deletion_requested_at := coalesce(new.deletion_requested_at, statement_timestamp());
  elsif new.account_status = 'deleted' then
    new.deleted_at := coalesce(new.deleted_at, statement_timestamp());
  end if;

  new.row_version := old.row_version + 1;
  new.updated_at := statement_timestamp();
  return new;
end
$function$;

create function cloud_private.enforce_job_transition()
returns trigger
language plpgsql
volatile
security invoker
set search_path = ''
as $function$
declare
  transition_allowed boolean := false;
begin
  if new.id is distinct from old.id
    or new.member_id is distinct from old.member_id
    or new.request_kind is distinct from old.request_kind
    or new.processing_profile_id is distinct from old.processing_profile_id
    or new.processing_profile_version is distinct from old.processing_profile_version
    or new.source_release_id is distinct from old.source_release_id
    or new.source_release_version is distinct from old.source_release_version
    or new.provider_bearing is distinct from old.provider_bearing
    or new.created_at is distinct from old.created_at then
    raise exception 'job envelope identity is immutable' using errcode = '23514';
  end if;

  if new.status = old.status then
    transition_allowed := true;
  elsif old.status = 'draft'
    and new.status in ('awaiting_upload', 'queued_cloud', 'cancel_requested', 'expired', 'deleting') then
    transition_allowed := true;
  elsif old.status = 'awaiting_upload'
    and new.status in (
      'queued_cloud', 'cancel_requested', 'expired', 'quarantined', 'suspended', 'deleting'
    ) then
    transition_allowed := true;
  elsif old.status = 'queued_cloud'
    and new.status in (
      'leased', 'cancel_requested', 'expired', 'failed_retryable', 'failed_terminal',
      'quarantined', 'suspended', 'deleting'
    ) then
    transition_allowed := true;
  elsif old.status = 'leased'
    and new.status in (
      'importing_local', 'queued_cloud', 'cancel_requested', 'failed_retryable',
      'failed_terminal', 'suspended', 'deleting'
    ) then
    transition_allowed := true;
  elsif old.status = 'importing_local'
    and new.status in (
      'accepted_local', 'cancel_requested', 'failed_retryable', 'failed_terminal',
      'quarantined', 'suspended', 'deleting'
    ) then
    transition_allowed := true;
  elsif old.status = 'accepted_local'
    and new.status in (
      'running_local', 'cancel_requested', 'failed_retryable', 'failed_terminal',
      'suspended', 'deleting'
    ) then
    transition_allowed := true;
  elsif old.status = 'running_local'
    and new.status in (
      'result_pending_delivery', 'cancel_requested', 'failed_retryable',
      'failed_terminal', 'suspended', 'deleting'
    ) then
    transition_allowed := true;
  elsif old.status = 'result_pending_delivery'
    and new.status in (
      'completed', 'cancel_requested', 'failed_retryable', 'failed_terminal', 'suspended', 'deleting'
    ) then
    transition_allowed := true;
  elsif old.status = 'cancel_requested'
    and new.status in (
      'cancelled', 'accepted_local', 'running_local', 'result_pending_delivery', 'completed',
      'failed_retryable', 'failed_terminal', 'deleting'
    ) then
    transition_allowed := true;
  elsif old.status = 'failed_retryable'
    and new.status in (
      'queued_cloud', 'cancel_requested', 'failed_terminal', 'expired', 'suspended', 'deleting'
    ) then
    transition_allowed := true;
  elsif old.status = 'quarantined'
    and new.status in ('queued_cloud', 'failed_terminal', 'deleting') then
    transition_allowed := true;
  elsif old.status = 'suspended'
    and new.status in (
      'queued_cloud', 'cancel_requested', 'failed_terminal', 'expired', 'deleting'
    ) then
    transition_allowed := true;
  elsif old.status in ('completed', 'cancelled', 'failed_terminal', 'expired')
    and new.status = 'deleting' then
    transition_allowed := true;
  elsif old.status = 'deleting' and new.status = 'deleted' then
    transition_allowed := true;
  end if;

  if not transition_allowed then
    raise exception 'illegal job state transition: % -> %', old.status, new.status
      using errcode = '23514';
  end if;

  if new.status = 'completed' and old.status <> 'completed' then
    new.completed_at := coalesce(new.completed_at, statement_timestamp());
  elsif new.status = 'deleted' then
    new.deleted_at := coalesce(new.deleted_at, statement_timestamp());
  end if;

  new.row_version := old.row_version + 1;
  new.updated_at := statement_timestamp();
  return new;
end
$function$;

create function cloud_private.reject_update()
returns trigger
language plpgsql
volatile
security invoker
set search_path = ''
as $function$
begin
  raise exception '% rows are immutable after insert', tg_table_name using errcode = '55000';
end
$function$;

create function cloud_private.reject_update_or_delete()
returns trigger
language plpgsql
volatile
security invoker
set search_path = ''
as $function$
begin
  raise exception '% is append-only', tg_table_name using errcode = '55000';
end
$function$;

create trigger members_enforce_transition
before update on cloud_control.members
for each row execute function cloud_private.enforce_member_transition();

create trigger jobs_enforce_transition
before update on cloud_control.jobs
for each row execute function cloud_private.enforce_job_transition();

create trigger member_profiles_touch
before update on cloud_control.member_profiles
for each row execute function cloud_private.bump_row_version_and_time();
create trigger member_settings_touch
before update on cloud_control.member_settings
for each row execute function cloud_private.bump_row_version_and_time();
create trigger uploads_touch
before update on cloud_control.uploads
for each row execute function cloud_private.bump_row_version_and_time();
create trigger global_controls_touch
before update on cloud_control.global_controls
for each row execute function cloud_private.bump_row_version_and_time();
create trigger station_status_touch
before update on cloud_control.station_status
for each row execute function cloud_private.bump_row_version_and_time();

create trigger upload_manifests_version
before update on cloud_control.upload_manifests
for each row execute function cloud_private.bump_row_version();
create trigger artifacts_version
before update on cloud_control.artifacts
for each row execute function cloud_private.bump_row_version();
create trigger memory_index_version
before update on cloud_control.memory_index
for each row execute function cloud_private.bump_row_version();
create trigger deletion_requests_version
before update on cloud_control.deletion_requests
for each row execute function cloud_private.bump_row_version();
create trigger identity_mappings_version
before update on cloud_private.identity_mappings
for each row execute function cloud_private.bump_row_version();
create trigger bridge_devices_version
before update on cloud_private.bridge_devices
for each row execute function cloud_private.bump_row_version();

create trigger job_events_immutable
before update on cloud_control.job_events
for each row execute function cloud_private.reject_update();
create trigger local_mapping_events_immutable
before update on cloud_private.local_mapping_events
for each row execute function cloud_private.reject_update();
create trigger device_rotation_history_immutable
before update on cloud_private.device_rotation_history
for each row execute function cloud_private.reject_update();
create trigger audit_events_append_only
before update or delete on cloud_private.audit_events
for each row execute function cloud_private.reject_update_or_delete();

create function cloud_private.resolve_identity_subject(p_netlify_subject text)
returns table (
  member_id uuid,
  account_status text,
  privacy_version_accepted text,
  terms_version_accepted text,
  row_version bigint
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    member.id,
    member.account_status,
    member.privacy_version_accepted,
    member.terms_version_accepted,
    member.row_version
  from cloud_private.identity_mappings as identity
  join cloud_control.members as member on member.id = identity.member_id
  where identity.netlify_subject = p_netlify_subject
    and identity.revoked_at is null
    and member.account_status <> 'deleted'
  limit 1
$function$;

create function cloud_private.register_identity_subject(
  p_netlify_subject text,
  p_subject_sha256 text
)
returns table (member_id uuid, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_member_id uuid;
begin
  if p_netlify_subject is null or char_length(p_netlify_subject) not between 8 and 255 then
    raise exception 'invalid identity subject' using errcode = '22023';
  end if;
  if p_subject_sha256 is null or p_subject_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid subject digest' using errcode = '22023';
  end if;

  select identity.member_id into v_member_id
  from cloud_private.identity_mappings as identity
  where identity.netlify_subject = p_netlify_subject;

  if found then
    return query select v_member_id, false;
    return;
  end if;

  v_member_id := gen_random_uuid();
  -- Identity registration only creates a pending tenant shell. Admission and an
  -- explicit quota assignment are separate owner decisions; activating a member
  -- must never inherit usable upload, job, or provider capacity implicitly.
  insert into cloud_control.members (id, quota_profile_id)
  values (v_member_id, null);
  insert into cloud_control.member_profiles (member_id) values (v_member_id);
  insert into cloud_control.member_settings (member_id) values (v_member_id);
  insert into cloud_private.identity_mappings (
    member_id, netlify_subject, subject_sha256
  ) values (
    v_member_id, p_netlify_subject, p_subject_sha256
  );
  insert into cloud_private.audit_events (
    member_id, actor_kind, action, resource_kind, resource_id
  ) values (
    v_member_id, 'identity_event', 'identity_registered', 'member', v_member_id
  );

  return query select v_member_id, true;
end
$function$;

create function cloud_private.accept_member_policies(
  p_privacy_version text,
  p_terms_version text,
  p_request_sha256 text
)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_row_version bigint;
begin
  if v_member_id is null then
    raise exception 'member context is missing' using errcode = '42501';
  end if;
  if p_privacy_version is null or char_length(p_privacy_version) not between 1 and 64
    or p_terms_version is null or char_length(p_terms_version) not between 1 and 64
    or p_request_sha256 is null or p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid policy acceptance' using errcode = '22023';
  end if;

  update cloud_control.members as member
  set privacy_version_accepted = p_privacy_version,
      terms_version_accepted = p_terms_version,
      policy_accepted_at = statement_timestamp()
  where member.id = v_member_id
    and member.account_status in ('pending_owner_approval', 'active', 'suspended')
  returning member.row_version into v_row_version;

  if not found then
    raise exception 'member cannot accept policies in current state' using errcode = '42501';
  end if;

  insert into cloud_private.audit_events (
    member_id, actor_kind, action, resource_kind, resource_id, request_sha256
  ) values (
    v_member_id, 'member', 'policies_accepted', 'member', v_member_id, p_request_sha256
  );
  return v_row_version;
end
$function$;

create function cloud_private.reserve_upload(
  p_upload_id uuid,
  p_idempotency_key text,
  p_request_sha256 text,
  p_storage_object_key text,
  p_original_display_name text,
  p_declared_media_type text,
  p_declared_bytes bigint,
  p_expected_sha256 text
)
returns table (upload_id uuid, created boolean, retention_expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_member cloud_control.members%rowtype;
  v_quota cloud_control.quota_profiles%rowtype;
  v_existing cloud_private.idempotency_records%rowtype;
  v_retention timestamptz := statement_timestamp() + interval '24 hours';
  v_pending_bytes bigint;
  v_retained_sources bigint;
begin
  if v_member_id is null then
    raise exception 'member context is missing' using errcode = '42501';
  end if;
  if p_upload_id is null
    or p_idempotency_key is null or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 is null or p_request_sha256 !~ '^[0-9a-f]{64}$'
    or p_expected_sha256 is null or p_expected_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid upload reservation envelope' using errcode = '22023';
  end if;
  if p_storage_object_key not like v_member_id::text || '/%'
    or p_storage_object_key !~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
    or p_storage_object_key ~ '(^|/)[.]{1,2}(/|$)'
    or char_length(p_storage_object_key) not between 20 and 512 then
    raise exception 'storage key is not server-authoritative for this member' using errcode = '22023';
  end if;
  if p_original_display_name is null or char_length(p_original_display_name) not between 1 and 240
    or p_declared_media_type not in (
      'text/plain', 'text/markdown', 'application/json', 'text/csv',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) then
    raise exception 'unsupported upload metadata' using errcode = '22023';
  end if;

  select record.* into v_existing
  from cloud_private.idempotency_records as record
  where record.member_id = v_member_id
    and record.operation = 'reserve_upload'
    and record.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_sha256 <> p_request_sha256 then
      raise exception 'idempotency key content conflict' using errcode = '23505';
    end if;
    return query
      select upload.id, false, upload.retention_expires_at
      from cloud_control.uploads as upload
      where upload.id = v_existing.resource_id and upload.member_id = v_member_id;
    return;
  end if;

  select member.* into v_member
  from cloud_control.members as member
  where member.id = v_member_id
  for update;
  if not found
    or v_member.account_status <> 'active'
    or v_member.policy_accepted_at is null
    or v_member.quota_profile_id is null then
    raise exception 'member is not admitted for uploads' using errcode = '42501';
  end if;
  if (select controls.intake_state from cloud_control.global_controls as controls where singleton)
    <> 'active' then
    raise exception 'cloud intake is paused' using errcode = '55000';
  end if;

  select quota.* into strict v_quota
  from cloud_control.quota_profiles as quota
  where quota.id = v_member.quota_profile_id and quota.state = 'active';
  if p_declared_bytes < 1 or p_declared_bytes > v_quota.max_file_bytes then
    raise exception 'upload exceeds member file quota' using errcode = '22023';
  end if;

  select coalesce(sum(upload.declared_bytes), 0) into v_pending_bytes
  from cloud_control.uploads as upload
  where upload.member_id = v_member_id
    and upload.state in ('reserved', 'uploaded', 'validating', 'ready', 'importing');
  if v_pending_bytes + p_declared_bytes > v_quota.max_pending_ingress_bytes then
    raise exception 'pending ingress quota exceeded' using errcode = '54000';
  end if;

  select count(*) into v_retained_sources
  from cloud_control.uploads as upload
  where upload.member_id = v_member_id
    and upload.state not in ('expired', 'deleting', 'deleted');
  if v_retained_sources >= v_quota.max_retained_sources then
    raise exception 'retained source quota exceeded' using errcode = '54000';
  end if;

  insert into cloud_control.uploads (
    id, member_id, storage_object_key, original_display_name,
    declared_media_type, declared_bytes, retention_expires_at
  ) values (
    p_upload_id, v_member_id, p_storage_object_key, p_original_display_name,
    p_declared_media_type, p_declared_bytes, v_retention
  );
  insert into cloud_control.upload_manifests (
    upload_id, member_id, expected_sha256, expected_bytes
  ) values (
    p_upload_id, v_member_id, p_expected_sha256, p_declared_bytes
  );
  insert into cloud_private.idempotency_records (
    member_id, operation, idempotency_key, request_sha256,
    resource_kind, resource_id, expires_at
  ) values (
    v_member_id, 'reserve_upload', p_idempotency_key, p_request_sha256,
    'upload', p_upload_id, statement_timestamp() + interval '30 days'
  );
  insert into cloud_private.audit_events (
    member_id, actor_kind, action, resource_kind, resource_id, request_sha256,
    safe_details
  ) values (
    v_member_id, 'member', 'upload_reserved', 'upload', p_upload_id, p_request_sha256,
    jsonb_build_object('declared_bytes', p_declared_bytes)
  );
  return query select p_upload_id, true, v_retention;
end
$function$;

create function cloud_private.finalize_upload_validation(
  p_upload_id uuid,
  p_actual_bytes bigint,
  p_actual_sha256 text,
  p_detected_media_type text,
  p_safe_validation_code text
)
returns table (upload_id uuid, state text, row_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_upload cloud_control.uploads%rowtype;
  v_manifest cloud_control.upload_manifests%rowtype;
  v_state text;
  v_row_version bigint;
begin
  if v_member_id is null then
    raise exception 'member context is missing' using errcode = '42501';
  end if;
  if p_actual_bytes < 0 or p_actual_bytes > 10485760
    or p_actual_sha256 is null or p_actual_sha256 !~ '^[0-9a-f]{64}$'
    or p_safe_validation_code is null or p_safe_validation_code !~ '^[a-z][a-z0-9_]{1,63}$' then
    raise exception 'invalid validation result' using errcode = '22023';
  end if;

  select upload.* into v_upload
  from cloud_control.uploads as upload
  where upload.id = p_upload_id and upload.member_id = v_member_id
  for update;
  if not found or v_upload.state not in ('reserved', 'uploaded', 'validating') then
    raise exception 'upload cannot be validated in current state' using errcode = '55000';
  end if;
  select manifest.* into strict v_manifest
  from cloud_control.upload_manifests as manifest
  where manifest.upload_id = p_upload_id and manifest.member_id = v_member_id
  for update;

  if p_actual_bytes = v_manifest.expected_bytes
    and p_actual_sha256 = v_manifest.expected_sha256
    and p_detected_media_type = v_upload.declared_media_type then
    v_state := 'ready';
  else
    v_state := 'quarantined';
  end if;

  update cloud_control.uploads as upload
  set actual_bytes = p_actual_bytes,
      sha256 = p_actual_sha256,
      detected_media_type = p_detected_media_type,
      state = v_state
  where upload.id = p_upload_id
  returning upload.row_version into v_row_version;
  update cloud_control.upload_manifests as manifest
  set actual_bytes = p_actual_bytes,
      actual_sha256 = p_actual_sha256,
      validation_state = case when v_state = 'ready' then 'valid' else 'quarantined' end,
      safe_validation_code = p_safe_validation_code,
      validated_at = statement_timestamp()
  where manifest.upload_id = p_upload_id;

  if v_state = 'quarantined' then
    insert into cloud_private.cleanup_queue (
      member_id, object_kind, object_id, object_key_sha256
    ) values (
      v_member_id, 'ingress_object', p_upload_id, p_actual_sha256
    );
  end if;
  return query select p_upload_id, v_state, v_row_version;
end
$function$;

create function cloud_private.submit_job(
  p_idempotency_key text,
  p_request_sha256 text,
  p_request_kind text,
  p_processing_profile_id uuid,
  p_processing_profile_version integer,
  p_source_release_id uuid,
  p_source_release_version integer,
  p_provider_bearing boolean,
  p_upload_ids uuid[],
  p_source_alias_ids uuid[],
  p_payload jsonb
)
returns table (job_id uuid, created boolean, status text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_member cloud_control.members%rowtype;
  v_controls cloud_control.global_controls%rowtype;
  v_quota cloud_control.quota_profiles%rowtype;
  v_profile cloud_control.public_processing_profiles%rowtype;
  v_existing cloud_private.idempotency_records%rowtype;
  v_job_id uuid := gen_random_uuid();
  v_source_count integer;
  v_found_count integer;
  v_ordinal integer := 0;
  v_upload cloud_control.uploads%rowtype;
  v_alias record;
  v_active_count bigint;
  v_global_count bigint;
  v_provider_today bigint;
begin
  if v_member_id is null then
    raise exception 'member context is missing' using errcode = '42501';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 is null or p_request_sha256 !~ '^[0-9a-f]{64}$'
    or p_payload is null or jsonb_typeof(p_payload) <> 'object'
    or octet_length(p_payload::text) > 65536 then
    raise exception 'invalid submission envelope' using errcode = '22023';
  end if;

  v_source_count := cardinality(coalesce(p_upload_ids, array[]::uuid[]))
    + cardinality(coalesce(p_source_alias_ids, array[]::uuid[]));
  if v_source_count not between 1 and 5 then
    raise exception 'source count must be between one and five' using errcode = '22023';
  end if;

  select record.* into v_existing
  from cloud_private.idempotency_records as record
  where record.member_id = v_member_id
    and record.operation = 'submit_job'
    and record.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_sha256 <> p_request_sha256 then
      raise exception 'idempotency key content conflict' using errcode = '23505';
    end if;
    return query
      select job.id, false, job.status
      from cloud_control.jobs as job
      where job.id = v_existing.resource_id and job.member_id = v_member_id;
    return;
  end if;

  select controls.* into v_controls
  from cloud_control.global_controls as controls
  where controls.singleton
  for update;
  if not found or v_controls.intake_state <> 'active' then
    raise exception 'cloud intake is paused' using errcode = '55000';
  end if;

  select member.* into v_member
  from cloud_control.members as member
  where member.id = v_member_id
  for update;
  if not found
    or v_member.account_status <> 'active'
    or v_member.policy_accepted_at is null
    or v_controls.current_privacy_version is null
    or v_controls.current_terms_version is null
    or v_member.privacy_version_accepted <> v_controls.current_privacy_version
    or v_member.terms_version_accepted <> v_controls.current_terms_version
    or v_member.quota_profile_id is null then
    raise exception 'member is not admitted for processing' using errcode = '42501';
  end if;

  select quota.* into strict v_quota
  from cloud_control.quota_profiles as quota
  where quota.id = v_member.quota_profile_id and quota.state = 'active';
  select profile.* into strict v_profile
  from cloud_control.public_processing_profiles as profile
  where profile.id = p_processing_profile_id
    and profile.version = p_processing_profile_version
    and profile.state = 'published';
  if p_request_kind <> all(v_profile.allowed_request_kinds) then
    raise exception 'request kind is not allowed by processing profile' using errcode = '42501';
  end if;

  if cardinality(coalesce(p_upload_ids, array[]::uuid[])) > 0
    and 'member_uploads' <> all(v_profile.allowed_source_modes) then
    raise exception 'member uploads are not allowed by processing profile' using errcode = '42501';
  end if;
  if cardinality(coalesce(p_upload_ids, array[]::uuid[])) > 0
    and cardinality(coalesce(p_source_alias_ids, array[]::uuid[])) > 0
    and 'published_corpus_and_member_uploads' <> all(v_profile.allowed_source_modes) then
    raise exception 'composed sources are not allowed by processing profile'
      using errcode = '42501';
  end if;
  if cardinality(coalesce(p_source_alias_ids, array[]::uuid[])) > 0 then
    if 'published_corpus' <> all(v_profile.allowed_source_modes)
      or p_source_release_id is null or p_source_release_version is null then
      raise exception 'published sources are not allowed by processing profile'
        using errcode = '42501';
    end if;
    perform 1
    from cloud_control.published_source_releases as release
    where release.id = p_source_release_id
      and release.version = p_source_release_version
      and release.processing_profile_id = p_processing_profile_id
      and release.state = 'published';
    if not found then
      raise exception 'source release is not currently published' using errcode = '42501';
    end if;
  elsif p_source_release_id is not null or p_source_release_version is not null then
    raise exception 'source release requires published aliases' using errcode = '22023';
  end if;

  if p_provider_bearing and (
    not v_profile.semantic_processing_allowed
    or v_profile.provider_budget_microusd = 0
    or v_quota.max_provider_jobs_per_day = 0
    or v_quota.provider_budget_microusd = 0
  ) then
    raise exception 'provider allowance is zero' using errcode = '42501';
  end if;

  select count(*) into v_active_count
  from cloud_control.jobs as job
  where job.member_id = v_member_id
    and job.status in (
      'queued_cloud', 'leased', 'importing_local', 'accepted_local',
      'running_local', 'result_pending_delivery', 'cancel_requested'
    );
  if v_active_count >= v_quota.max_queued_or_running_jobs then
    raise exception 'member active job quota exceeded' using errcode = '54000';
  end if;

  select count(*) into v_global_count
  from cloud_control.jobs as job
  where job.status in (
    'queued_cloud', 'leased', 'importing_local', 'accepted_local',
    'running_local', 'result_pending_delivery', 'cancel_requested'
  );
  if v_global_count >= (
    select controls.global_queue_limit
    from cloud_control.global_controls as controls where controls.singleton
  ) then
    raise exception 'global queue quota exceeded' using errcode = '54000';
  end if;

  if p_provider_bearing then
    select count(*) into v_provider_today
    from cloud_control.jobs as job
    where job.member_id = v_member_id
      and job.provider_bearing
      and job.created_at >= date_trunc('day', statement_timestamp());
    if v_provider_today >= v_quota.max_provider_jobs_per_day then
      raise exception 'daily provider quota exceeded' using errcode = '54000';
    end if;
  end if;

  select count(*) into v_found_count
  from cloud_control.uploads as upload
  where upload.member_id = v_member_id
    and upload.id = any(coalesce(p_upload_ids, array[]::uuid[]))
    and upload.state = 'ready';
  if v_found_count <> cardinality(coalesce(p_upload_ids, array[]::uuid[])) then
    raise exception 'one or more uploads are unavailable or duplicated' using errcode = '42501';
  end if;

  select count(*) into v_found_count
  from cloud_control.published_source_aliases as alias
  where alias.id = any(coalesce(p_source_alias_ids, array[]::uuid[]))
    and alias.release_id = p_source_release_id;
  if v_found_count <> cardinality(coalesce(p_source_alias_ids, array[]::uuid[])) then
    raise exception 'one or more published aliases are unavailable or duplicated'
      using errcode = '42501';
  end if;

  insert into cloud_control.jobs (
    id, member_id, request_kind, processing_profile_id, processing_profile_version,
    source_release_id, source_release_version, provider_bearing, status, expires_at
  ) values (
    v_job_id, v_member_id, p_request_kind, p_processing_profile_id,
    p_processing_profile_version, p_source_release_id, p_source_release_version,
    p_provider_bearing, 'queued_cloud', statement_timestamp() + interval '72 hours'
  );

  for v_upload in
    select upload.*
    from cloud_control.uploads as upload
    where upload.member_id = v_member_id
      and upload.id = any(coalesce(p_upload_ids, array[]::uuid[]))
    order by upload.id
    for update
  loop
    v_ordinal := v_ordinal + 1;
    insert into cloud_control.job_sources (
      job_id, member_id, ordinal, source_kind, upload_id, frozen_revision_sha256
    ) values (
      v_job_id, v_member_id, v_ordinal, 'member_upload', v_upload.id, v_upload.sha256
    );
  end loop;

  for v_alias in
    select alias.*
    from cloud_control.published_source_aliases as alias
    where alias.release_id = p_source_release_id
      and alias.id = any(coalesce(p_source_alias_ids, array[]::uuid[]))
    order by alias.id
  loop
    v_ordinal := v_ordinal + 1;
    insert into cloud_control.job_sources (
      job_id, member_id, ordinal, source_kind, source_alias_id,
      source_release_id, frozen_revision_sha256
    ) values (
      v_job_id, v_member_id, v_ordinal, 'published_alias', v_alias.id,
      p_source_release_id, v_alias.revision_checksum
    );
  end loop;

  insert into cloud_private.job_payloads (
    job_id, member_id, request_sha256, payload, purge_after
  ) values (
    v_job_id, v_member_id, p_request_sha256, p_payload,
    statement_timestamp() + interval '72 hours'
  );
  insert into cloud_private.idempotency_records (
    member_id, operation, idempotency_key, request_sha256,
    resource_kind, resource_id, expires_at
  ) values (
    v_member_id, 'submit_job', p_idempotency_key, p_request_sha256,
    'job', v_job_id, statement_timestamp() + interval '30 days'
  );
  insert into cloud_private.quota_reservations (
    member_id, job_id, provider_units, expires_at
  ) values (
    v_member_id, v_job_id, case when p_provider_bearing then 1 else 0 end,
    statement_timestamp() + interval '72 hours'
  );
  insert into cloud_control.job_events (
    job_id, member_id, sequence, event_type, safe_stage
  ) values (
    v_job_id, v_member_id, 1, 'job_queued', 'queued_cloud'
  );
  insert into cloud_private.audit_events (
    member_id, actor_kind, action, resource_kind, resource_id, request_sha256,
    safe_details
  ) values (
    v_member_id, 'member', 'job_submitted', 'job', v_job_id, p_request_sha256,
    jsonb_build_object('request_kind', p_request_kind, 'source_count', v_source_count)
  );

  return query select v_job_id, true, 'queued_cloud'::text;
end
$function$;

create function cloud_private.request_job_cancellation(
  p_job_id uuid,
  p_expected_row_version bigint,
  p_request_sha256 text
)
returns table (job_id uuid, status text, row_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_job cloud_control.jobs%rowtype;
  v_next_status text;
  v_row_version bigint;
begin
  if v_member_id is null then
    raise exception 'member context is missing' using errcode = '42501';
  end if;
  if p_request_sha256 is null or p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid request digest' using errcode = '22023';
  end if;
  select job.* into v_job
  from cloud_control.jobs as job
  where job.id = p_job_id and job.member_id = v_member_id
  for update;
  if not found or v_job.row_version <> p_expected_row_version then
    raise exception 'job version conflict' using errcode = '40001';
  end if;
  if v_job.status in ('draft', 'awaiting_upload', 'queued_cloud') then
    v_next_status := 'cancelled';
  elsif v_job.status in ('leased', 'importing_local', 'accepted_local', 'running_local') then
    v_next_status := 'cancel_requested';
  else
    raise exception 'job cannot be cancelled in current state' using errcode = '55000';
  end if;

  update cloud_control.jobs as job
  set status = v_next_status
  where job.id = p_job_id
  returning job.row_version into v_row_version;
  insert into cloud_control.job_events (
    job_id, member_id, sequence, event_type, safe_stage
  ) values (
    p_job_id, v_member_id, cloud_private.next_job_event_sequence(p_job_id),
    'cancellation_requested', v_next_status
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

create function cloud_private.request_account_deletion(
  p_idempotency_key text,
  p_request_sha256 text
)
returns table (deletion_request_id uuid, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_existing cloud_private.idempotency_records%rowtype;
  v_deletion_id uuid := gen_random_uuid();
begin
  if v_member_id is null then
    raise exception 'member context is missing' using errcode = '42501';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 is null or p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid deletion request' using errcode = '22023';
  end if;

  select record.* into v_existing
  from cloud_private.idempotency_records as record
  where record.member_id = v_member_id
    and record.operation = 'request_account_deletion'
    and record.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_sha256 <> p_request_sha256 then
      raise exception 'idempotency key content conflict' using errcode = '23505';
    end if;
    return query select v_existing.resource_id, false;
    return;
  end if;

  perform 1 from cloud_control.members as member
  where member.id = v_member_id
    and member.account_status in ('pending_owner_approval', 'active', 'suspended')
  for update;
  if not found then
    raise exception 'member cannot request deletion in current state' using errcode = '55000';
  end if;

  update cloud_control.members as member
  set account_status = 'deletion_pending'
  where member.id = v_member_id;
  insert into cloud_control.deletion_requests (
    id, member_id, request_kind
  ) values (
    v_deletion_id, v_member_id, 'account'
  );
  insert into cloud_private.retention_tombstones (
    deletion_request_id, pseudonymous_member_sha256, scope
  )
  select v_deletion_id, identity.subject_sha256, 'account'
  from cloud_private.identity_mappings as identity
  where identity.member_id = v_member_id;
  insert into cloud_private.idempotency_records (
    member_id, operation, idempotency_key, request_sha256,
    resource_kind, resource_id, expires_at
  ) values (
    v_member_id, 'request_account_deletion', p_idempotency_key, p_request_sha256,
    'deletion_request', v_deletion_id, statement_timestamp() + interval '30 days'
  );
  insert into cloud_private.audit_events (
    member_id, actor_kind, action, resource_kind, resource_id, request_sha256
  ) values (
    v_member_id, 'member', 'account_deletion_requested', 'deletion_request',
    v_deletion_id, p_request_sha256
  );
  return query select v_deletion_id, true;
end
$function$;

create function cloud_private.save_named_memory(
  p_memory_id uuid,
  p_artifact_id uuid,
  p_label text,
  p_idempotency_key text,
  p_request_sha256 text
)
returns table (memory_id uuid, created boolean, state text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_existing cloud_private.idempotency_records%rowtype;
begin
  if v_member_id is null then
    raise exception 'member context is missing' using errcode = '42501';
  end if;
  if p_memory_id is null
    or p_label is null or char_length(p_label) not between 1 and 160
    or p_idempotency_key is null or char_length(p_idempotency_key) not between 16 and 200
    or p_request_sha256 is null or p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid memory request' using errcode = '22023';
  end if;
  perform 1
  from cloud_control.members as member
  join cloud_control.member_settings as settings on settings.member_id = member.id
  where member.id = v_member_id
    and member.account_status = 'active'
    and settings.memory_enabled
  for update of member;
  if not found then
    raise exception 'memory is not enabled for this member' using errcode = '42501';
  end if;

  select record.* into v_existing
  from cloud_private.idempotency_records as record
  where record.member_id = v_member_id
    and record.operation = 'save_named_memory'
    and record.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_sha256 <> p_request_sha256 then
      raise exception 'idempotency key content conflict' using errcode = '23505';
    end if;
    return query
      select memory.id, false, memory.state
      from cloud_control.memory_index as memory
      where memory.id = v_existing.resource_id and memory.member_id = v_member_id;
    return;
  end if;

  perform 1
  from cloud_control.artifacts as artifact
  where artifact.id = p_artifact_id
    and artifact.member_id = v_member_id
    and artifact.state = 'available';
  if not found then
    raise exception 'artifact is unavailable' using errcode = '42501';
  end if;

  insert into cloud_control.memory_index (id, member_id, artifact_id, label)
  values (p_memory_id, v_member_id, p_artifact_id, p_label);
  insert into cloud_private.idempotency_records (
    member_id, operation, idempotency_key, request_sha256,
    resource_kind, resource_id, expires_at
  ) values (
    v_member_id, 'save_named_memory', p_idempotency_key, p_request_sha256,
    'memory', p_memory_id, statement_timestamp() + interval '30 days'
  );
  insert into cloud_private.audit_events (
    member_id, actor_kind, action, resource_kind, resource_id, request_sha256
  ) values (
    v_member_id, 'member', 'named_memory_saved', 'memory', p_memory_id,
    p_request_sha256
  );
  return query select p_memory_id, true, 'saved'::text;
end
$function$;

create function cloud_private.forget_named_memory(
  p_memory_id uuid,
  p_expected_row_version bigint,
  p_request_sha256 text
)
returns table (memory_id uuid, state text, row_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_member_id uuid := cloud_private.current_member_id();
  v_row_version bigint;
begin
  if v_member_id is null then
    raise exception 'member context is missing' using errcode = '42501';
  end if;
  if p_request_sha256 is null or p_request_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid request digest' using errcode = '22023';
  end if;
  update cloud_control.memory_index as memory
  set state = 'forget_pending'
  where memory.id = p_memory_id
    and memory.member_id = v_member_id
    and memory.state = 'saved'
    and memory.row_version = p_expected_row_version
  returning memory.row_version into v_row_version;
  if not found then
    raise exception 'memory version conflict or invalid state' using errcode = '40001';
  end if;
  insert into cloud_private.audit_events (
    member_id, actor_kind, action, resource_kind, resource_id, request_sha256
  ) values (
    v_member_id, 'member', 'named_memory_forget_requested', 'memory', p_memory_id,
    p_request_sha256
  );
  return query select p_memory_id, 'forget_pending'::text, v_row_version;
end
$function$;

create function cloud_private.create_station_enrollment(
  p_code_sha256 text,
  p_challenge_sha256 text,
  p_proposed_device_id uuid,
  p_expires_at timestamptz
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_subject_sha256 text := cloud_private.current_pairing_subject_sha256();
  v_binding_id uuid;
  v_enrollment_id uuid := gen_random_uuid();
begin
  if v_subject_sha256 is null then
    raise exception 'pairing context is missing' using errcode = '42501';
  end if;
  if p_code_sha256 is null or p_code_sha256 !~ '^[0-9a-f]{64}$'
    or p_challenge_sha256 is null or p_challenge_sha256 !~ '^[0-9a-f]{64}$'
    or p_proposed_device_id is null
    or p_expires_at <= statement_timestamp()
    or p_expires_at > statement_timestamp() + interval '15 minutes' then
    raise exception 'invalid enrollment envelope' using errcode = '22023';
  end if;
  select binding.id into v_binding_id
  from cloud_private.pairing_operator_bindings as binding
  where binding.subject_sha256 = v_subject_sha256 and binding.state = 'active'
  for update;
  if not found then
    raise exception 'pairing operator is not active' using errcode = '42501';
  end if;
  if exists (
    select 1 from cloud_private.enrollment_codes as enrollment
    where enrollment.operator_binding_id = v_binding_id
      and enrollment.consumed_at is null
      and enrollment.expires_at > statement_timestamp()
  ) then
    raise exception 'an active enrollment already exists' using errcode = '55000';
  end if;
  insert into cloud_private.enrollment_codes (
    id, operator_binding_id, code_sha256, challenge_sha256,
    proposed_device_id, expires_at
  ) values (
    v_enrollment_id, v_binding_id, p_code_sha256, p_challenge_sha256,
    p_proposed_device_id, p_expires_at
  );
  return v_enrollment_id;
end
$function$;

create function cloud_private.consume_station_enrollment(
  p_enrollment_id uuid,
  p_code_sha256 text,
  p_challenge_sha256 text,
  p_public_key bytea,
  p_public_key_sha256 text,
  p_protocol_major integer,
  p_protocol_minor integer,
  p_build_identity text
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_subject_sha256 text := cloud_private.current_pairing_subject_sha256();
  v_enrollment cloud_private.enrollment_codes%rowtype;
  v_binding cloud_private.pairing_operator_bindings%rowtype;
begin
  if v_subject_sha256 is null then
    raise exception 'pairing context is missing' using errcode = '42501';
  end if;
  if p_public_key is null or octet_length(p_public_key) <> 32
    or p_public_key_sha256 is null or p_public_key_sha256 !~ '^[0-9a-f]{64}$'
    or p_protocol_major < 1 or p_protocol_minor < 0
    or p_build_identity is null or char_length(p_build_identity) not between 1 and 128 then
    raise exception 'invalid device enrollment material' using errcode = '22023';
  end if;
  select enrollment.* into v_enrollment
  from cloud_private.enrollment_codes as enrollment
  where enrollment.id = p_enrollment_id
  for update;
  if not found
    or v_enrollment.consumed_at is not null
    or v_enrollment.expires_at <= statement_timestamp()
    or v_enrollment.code_sha256 <> p_code_sha256
    or v_enrollment.challenge_sha256 <> p_challenge_sha256 then
    raise exception 'enrollment is invalid or expired' using errcode = '42501';
  end if;
  select binding.* into v_binding
  from cloud_private.pairing_operator_bindings as binding
  where binding.id = v_enrollment.operator_binding_id
    and binding.subject_sha256 = v_subject_sha256
    and binding.state = 'active'
  for update;
  if not found then
    raise exception 'pairing operator is not active' using errcode = '42501';
  end if;
  if exists (
    select 1 from cloud_private.bridge_devices as device
    where device.status = 'active' and device.revoked_at is null
  ) then
    raise exception 'an active station is already paired' using errcode = '55000';
  end if;

  insert into cloud_private.bridge_devices (
    id, public_key, public_key_sha256, protocol_major, protocol_minor,
    build_identity, status, paired_at
  ) values (
    v_enrollment.proposed_device_id, p_public_key, p_public_key_sha256,
    p_protocol_major, p_protocol_minor, p_build_identity, 'active', statement_timestamp()
  );
  update cloud_private.enrollment_codes as enrollment
  set consumed_at = statement_timestamp()
  where enrollment.id = p_enrollment_id;
  update cloud_private.pairing_operator_bindings as binding
  set state = 'consumed', consumed_at = statement_timestamp()
  where binding.id = v_binding.id;
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, resource_id
  ) values (
    v_enrollment.proposed_device_id, 'identity_event', 'station_paired',
    'bridge_device', v_enrollment.proposed_device_id
  );
  return v_enrollment.proposed_device_id;
end
$function$;

create function cloud_private.claim_next_job(
  p_device_id uuid,
  p_lease_token_sha256 text,
  p_lease_seconds integer,
  p_contract_major integer
)
returns table (
  job_id uuid,
  member_id uuid,
  attempt_number integer,
  lease_expires_at timestamptz,
  row_version bigint,
  payload jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_job cloud_control.jobs%rowtype;
  v_device cloud_private.bridge_devices%rowtype;
  v_row_version bigint;
  v_lease_expires_at timestamptz;
  v_payload jsonb;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_lease_token_sha256 is null or p_lease_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_lease_seconds not between 60 and 1800 then
    raise exception 'invalid lease request' using errcode = '22023';
  end if;
  select device.* into strict v_device
  from cloud_private.bridge_devices as device
  where device.id = p_device_id
  for update;
  if v_device.protocol_major <> p_contract_major then
    raise exception 'incompatible protocol major' using errcode = '0A000';
  end if;
  if not exists (
    select 1 from cloud_control.global_controls as controls
    where controls.singleton and controls.intake_state = 'active'
  ) then
    return;
  end if;

  select job.* into v_job
  from cloud_control.jobs as job
  join cloud_control.members as member on member.id = job.member_id
  where job.status in ('queued_cloud', 'failed_retryable')
    and job.attempt_count < job.max_attempts
    and job.expires_at > statement_timestamp()
    and member.account_status = 'active'
    and (
      not job.provider_bearing
      or (
        select count(*)
        from cloud_control.jobs as active_provider_job
        where active_provider_job.provider_bearing
          and active_provider_job.status in (
            'leased', 'importing_local', 'accepted_local', 'running_local',
            'result_pending_delivery'
          )
      ) < (
        select controls.global_provider_concurrency
        from cloud_control.global_controls as controls
        where controls.singleton and controls.intake_state = 'active'
      )
    )
    and not exists (
      select 1 from cloud_private.job_leases as lease
      where lease.job_id = job.id and lease.released_at is null
    )
  order by job.created_at, job.id
  for update of job skip locked
  limit 1;
  if not found then
    return;
  end if;

  v_lease_expires_at := statement_timestamp()
    + make_interval(secs => p_lease_seconds);
  update cloud_control.jobs as job
  set status = 'leased',
      attempt_count = job.attempt_count + 1,
      safe_error_code = null,
      safe_error_message = null
  where job.id = v_job.id
  returning job.row_version into v_row_version;
  insert into cloud_private.job_leases (
    job_id, member_id, device_id, attempt_number, lease_token_sha256,
    row_version_at_claim, expires_at
  ) values (
    v_job.id, v_job.member_id, p_device_id, v_job.attempt_count + 1,
    p_lease_token_sha256, v_row_version, v_lease_expires_at
  );
  insert into cloud_private.job_attempts (
    job_id, member_id, device_id, attempt_number
  ) values (
    v_job.id, v_job.member_id, p_device_id, v_job.attempt_count + 1
  );
  insert into cloud_control.job_events (
    job_id, member_id, sequence, event_type, safe_stage,
    safe_payload
  ) values (
    v_job.id, v_job.member_id, cloud_private.next_job_event_sequence(v_job.id),
    'job_leased', 'leased',
    jsonb_build_object('attempt', v_job.attempt_count + 1)
  );
  select job_payload.payload into strict v_payload
  from cloud_private.job_payloads as job_payload
  where job_payload.job_id = v_job.id and job_payload.member_id = v_job.member_id;

  return query
    select v_job.id, v_job.member_id, v_job.attempt_count + 1,
      v_lease_expires_at, v_row_version, v_payload;
end
$function$;

create function cloud_private.renew_job_lease(
  p_device_id uuid,
  p_job_id uuid,
  p_lease_token_sha256 text,
  p_expected_row_version bigint,
  p_lease_seconds integer
)
returns table (job_id uuid, lease_expires_at timestamptz, row_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_job cloud_control.jobs%rowtype;
  v_expires timestamptz;
  v_row_version bigint;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_lease_token_sha256 is null or p_lease_token_sha256 !~ '^[0-9a-f]{64}$'
    or p_lease_seconds not between 60 and 1800 then
    raise exception 'invalid lease renewal' using errcode = '22023';
  end if;
  select job.* into v_job
  from cloud_control.jobs as job
  where job.id = p_job_id
  for update;
  if not found or v_job.row_version <> p_expected_row_version
    or v_job.status not in (
      'leased', 'importing_local', 'accepted_local', 'running_local',
      'result_pending_delivery', 'cancel_requested'
    ) then
    raise exception 'job lease version conflict' using errcode = '40001';
  end if;
  perform 1
  from cloud_private.job_leases as lease
  where lease.job_id = p_job_id
    and lease.device_id = p_device_id
    and lease.lease_token_sha256 = p_lease_token_sha256
    and lease.released_at is null
    and lease.expires_at > statement_timestamp()
  for update;
  if not found then
    raise exception 'active lease not found' using errcode = '42501';
  end if;

  v_expires := statement_timestamp() + make_interval(secs => p_lease_seconds);
  update cloud_private.job_leases as lease
  set heartbeat_at = statement_timestamp(), expires_at = v_expires
  where lease.job_id = p_job_id and lease.released_at is null;
  update cloud_control.jobs as job
  set row_version = job.row_version
  where job.id = p_job_id
  returning job.row_version into v_row_version;
  return query select p_job_id, v_expires, v_row_version;
end
$function$;

create function cloud_private.advance_job(
  p_device_id uuid,
  p_job_id uuid,
  p_lease_token_sha256 text,
  p_expected_row_version bigint,
  p_target_status text,
  p_safe_event_type text,
  p_safe_payload jsonb,
  p_evidence_sha256 text,
  p_local_mapping_key_sha256 text default null
)
returns table (job_id uuid, status text, row_version bigint)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_job cloud_control.jobs%rowtype;
  v_row_version bigint;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_target_status not in (
    'importing_local', 'accepted_local', 'running_local', 'result_pending_delivery',
    'cancelled', 'failed_retryable', 'failed_terminal', 'suspended'
  ) or p_safe_event_type is null or p_safe_event_type !~ '^[a-z][a-z0-9_]{1,63}$'
    or p_safe_payload is null or jsonb_typeof(p_safe_payload) <> 'object'
    or octet_length(p_safe_payload::text) > 8192
    or p_evidence_sha256 is null or p_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or (p_local_mapping_key_sha256 is not null
      and p_local_mapping_key_sha256 !~ '^[0-9a-f]{64}$') then
    raise exception 'invalid progress envelope' using errcode = '22023';
  end if;
  select job.* into v_job
  from cloud_control.jobs as job
  where job.id = p_job_id
  for update;
  if not found or v_job.row_version <> p_expected_row_version then
    raise exception 'job version conflict' using errcode = '40001';
  end if;
  perform 1
  from cloud_private.job_leases as lease
  where lease.job_id = p_job_id
    and lease.device_id = p_device_id
    and lease.lease_token_sha256 = p_lease_token_sha256
    and lease.released_at is null
    and lease.expires_at > statement_timestamp()
  for update;
  if not found then
    raise exception 'active lease not found' using errcode = '42501';
  end if;

  if p_target_status = 'accepted_local' then
    if p_local_mapping_key_sha256 is null then
      raise exception 'local mapping evidence is required' using errcode = '22023';
    end if;
    insert into cloud_private.local_mapping_events (
      job_id, member_id, event_kind, local_mapping_key_sha256, evidence_sha256
    ) values (
      p_job_id, v_job.member_id, 'accepted_local',
      p_local_mapping_key_sha256, p_evidence_sha256
    ) on conflict (job_id, event_kind, evidence_sha256) do nothing;
  end if;

  update cloud_control.jobs as job
  set status = p_target_status,
      safe_error_code = case
        when p_target_status in ('failed_retryable', 'failed_terminal')
          then coalesce(p_safe_payload ->> 'code', 'processing_failed')
        else null
      end,
      safe_error_message = case
        when p_target_status in ('failed_retryable', 'failed_terminal')
          then left(coalesce(p_safe_payload ->> 'message', 'Processing failed.'), 500)
        else null
      end
  where job.id = p_job_id
  returning job.row_version into v_row_version;
  insert into cloud_control.job_events (
    job_id, member_id, sequence, event_type, safe_stage, safe_payload
  ) values (
    p_job_id, v_job.member_id, cloud_private.next_job_event_sequence(p_job_id),
    p_safe_event_type, p_target_status, p_safe_payload
  );

  if p_target_status = 'accepted_local' then
    update cloud_private.job_attempts as attempt
    set state = 'accepted_local'
    where attempt.job_id = p_job_id and attempt.attempt_number = v_job.attempt_count;
  elsif p_target_status in ('cancelled', 'failed_retryable', 'failed_terminal') then
    update cloud_private.job_attempts as attempt
    set state = case when p_target_status = 'cancelled' then 'cancelled' else 'failed' end,
        finished_at = statement_timestamp(),
        safe_failure_code = case
          when p_target_status = 'cancelled' then null
          else coalesce(p_safe_payload ->> 'code', 'processing_failed')
        end
    where attempt.job_id = p_job_id and attempt.attempt_number = v_job.attempt_count;
    update cloud_private.job_leases as lease
    set released_at = statement_timestamp(),
        release_reason = case
          when p_target_status = 'cancelled' then 'cancelled' else 'failed'
        end
    where lease.job_id = p_job_id and lease.released_at is null;
  end if;
  return query select p_job_id, p_target_status, v_row_version;
end
$function$;

create function cloud_private.complete_job_delivery(
  p_device_id uuid,
  p_job_id uuid,
  p_lease_token_sha256 text,
  p_expected_row_version bigint,
  p_artifact_id uuid,
  p_artifact_type text,
  p_storage_object_key text,
  p_artifact_sha256 text,
  p_byte_count bigint,
  p_provenance_summary jsonb,
  p_delivery_evidence_sha256 text
)
returns table (artifact_id uuid, row_version bigint, created boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_job cloud_control.jobs%rowtype;
  v_row_version bigint;
  v_max_result_bytes bigint;
  v_existing_sha256 text;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_artifact_id is null
    or p_artifact_sha256 is null or p_artifact_sha256 !~ '^[0-9a-f]{64}$'
    or p_delivery_evidence_sha256 is null
      or p_delivery_evidence_sha256 !~ '^[0-9a-f]{64}$'
    or p_provenance_summary is null or jsonb_typeof(p_provenance_summary) <> 'object'
    or octet_length(p_provenance_summary::text) > 65536 then
    raise exception 'invalid completion envelope' using errcode = '22023';
  end if;
  select job.* into v_job
  from cloud_control.jobs as job
  where job.id = p_job_id
  for update;
  if not found then
    raise exception 'job not found' using errcode = '42501';
  end if;
  if v_job.status = 'completed' then
    select artifact.sha256 into v_existing_sha256
    from cloud_control.artifacts as artifact
    where artifact.id = p_artifact_id
      and artifact.job_id = p_job_id
      and artifact.member_id = v_job.member_id;
    if v_existing_sha256 = p_artifact_sha256 then
      return query select p_artifact_id, v_job.row_version, false;
      return;
    end if;
    raise exception 'completion conflicts with canonical artifact' using errcode = '23505';
  end if;
  if v_job.status <> 'result_pending_delivery'
    or v_job.row_version <> p_expected_row_version then
    raise exception 'job version conflict at delivery' using errcode = '40001';
  end if;
  if p_storage_object_key not like
      v_job.member_id::text || '/' || p_job_id::text || '/%'
    or p_storage_object_key !~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
    or p_storage_object_key ~ '(^|/)[.]{1,2}(/|$)'
    or char_length(p_storage_object_key) not between 20 and 512 then
    raise exception 'result object key is not authoritative' using errcode = '22023';
  end if;
  select quota.max_result_bytes into strict v_max_result_bytes
  from cloud_control.members as member
  join cloud_control.quota_profiles as quota on quota.id = member.quota_profile_id
  where member.id = v_job.member_id;
  if p_byte_count < 1 or p_byte_count > v_max_result_bytes then
    raise exception 'result exceeds assigned quota' using errcode = '54000';
  end if;
  perform 1
  from cloud_private.job_leases as lease
  where lease.job_id = p_job_id
    and lease.device_id = p_device_id
    and lease.lease_token_sha256 = p_lease_token_sha256
    and lease.released_at is null
    and lease.expires_at > statement_timestamp()
  for update;
  if not found then
    raise exception 'active lease not found' using errcode = '42501';
  end if;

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
  ) on conflict (job_id, event_kind, evidence_sha256) do nothing;
  update cloud_control.jobs as job
  set status = 'completed'
  where job.id = p_job_id
  returning job.row_version into v_row_version;
  update cloud_private.job_leases as lease
  set released_at = statement_timestamp(), release_reason = 'completed'
  where lease.job_id = p_job_id and lease.released_at is null;
  update cloud_private.job_attempts as attempt
  set state = 'completed', finished_at = statement_timestamp()
  where attempt.job_id = p_job_id and attempt.attempt_number = v_job.attempt_count;
  update cloud_private.quota_reservations as reservation
  set state = 'consumed', finalized_at = statement_timestamp()
  where reservation.job_id = p_job_id and reservation.state = 'reserved';
  insert into cloud_control.job_events (
    job_id, member_id, sequence, event_type, safe_stage,
    safe_payload
  ) values (
    p_job_id, v_job.member_id, cloud_private.next_job_event_sequence(p_job_id),
    'job_completed', 'completed', jsonb_build_object('artifact_id', p_artifact_id)
  );
  return query select p_artifact_id, v_row_version, true;
end
$function$;

create function cloud_private.authorize_lease_reclaim(
  p_device_id uuid,
  p_job_id uuid,
  p_lease_token_sha256 text,
  p_reconciliation_evidence_sha256 text
)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_job cloud_control.jobs%rowtype;
  v_row_version bigint;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_reconciliation_evidence_sha256 is null
    or p_reconciliation_evidence_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'reconciliation evidence is required' using errcode = '22023';
  end if;
  select job.* into v_job
  from cloud_control.jobs as job
  where job.id = p_job_id
  for update;
  if not found or v_job.status not in (
    'leased', 'importing_local', 'accepted_local', 'running_local',
    'result_pending_delivery', 'cancel_requested'
  ) then
    raise exception 'job is not eligible for lease reconciliation' using errcode = '55000';
  end if;
  perform 1
  from cloud_private.job_leases as lease
  where lease.job_id = p_job_id
    and lease.device_id = p_device_id
    and lease.lease_token_sha256 = p_lease_token_sha256
    and lease.released_at is null
    and lease.expires_at <= statement_timestamp()
  for update;
  if not found then
    raise exception 'expired lease not found' using errcode = '42501';
  end if;
  insert into cloud_private.local_mapping_events (
    job_id, member_id, event_kind, evidence_sha256
  ) values (
    p_job_id, v_job.member_id, 'lease_reclaim_authorized',
    p_reconciliation_evidence_sha256
  ) on conflict (job_id, event_kind, evidence_sha256) do nothing;
  update cloud_private.job_leases as lease
  set released_at = statement_timestamp(), release_reason = 'expired_reconciled'
  where lease.job_id = p_job_id and lease.released_at is null;
  update cloud_private.job_attempts as attempt
  set state = 'failed', finished_at = statement_timestamp(),
      safe_failure_code = 'lease_expired_reconciled'
  where attempt.job_id = p_job_id and attempt.attempt_number = v_job.attempt_count;
  update cloud_control.jobs as job
  set status = 'failed_retryable',
      safe_error_code = 'lease_expired_reconciled',
      safe_error_message = 'The station reconciled an expired lease; retry is safe.'
  where job.id = p_job_id
  returning job.row_version into v_row_version;
  insert into cloud_control.job_events (
    job_id, member_id, sequence, event_type, safe_stage
  ) values (
    p_job_id, v_job.member_id, cloud_private.next_job_event_sequence(p_job_id),
    'lease_expired_reconciled', 'failed_retryable'
  );
  return v_row_version;
end
$function$;

create function cloud_private.record_station_heartbeat(
  p_device_id uuid,
  p_state text,
  p_contract_major integer,
  p_contract_minor integer,
  p_build_identity text,
  p_bounded_capacity integer,
  p_bounded_queue_depth integer
)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_device cloud_private.bridge_devices%rowtype;
  v_row_version bigint;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_state not in ('online', 'paused', 'degraded', 'incompatible_protocol')
    or p_bounded_capacity not between 0 and 1000
    or p_bounded_queue_depth not between 0 and 1000 then
    raise exception 'invalid heartbeat projection' using errcode = '22023';
  end if;
  select device.* into strict v_device
  from cloud_private.bridge_devices as device where device.id = p_device_id;
  if p_build_identity <> v_device.build_identity
    or p_contract_major <> v_device.protocol_major
    or p_contract_minor < 0 then
    raise exception 'heartbeat build or protocol mismatch' using errcode = '0A000';
  end if;
  update cloud_control.station_status as station
  set device_id = p_device_id,
      state = p_state,
      last_heartbeat_at = statement_timestamp(),
      compatible_contract_major = p_contract_major,
      compatible_contract_minor = p_contract_minor,
      safe_build_identity = p_build_identity,
      bounded_capacity = p_bounded_capacity,
      bounded_queue_depth = p_bounded_queue_depth
  where station.singleton
  returning station.row_version into v_row_version;
  return v_row_version;
end
$function$;

create function cloud_private.revoke_current_device(
  p_device_id uuid,
  p_reason_code text,
  p_idempotency_key text,
  p_command_sha256 text
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_device cloud_private.bridge_devices%rowtype;
  v_job cloud_control.jobs%rowtype;
  v_target_status text;
begin
  if cloud_private.current_device_id() is distinct from p_device_id then
    raise exception 'verified device context does not match' using errcode = '42501';
  end if;
  if p_reason_code is null or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or p_idempotency_key is null or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 is null or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid device revocation command' using errcode = '22023';
  end if;
  select device.* into strict v_device
  from cloud_private.bridge_devices as device
  where device.id = p_device_id
  for update;
  if exists (
    select 1 from cloud_private.revocation_records as revocation
    where revocation.revocation_kind = 'bridge_device'
      and revocation.idempotency_key = p_idempotency_key
  ) then
    if exists (
      select 1 from cloud_private.revocation_records as revocation
      where revocation.revocation_kind = 'bridge_device'
        and revocation.idempotency_key = p_idempotency_key
        and revocation.target_sha256 = v_device.public_key_sha256
        and revocation.reason_code = p_reason_code
    ) then
      return false;
    end if;
    raise exception 'device revocation idempotency conflict' using errcode = '23505';
  end if;
  perform cloud_private.assert_active_device(p_device_id);

  for v_job in
    select job.*
    from cloud_control.jobs as job
    join cloud_private.job_leases as lease on lease.job_id = job.id
    where lease.device_id = p_device_id and lease.released_at is null
    order by job.id
    for update of job
  loop
    v_target_status := case
      when v_job.status in ('leased', 'importing_local', 'accepted_local', 'running_local')
        then 'suspended'
      when v_job.status = 'result_pending_delivery' then 'failed_retryable'
      when v_job.status = 'cancel_requested' then 'failed_terminal'
      else null
    end;
    if v_target_status is not null then
      update cloud_control.jobs as job
      set status = v_target_status,
          safe_error_code = 'station_revoked',
          safe_error_message = 'The paired owner station was revoked.'
      where job.id = v_job.id;
      insert into cloud_control.job_events (
        job_id, member_id, sequence, event_type, safe_stage
      ) values (
        v_job.id, v_job.member_id, cloud_private.next_job_event_sequence(v_job.id),
        'station_revoked', v_target_status
      );
    end if;
  end loop;

  update cloud_private.job_leases as lease
  set released_at = statement_timestamp(), release_reason = 'revoked'
  where lease.device_id = p_device_id and lease.released_at is null;
  update cloud_private.bridge_devices as device
  set status = 'revoked',
      revoked_at = statement_timestamp(),
      revoke_reason = p_reason_code
  where device.id = p_device_id;
  update cloud_control.station_status as station
  set state = 'offline', last_heartbeat_at = statement_timestamp()
  where station.singleton;
  insert into cloud_private.revocation_records (
    device_id, revocation_kind, target_sha256, reason_code,
    state, idempotency_key, applied_at
  ) values (
    p_device_id, 'bridge_device', v_device.public_key_sha256, p_reason_code,
    'applied', p_idempotency_key, statement_timestamp()
  );
  insert into cloud_private.audit_events (
    device_id, actor_kind, action, resource_kind, resource_id,
    reason_code, request_sha256
  ) values (
    p_device_id, 'owner_device', 'bridge_device_revoked',
    'bridge_device', p_device_id, p_reason_code, p_command_sha256
  );
  return true;
end
$function$;

create function cloud_private.admin_set_member_status(
  p_device_id uuid,
  p_member_id uuid,
  p_expected_row_version bigint,
  p_target_status text,
  p_reason_code text,
  p_idempotency_key text,
  p_command_sha256 text
)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_member cloud_control.members%rowtype;
  v_operation text;
  v_row_version bigint;
  v_deletion_id uuid;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_target_status not in ('active', 'suspended', 'deletion_pending')
    or p_reason_code is null or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or p_idempotency_key is null or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 is null or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid owner command' using errcode = '22023';
  end if;
  select member.* into v_member
  from cloud_control.members as member
  where member.id = p_member_id
  for update;
  if not found or v_member.row_version <> p_expected_row_version then
    raise exception 'member version conflict' using errcode = '40001';
  end if;
  if exists (
    select 1 from cloud_private.owner_admin_commands as command
    where command.device_id = p_device_id and command.idempotency_key = p_idempotency_key
      and command.command_sha256 = p_command_sha256
  ) then
    return v_member.row_version;
  end if;

  v_operation := case p_target_status
    when 'active' then case
      when v_member.account_status = 'pending_owner_approval' then 'approve_member'
      else 'reactivate_member'
    end
    when 'suspended' then 'suspend_member'
    when 'deletion_pending' then 'request_deletion'
  end;
  update cloud_control.members as member
  set account_status = p_target_status
  where member.id = p_member_id
  returning member.row_version into v_row_version;

  if p_target_status = 'deletion_pending' and not exists (
    select 1 from cloud_control.deletion_requests as deletion
    where deletion.member_id = p_member_id
      and deletion.request_kind = 'account'
      and deletion.completed_at is null
  ) then
    v_deletion_id := gen_random_uuid();
    insert into cloud_control.deletion_requests (id, member_id, request_kind)
    values (v_deletion_id, p_member_id, 'account');
    insert into cloud_private.retention_tombstones (
      deletion_request_id, pseudonymous_member_sha256, scope
    )
    select v_deletion_id, identity.subject_sha256, 'account'
    from cloud_private.identity_mappings as identity
    where identity.member_id = p_member_id;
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

create function cloud_private.admin_assign_quota(
  p_device_id uuid,
  p_member_id uuid,
  p_expected_row_version bigint,
  p_quota_profile_id uuid,
  p_reason_code text,
  p_idempotency_key text,
  p_command_sha256 text
)
returns bigint
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_row_version bigint;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_reason_code is null or p_reason_code !~ '^[a-z][a-z0-9_]{1,63}$'
    or p_idempotency_key is null or char_length(p_idempotency_key) not between 16 and 200
    or p_command_sha256 is null or p_command_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid quota assignment command' using errcode = '22023';
  end if;
  perform 1 from cloud_control.quota_profiles as quota
  where quota.id = p_quota_profile_id and quota.state = 'active';
  if not found then
    raise exception 'quota profile is not active' using errcode = '42501';
  end if;
  if exists (
    select 1 from cloud_private.owner_admin_commands as command
    where command.device_id = p_device_id and command.idempotency_key = p_idempotency_key
      and command.command_sha256 = p_command_sha256
  ) then
    select member.row_version into strict v_row_version
    from cloud_control.members as member where member.id = p_member_id;
    return v_row_version;
  end if;
  update cloud_control.members as member
  set quota_profile_id = p_quota_profile_id
  where member.id = p_member_id and member.row_version = p_expected_row_version
  returning member.row_version into v_row_version;
  if not found then
    raise exception 'member version conflict' using errcode = '40001';
  end if;
  insert into cloud_private.owner_admin_commands (
    device_id, member_id, operation, idempotency_key, reason_code, command_sha256
  ) values (
    p_device_id, p_member_id, 'assign_quota', p_idempotency_key,
    p_reason_code, p_command_sha256
  );
  insert into cloud_private.audit_events (
    member_id, device_id, actor_kind, action, resource_kind, resource_id,
    reason_code, request_sha256
  ) values (
    p_member_id, p_device_id, 'owner_device', 'quota_assigned',
    'member', p_member_id, p_reason_code, p_command_sha256
  );
  return v_row_version;
end
$function$;

create function cloud_private.acknowledge_local_deletion(
  p_device_id uuid,
  p_deletion_request_id uuid,
  p_evidence_sha256 text
)
returns table (deletion_request_id uuid, local_state text, completed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_deletion cloud_control.deletion_requests%rowtype;
  v_completed boolean;
begin
  perform cloud_private.assert_active_device(p_device_id);
  if p_evidence_sha256 is null or p_evidence_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'deletion evidence is required' using errcode = '22023';
  end if;
  select deletion.* into v_deletion
  from cloud_control.deletion_requests as deletion
  where deletion.id = p_deletion_request_id
  for update;
  if not found or v_deletion.local_state not in ('pending', 'sent', 'failed_retryable') then
    raise exception 'deletion is not awaiting local acknowledgment' using errcode = '55000';
  end if;
  update cloud_control.deletion_requests as deletion
  set local_state = 'acknowledged',
      local_acknowledged_at = statement_timestamp()
  where deletion.id = p_deletion_request_id;
  update cloud_private.retention_tombstones as tombstone
  set local_acknowledged_at = statement_timestamp()
  where tombstone.deletion_request_id = p_deletion_request_id;
  insert into cloud_private.audit_events (
    member_id, device_id, actor_kind, action, resource_kind, resource_id,
    request_sha256
  ) values (
    v_deletion.member_id, p_device_id, 'owner_device', 'local_deletion_acknowledged',
    'deletion_request', p_deletion_request_id, p_evidence_sha256
  );

  v_completed := v_deletion.cloud_state = 'complete'
    and v_deletion.storage_state = 'complete'
    and v_deletion.identity_state in ('not_applicable', 'complete');
  if v_completed then
    update cloud_control.deletion_requests as deletion
    set tombstone_state = 'reconciled', completed_at = statement_timestamp()
    where deletion.id = p_deletion_request_id;
    update cloud_private.retention_tombstones as tombstone
    set reconciled_at = statement_timestamp()
    where tombstone.deletion_request_id = p_deletion_request_id;
    update cloud_control.members as member
    set account_status = 'deleted'
    where member.id = v_deletion.member_id and member.account_status = 'deletion_pending';
  end if;
  return query select p_deletion_request_id, 'acknowledged'::text, v_completed;
end
$function$;

-- Force RLS on every relation, including private bookkeeping tables. The only
-- all-row policy belongs to a non-login, non-BYPASSRLS owner used by narrowly
-- allowlisted SECURITY DEFINER routines. Runtime roles cannot SET ROLE to it.
do $rls$
declare
  relation record;
begin
  for relation in
    select namespace.nspname as schema_name, class.relname as table_name
    from pg_catalog.pg_class as class
    join pg_catalog.pg_namespace as namespace on namespace.oid = class.relnamespace
    where namespace.nspname in ('cloud_control', 'cloud_private')
      and class.relkind in ('r', 'p')
  loop
    execute format(
      'alter table %I.%I enable row level security',
      relation.schema_name,
      relation.table_name
    );
    execute format(
      'alter table %I.%I force row level security',
      relation.schema_name,
      relation.table_name
    );
    execute format(
      'create policy cloud_schema_owner_all on %I.%I for all to cloud_schema_owner using (true) with check (true)',
      relation.schema_name,
      relation.table_name
    );
  end loop;
end
$rls$;

create policy portal_global_controls_select
on cloud_control.global_controls for select to cloud_portal_runtime
using (true);
create policy portal_active_quota_profiles_select
on cloud_control.quota_profiles for select to cloud_portal_runtime
using (state = 'active');
create policy portal_member_self_select
on cloud_control.members for select to cloud_portal_runtime
using (id = (select cloud_private.current_member_id()));

create policy portal_member_profiles_select
on cloud_control.member_profiles for select to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()));
create policy portal_member_profiles_update
on cloud_control.member_profiles for update to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()))
with check (member_id = (select cloud_private.current_member_id()));

create policy portal_member_settings_select
on cloud_control.member_settings for select to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()));
create policy portal_member_settings_update
on cloud_control.member_settings for update to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()))
with check (member_id = (select cloud_private.current_member_id()));

create policy portal_published_profiles_select
on cloud_control.public_processing_profiles for select to cloud_portal_runtime
using (state = 'published');
create policy portal_published_releases_select
on cloud_control.published_source_releases for select to cloud_portal_runtime
using (state = 'published');
create policy portal_published_aliases_select
on cloud_control.published_source_aliases for select to cloud_portal_runtime
using (exists (
  select 1 from cloud_control.published_source_releases as release
  where release.id = release_id and release.state = 'published'
));
create policy portal_station_status_select
on cloud_control.station_status for select to cloud_portal_runtime
using (true);

create policy portal_uploads_select
on cloud_control.uploads for select to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()));
create policy portal_upload_manifests_select
on cloud_control.upload_manifests for select to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()));
create policy portal_jobs_select
on cloud_control.jobs for select to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()));
create policy portal_job_sources_select
on cloud_control.job_sources for select to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()));
create policy portal_job_events_select
on cloud_control.job_events for select to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()));
create policy portal_artifacts_select
on cloud_control.artifacts for select to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()));
create policy portal_memory_index_select
on cloud_control.memory_index for select to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()));
create policy portal_deletion_requests_select
on cloud_control.deletion_requests for select to cloud_portal_runtime
using (member_id = (select cloud_private.current_member_id()));

revoke all on all tables in schema cloud_control from public;
revoke all on all tables in schema cloud_private from public;
revoke execute on all functions in schema cloud_control from public;
revoke execute on all functions in schema cloud_private from public;

do $managed_roles$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    if exists (select 1 from pg_catalog.pg_roles where rolname = role_name) then
      execute format('revoke all on all tables in schema cloud_control from %I', role_name);
      execute format('revoke all on all tables in schema cloud_private from %I', role_name);
      execute format('revoke execute on all functions in schema cloud_control from %I', role_name);
      execute format('revoke execute on all functions in schema cloud_private from %I', role_name);
    end if;
  end loop;
end
$managed_roles$;

grant usage on schema cloud_control to cloud_portal_runtime;
grant usage on schema cloud_private to cloud_portal_runtime;
grant usage on schema cloud_private to cloud_bridge_gateway_runtime;

grant select on table
  cloud_control.global_controls,
  cloud_control.quota_profiles,
  cloud_control.members,
  cloud_control.member_profiles,
  cloud_control.member_settings,
  cloud_control.public_processing_profiles,
  cloud_control.published_source_releases,
  cloud_control.published_source_aliases,
  cloud_control.station_status,
  cloud_control.uploads,
  cloud_control.upload_manifests,
  cloud_control.jobs,
  cloud_control.job_sources,
  cloud_control.job_events,
  cloud_control.artifacts,
  cloud_control.memory_index,
  cloud_control.deletion_requests
to cloud_portal_runtime;

grant update (
  display_name, locale, timezone, accessibility_preferences
) on table cloud_control.member_profiles to cloud_portal_runtime;
grant update (
  conversation_projection_enabled, memory_enabled, default_retention_days, preferences
) on table cloud_control.member_settings to cloud_portal_runtime;

grant execute on function cloud_private.current_member_id()
  to cloud_portal_runtime;
grant execute on function cloud_private.set_member_context(uuid)
  to cloud_portal_runtime;
grant execute on function cloud_private.resolve_identity_subject(text)
  to cloud_portal_runtime;
grant execute on function cloud_private.register_identity_subject(text, text)
  to cloud_portal_runtime;
grant execute on function cloud_private.accept_member_policies(text, text, text)
  to cloud_portal_runtime;
grant execute on function cloud_private.reserve_upload(
  uuid, text, text, text, text, text, bigint, text
) to cloud_portal_runtime;
grant execute on function cloud_private.finalize_upload_validation(
  uuid, bigint, text, text, text
) to cloud_portal_runtime;
grant execute on function cloud_private.submit_job(
  text, text, text, uuid, integer, uuid, integer, boolean, uuid[], uuid[], jsonb
) to cloud_portal_runtime;
grant execute on function cloud_private.request_job_cancellation(uuid, bigint, text)
  to cloud_portal_runtime;
grant execute on function cloud_private.request_account_deletion(text, text)
  to cloud_portal_runtime;
grant execute on function cloud_private.save_named_memory(uuid, uuid, text, text, text)
  to cloud_portal_runtime;
grant execute on function cloud_private.forget_named_memory(uuid, bigint, text)
  to cloud_portal_runtime;
grant execute on function cloud_private.current_pairing_subject_sha256()
  to cloud_portal_runtime;
grant execute on function cloud_private.set_verified_pairing_context(text)
  to cloud_portal_runtime;
grant execute on function cloud_private.create_station_enrollment(
  text, text, uuid, timestamptz
) to cloud_portal_runtime;
grant execute on function cloud_private.consume_station_enrollment(
  uuid, text, text, bytea, text, integer, integer, text
) to cloud_portal_runtime;

grant execute on function cloud_private.current_device_id()
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.set_verified_device_context(uuid)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.claim_next_job(uuid, text, integer, integer)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.renew_job_lease(uuid, uuid, text, bigint, integer)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.advance_job(
  uuid, uuid, text, bigint, text, text, jsonb, text, text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.complete_job_delivery(
  uuid, uuid, text, bigint, uuid, text, text, text, bigint, jsonb, text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.authorize_lease_reclaim(uuid, uuid, text, text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.record_station_heartbeat(
  uuid, text, integer, integer, text, integer, integer
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.revoke_current_device(uuid, text, text, text)
  to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_set_member_status(
  uuid, uuid, bigint, text, text, text, text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.admin_assign_quota(
  uuid, uuid, bigint, uuid, text, text, text
) to cloud_bridge_gateway_runtime;
grant execute on function cloud_private.acknowledge_local_deletion(uuid, uuid, text)
  to cloud_bridge_gateway_runtime;

reset role;
