-- Authoritative recovery/cancellation for a lost initial-pairing response. The exact enrollment
-- identity is both the advisory-lock key and the stable request identity, so create, proof
-- consumption, and cancellation cannot cross in flight.
set local role cloud_schema_owner;

alter table cloud_private.pairing_sessions
  drop constraint pairing_sessions_state_check;
alter table cloud_private.pairing_sessions
  add constraint pairing_sessions_state_check
  check (state in ('pending', 'challenged', 'consumed', 'expired', 'failed', 'cancelled'));

create table cloud_private.initial_pairing_cancellation_tombstones (
  request_id uuid primary key,
  operator_binding_id uuid not null
    references cloud_private.pairing_operator_bindings(id) on delete restrict,
  enrollment_id uuid not null unique,
  proposed_device_id uuid not null unique,
  key_version integer not null check (key_version = 1),
  public_key_sha256 text not null unique check (public_key_sha256 ~ '^[0-9a-f]{64}$'),
  reason text not null check (reason = 'cancelled_before_consumption'),
  cancelled_at timestamptz not null default statement_timestamp(),
  check (request_id = enrollment_id)
);
alter table cloud_private.initial_pairing_cancellation_tombstones enable row level security;
alter table cloud_private.initial_pairing_cancellation_tombstones force row level security;
create policy cloud_schema_owner_all
  on cloud_private.initial_pairing_cancellation_tombstones
  for all to cloud_schema_owner using (true) with check (true);

create or replace function cloud_private.create_pairing_session(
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
  if p_session_id is null then
    raise exception 'invalid or unauthorized pairing session' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_session_id::text, 0));
  select binding.id into v_binding_id from cloud_private.pairing_operator_bindings as binding
  where binding.subject_sha256 = v_subject_sha256 and binding.state = 'active' for update;
  if not found or p_code_sha256 !~ '^[0-9a-f]{64}$' or octet_length(p_public_key) <> 32
    or p_public_key_sha256 !~ '^[0-9a-f]{64}$'
    or encode(pg_catalog.sha256(p_public_key), 'hex') <> p_public_key_sha256
    or p_protocol_major < 1 or p_protocol_minor < 0
    or char_length(p_build_identity) not between 8 and 128
    or p_expires_at <= statement_timestamp()
    or p_expires_at > statement_timestamp() + interval '15 minutes' then
    raise exception 'invalid or unauthorized pairing session' using errcode = '42501';
  end if;
  if exists (
    select 1 from cloud_private.initial_pairing_cancellation_tombstones tombstone
    where tombstone.enrollment_id = p_session_id
      or tombstone.proposed_device_id = p_proposed_device_id
      or tombstone.public_key_sha256 = p_public_key_sha256
  ) then
    raise exception 'pairing enrollment is terminally cancelled' using errcode = '42501';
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

create or replace function cloud_private.consume_verified_pairing_proof(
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
  if p_session_id is null then
    raise exception 'pairing proof denied' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_session_id::text, 0));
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
      or v_device.id is null
      or not exists (
        select 1 from cloud_private.device_key_versions key
        where key.device_id = v_session.proposed_device_id
          and key.key_version = v_session.key_version
          and key.public_key_sha256 = v_session.public_key_sha256
      )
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

create function cloud_private.resolve_initial_pairing_v1(
  p_request_id uuid, p_enrollment_id uuid, p_proposed_device_id uuid,
  p_key_version integer, p_public_key_sha256 text, p_cancel boolean
)
returns table (
  outcome text, request_id uuid, enrollment_id uuid, device_id uuid,
  key_version integer, public_key_sha256 text, paired_at timestamptz,
  cancelled_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_subject_sha256 text := cloud_private.current_pairing_subject_sha256();
  v_binding cloud_private.pairing_operator_bindings%rowtype;
  v_session cloud_private.pairing_sessions%rowtype;
  v_tombstone cloud_private.initial_pairing_cancellation_tombstones%rowtype;
  v_device cloud_private.bridge_devices%rowtype;
  v_cancelled_at timestamptz;
begin
  if p_request_id is null or p_request_id <> p_enrollment_id or p_key_version <> 1
    or p_public_key_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'initial pairing resolution identity invalid' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_enrollment_id::text, 0));
  select binding.* into v_binding
  from cloud_private.pairing_operator_bindings binding
  where binding.subject_sha256 = v_subject_sha256
    and binding.state in ('active', 'consumed')
  for update;
  if not found then
    raise exception 'initial pairing resolution authority denied' using errcode = '42501';
  end if;

  select tombstone.* into v_tombstone
  from cloud_private.initial_pairing_cancellation_tombstones tombstone
  where tombstone.enrollment_id = p_enrollment_id
  for update;
  if found then
    if v_tombstone.request_id <> p_request_id
      or v_tombstone.operator_binding_id <> v_binding.id
      or v_tombstone.proposed_device_id <> p_proposed_device_id
      or v_tombstone.key_version <> p_key_version
      or v_tombstone.public_key_sha256 <> p_public_key_sha256 then
      raise exception 'initial pairing resolution idempotency conflict' using errcode = '23505';
    end if;
    return query select 'terminal_unconsumed'::text, p_request_id, p_enrollment_id,
      p_proposed_device_id, p_key_version, p_public_key_sha256, null::timestamptz,
      v_tombstone.cancelled_at;
    return;
  end if;

  select session.* into v_session
  from cloud_private.pairing_sessions session
  where session.id = p_enrollment_id
  for update;
  if found and (
    v_session.operator_binding_id <> v_binding.id
    or v_session.proposed_device_id <> p_proposed_device_id
    or v_session.key_version <> p_key_version
    or v_session.public_key_sha256 <> p_public_key_sha256
  ) then
    raise exception 'initial pairing resolution binding conflict' using errcode = '23505';
  end if;

  if found and v_session.state = 'consumed' then
    select device.* into v_device from cloud_private.bridge_devices device
    where device.id = p_proposed_device_id for update;
    if not found or v_session.consumed_at is null or v_device.paired_at is null or not exists (
      select 1 from cloud_private.device_key_versions key
      where key.device_id = p_proposed_device_id and key.key_version = p_key_version
        and key.public_key_sha256 = p_public_key_sha256
    ) then
      raise exception 'consumed initial pairing evidence is incomplete' using errcode = '55000';
    end if;
    return query select 'consumed'::text, p_request_id, p_enrollment_id,
      p_proposed_device_id, p_key_version, p_public_key_sha256, v_session.consumed_at,
      null::timestamptz;
    return;
  end if;

  if v_binding.state <> 'active' then
    raise exception 'consumed pairing authority cannot cancel another enrollment'
      using errcode = '42501';
  end if;

  if not p_cancel then
    return query select 'pending'::text, p_request_id, p_enrollment_id,
      p_proposed_device_id, p_key_version, p_public_key_sha256, null::timestamptz,
      null::timestamptz;
    return;
  end if;

  v_cancelled_at := statement_timestamp();
  if v_session.id is not null then
    update cloud_private.pairing_challenges challenge
    set consumed_at = coalesce(challenge.consumed_at, v_cancelled_at)
    where challenge.pairing_session_id = p_enrollment_id;
    update cloud_private.pairing_sessions session
    set state = 'cancelled'
    where session.id = p_enrollment_id;
  end if;
  insert into cloud_private.initial_pairing_cancellation_tombstones (
    request_id, operator_binding_id, enrollment_id, proposed_device_id,
    key_version, public_key_sha256, reason, cancelled_at
  ) values (
    p_request_id, v_binding.id, p_enrollment_id, p_proposed_device_id,
    p_key_version, p_public_key_sha256, 'cancelled_before_consumption', v_cancelled_at
  );
  insert into cloud_private.audit_events (
    actor_kind, action, resource_kind, resource_id, request_sha256
  ) values (
    'identity_event', 'initial_pairing_cancelled', 'pairing_session', p_enrollment_id,
    encode(pg_catalog.sha256(pg_catalog.convert_to(
      p_request_id::text || '|' || p_enrollment_id::text || '|' ||
      p_proposed_device_id::text || '|' || p_key_version::text || '|' ||
      p_public_key_sha256, 'UTF8')), 'hex')
  );
  return query select 'terminal_unconsumed'::text, p_request_id, p_enrollment_id,
    p_proposed_device_id, p_key_version, p_public_key_sha256, null::timestamptz,
    v_cancelled_at;
end
$function$;

revoke all on table cloud_private.initial_pairing_cancellation_tombstones from public;
revoke all on function cloud_private.resolve_initial_pairing_v1(
  uuid, uuid, uuid, integer, text, boolean
) from public;
grant execute on function cloud_private.resolve_initial_pairing_v1(
  uuid, uuid, uuid, integer, text, boolean
) to cloud_portal_runtime;

reset role;
