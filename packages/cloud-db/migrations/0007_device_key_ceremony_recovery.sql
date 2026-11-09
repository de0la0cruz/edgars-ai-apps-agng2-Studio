-- Exact, server-authoritative recovery for a lost device-key activation response. A null lookup
-- or a caller's wall clock is never terminal evidence. Expiry is committed through the existing
-- rollback routine, while immutable tombstones preserve the selector after source-row retention.
set local role cloud_schema_owner;

create table cloud_private.device_key_ceremony_terminal_events (
  event_id uuid primary key default gen_random_uuid(),
  operator_binding_id uuid not null
    references cloud_private.pairing_operator_bindings(id) on delete restrict,
  operator_subject_sha256 text not null check (operator_subject_sha256 ~ '^[0-9a-f]{64}$'),
  protocol_version text not null check (
    protocol_version ~ '^(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)$'
  ),
  authorization_id uuid not null,
  authorization_receipt_sha256 text not null
    check (authorization_receipt_sha256 ~ '^[0-9a-f]{64}$'),
  ceremony_id uuid not null,
  operation_id uuid not null,
  command_id uuid not null,
  command_sha256 text not null check (command_sha256 ~ '^[0-9a-f]{64}$'),
  ceremony_kind text not null check (ceremony_kind in ('rotate', 're_pair')),
  device_id uuid not null,
  current_key_version integer not null check (current_key_version > 0),
  next_key_version integer not null check (next_key_version = current_key_version + 1),
  prior_public_key_sha256 text not null check (prior_public_key_sha256 ~ '^[0-9a-f]{64}$'),
  new_public_key_sha256 text not null check (new_public_key_sha256 ~ '^[0-9a-f]{64}$'),
  owner_confirmation_sha256 text not null
    check (owner_confirmation_sha256 ~ '^[0-9a-f]{64}$'),
  expected_device_row_version bigint not null check (expected_device_row_version > 0),
  challenge_id uuid not null,
  challenge_sha256 text not null check (challenge_sha256 ~ '^[0-9a-f]{64}$'),
  terminal_status text not null check (terminal_status in ('expired', 'cancelled', 'failed')),
  terminal_at timestamptz not null,
  recorded_at timestamptz not null default statement_timestamp(),
  unique (authorization_id, challenge_id),
  unique (ceremony_id, challenge_id)
);

-- Each returned terminal result gets its own durable query binding. The terminal event remains
-- proof-independent because an unconsumed proof hash was intentionally never accepted by cloud.
create table cloud_private.device_key_ceremony_terminal_recovery_receipts (
  query_sha256 text primary key check (query_sha256 ~ '^[0-9a-f]{64}$'),
  terminal_event_id uuid not null
    references cloud_private.device_key_ceremony_terminal_events(event_id) on delete restrict,
  proof_sha256 text not null check (proof_sha256 ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz not null default statement_timestamp()
);

-- A challenge response may be lost before the local bridge can construct a proof query. Preserve
-- a second, challenge-independent terminal identity bound to the enrollment-code digest only.
create table cloud_private.device_key_ceremony_pre_proof_terminal_events (
  event_id uuid primary key default gen_random_uuid(),
  operator_binding_id uuid not null
    references cloud_private.pairing_operator_bindings(id) on delete restrict,
  operator_subject_sha256 text not null check (operator_subject_sha256 ~ '^[0-9a-f]{64}$'),
  protocol_version text not null check (
    protocol_version ~ '^(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)$'
  ),
  authorization_id uuid not null unique,
  authorization_receipt_sha256 text not null
    check (authorization_receipt_sha256 ~ '^[0-9a-f]{64}$'),
  ceremony_id uuid not null unique,
  operation_id uuid not null,
  command_id uuid not null,
  command_sha256 text not null check (command_sha256 ~ '^[0-9a-f]{64}$'),
  ceremony_kind text not null check (ceremony_kind in ('rotate', 're_pair')),
  device_id uuid not null,
  current_key_version integer not null check (current_key_version > 0),
  next_key_version integer not null check (next_key_version = current_key_version + 1),
  prior_public_key_sha256 text not null check (prior_public_key_sha256 ~ '^[0-9a-f]{64}$'),
  new_public_key_sha256 text not null check (new_public_key_sha256 ~ '^[0-9a-f]{64}$'),
  owner_confirmation_sha256 text not null
    check (owner_confirmation_sha256 ~ '^[0-9a-f]{64}$'),
  expected_device_row_version bigint not null check (expected_device_row_version > 0),
  enrollment_code_sha256 text not null check (enrollment_code_sha256 ~ '^[0-9a-f]{64}$'),
  terminal_status text not null check (terminal_status in ('expired', 'cancelled', 'failed')),
  terminal_at timestamptz not null,
  recorded_at timestamptz not null default statement_timestamp()
);

create table cloud_private.device_key_ceremony_pre_proof_resolution_receipts (
  query_sha256 text primary key check (query_sha256 ~ '^[0-9a-f]{64}$'),
  terminal_event_id uuid not null
    references cloud_private.device_key_ceremony_pre_proof_terminal_events(event_id)
      on delete restrict,
  issued_at timestamptz not null default statement_timestamp()
);

alter table cloud_private.device_key_ceremony_terminal_events enable row level security;
alter table cloud_private.device_key_ceremony_terminal_events force row level security;
alter table cloud_private.device_key_ceremony_terminal_recovery_receipts enable row level security;
alter table cloud_private.device_key_ceremony_terminal_recovery_receipts force row level security;
alter table cloud_private.device_key_ceremony_pre_proof_terminal_events enable row level security;
alter table cloud_private.device_key_ceremony_pre_proof_terminal_events force row level security;
alter table cloud_private.device_key_ceremony_pre_proof_resolution_receipts enable row level security;
alter table cloud_private.device_key_ceremony_pre_proof_resolution_receipts force row level security;
create policy cloud_schema_owner_all
on cloud_private.device_key_ceremony_terminal_events for all to cloud_schema_owner
using (true) with check (true);
create policy cloud_schema_owner_all
on cloud_private.device_key_ceremony_terminal_recovery_receipts for all to cloud_schema_owner
using (true) with check (true);
create policy cloud_schema_owner_all
on cloud_private.device_key_ceremony_pre_proof_terminal_events for all to cloud_schema_owner
using (true) with check (true);
create policy cloud_schema_owner_all
on cloud_private.device_key_ceremony_pre_proof_resolution_receipts for all to cloud_schema_owner
using (true) with check (true);

-- Capture every issued challenge. An older, superseded challenge is still authoritative evidence
-- that its exact proof was never consumed once the enclosing authorization becomes terminal.
create function cloud_private.record_device_key_ceremony_terminal_event_v1(
  p_authorization_id uuid, p_terminal_status text, p_terminal_at timestamptz
)
returns integer
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_count integer;
begin
  if p_terminal_status not in ('expired', 'cancelled', 'failed')
    or p_terminal_at is null then
    raise exception 'invalid device-key ceremony terminal event' using errcode = '22023';
  end if;
  insert into cloud_private.device_key_ceremony_terminal_events (
    operator_binding_id, operator_subject_sha256, protocol_version,
    authorization_id, authorization_receipt_sha256,
    ceremony_id, operation_id, command_id, command_sha256, ceremony_kind, device_id,
    current_key_version, next_key_version, prior_public_key_sha256,
    new_public_key_sha256, owner_confirmation_sha256, expected_device_row_version,
    challenge_id, challenge_sha256, terminal_status, terminal_at
  )
  select
    authz.operator_binding_id, binding.subject_sha256,
    pg_catalog.format('%s.%s.0', device.protocol_major, device.protocol_minor),
    authz.authorization_id, authz.receipt_sha256,
    session.ceremony_id, session.operation_id, authz.command_id, authz.command_sha256,
    session.ceremony_kind, session.device_id, session.current_key_version,
    session.next_key_version, session.prior_public_key_sha256,
    session.new_public_key_sha256, authz.owner_confirmation_sha256,
    authz.expected_device_row_version, challenge.challenge_id,
    challenge.challenge_sha256, p_terminal_status, p_terminal_at
  from cloud_private.device_key_ceremony_authorizations authz
  join cloud_private.device_key_ceremony_sessions session
    on session.authorization_id = authz.authorization_id
  join cloud_private.pairing_operator_bindings binding
    on binding.id = authz.operator_binding_id
      and binding.id = session.operator_binding_id
  join cloud_private.bridge_devices device on device.id = session.device_id
  join cloud_private.device_key_ceremony_challenges challenge
    on challenge.ceremony_id = session.ceremony_id
  where authz.authorization_id = p_authorization_id
    and authz.consumed_at is null
    and session.consumed_at is null
    and challenge.proof_sha256 is null
    and challenge.proof_request_sha256 is null
  on conflict (authorization_id, challenge_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end
$function$;

create function cloud_private.record_device_key_ceremony_pre_proof_terminal_event_v1(
  p_authorization_id uuid, p_terminal_status text, p_terminal_at timestamptz
)
returns integer
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_count integer;
begin
  if p_terminal_status not in ('expired', 'cancelled', 'failed')
    or p_terminal_at is null then
    raise exception 'invalid device-key pre-proof terminal event' using errcode = '22023';
  end if;
  insert into cloud_private.device_key_ceremony_pre_proof_terminal_events (
    operator_binding_id, operator_subject_sha256, protocol_version,
    authorization_id, authorization_receipt_sha256,
    ceremony_id, operation_id, command_id, command_sha256, ceremony_kind, device_id,
    current_key_version, next_key_version, prior_public_key_sha256,
    new_public_key_sha256, owner_confirmation_sha256, expected_device_row_version,
    enrollment_code_sha256, terminal_status, terminal_at
  )
  select
    authz.operator_binding_id, binding.subject_sha256,
    pg_catalog.format('%s.%s.0', device.protocol_major, device.protocol_minor),
    authz.authorization_id, authz.receipt_sha256,
    session.ceremony_id, session.operation_id, authz.command_id, authz.command_sha256,
    session.ceremony_kind, session.device_id, session.current_key_version,
    session.next_key_version, session.prior_public_key_sha256,
    session.new_public_key_sha256, authz.owner_confirmation_sha256,
    authz.expected_device_row_version, session.code_sha256,
    p_terminal_status, p_terminal_at
  from cloud_private.device_key_ceremony_authorizations authz
  join cloud_private.device_key_ceremony_sessions session
    on session.authorization_id = authz.authorization_id
  join cloud_private.pairing_operator_bindings binding
    on binding.id = authz.operator_binding_id
      and binding.id = session.operator_binding_id
  join cloud_private.bridge_devices device on device.id = session.device_id
  where authz.authorization_id = p_authorization_id
    and authz.consumed_at is null
    and session.consumed_at is null
    and not exists (
      select 1 from cloud_private.device_key_ceremony_challenges challenge
      where challenge.ceremony_id = session.ceremony_id
        and (challenge.proof_sha256 is not null
          or challenge.proof_request_sha256 is not null)
    )
  on conflict (authorization_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end
$function$;

create function cloud_private.capture_device_key_ceremony_session_terminal_v1()
returns trigger
language plpgsql volatile security definer set search_path = ''
as $function$
begin
  if old.state in ('pending', 'challenged')
    and new.state in ('expired', 'cancelled', 'failed') then
    perform cloud_private.record_device_key_ceremony_terminal_event_v1(
      new.authorization_id, new.state, statement_timestamp()
    );
    perform cloud_private.record_device_key_ceremony_pre_proof_terminal_event_v1(
      new.authorization_id, new.state, statement_timestamp()
    );
  end if;
  return new;
end
$function$;

create function cloud_private.capture_device_key_ceremony_authorization_terminal_v1()
returns trigger
language plpgsql volatile security definer set search_path = ''
as $function$
declare v_authorization_id uuid; v_status text;
begin
  if tg_op = 'DELETE' then
    v_authorization_id := old.authorization_id;
    v_status := old.state;
  else
    v_authorization_id := new.authorization_id;
    v_status := new.state;
  end if;
  if v_status in ('expired', 'cancelled', 'failed') then
    perform cloud_private.record_device_key_ceremony_terminal_event_v1(
      v_authorization_id, v_status, statement_timestamp()
    );
    perform cloud_private.record_device_key_ceremony_pre_proof_terminal_event_v1(
      v_authorization_id, v_status, statement_timestamp()
    );
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$function$;

create trigger device_key_ceremony_session_terminal_event
after update of state on cloud_private.device_key_ceremony_sessions
for each row execute function cloud_private.capture_device_key_ceremony_session_terminal_v1();
create trigger device_key_ceremony_authorization_terminal_event
after update of state on cloud_private.device_key_ceremony_authorizations
for each row execute function cloud_private.capture_device_key_ceremony_authorization_terminal_v1();
create trigger device_key_ceremony_authorization_terminal_delete
before delete on cloud_private.device_key_ceremony_authorizations
for each row execute function cloud_private.capture_device_key_ceremony_authorization_terminal_v1();

-- Backfill still-retained expired ceremonies. Older rows already removed by the prior retention
-- contract cannot be reconstructed and therefore correctly remain non-terminal to recovery.
select cloud_private.record_device_key_ceremony_terminal_event_v1(
  authz.authorization_id, 'expired', statement_timestamp()
)
from cloud_private.device_key_ceremony_authorizations authz
where authz.state = 'expired' and authz.consumed_at is null;
select cloud_private.record_device_key_ceremony_pre_proof_terminal_event_v1(
  authz.authorization_id, 'expired', statement_timestamp()
)
from cloud_private.device_key_ceremony_authorizations authz
where authz.state = 'expired' and authz.consumed_at is null;

create function cloud_private.resolve_device_key_ceremony_recovery_v1(
  p_query_json text, p_query_sha256 text
)
returns table (
  status text, query_sha256 text, terminal_status text, terminal_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_subject_sha256 text := cloud_private.current_pairing_subject_sha256();
  v_query jsonb;
  v_session cloud_private.device_key_ceremony_sessions%rowtype;
  v_authorization cloud_private.device_key_ceremony_authorizations%rowtype;
  v_challenge cloud_private.device_key_ceremony_challenges%rowtype;
  v_event cloud_private.device_key_ceremony_terminal_events%rowtype;
  v_receipt cloud_private.device_key_ceremony_terminal_recovery_receipts%rowtype;
  v_cleanup_count integer;
begin
  if p_query_sha256 !~ '^[0-9a-f]{64}$'
    or encode(pg_catalog.sha256(pg_catalog.convert_to(p_query_json, 'UTF8')), 'hex')
      <> p_query_sha256 then
    raise exception 'device-key recovery query checksum mismatch' using errcode = '22023';
  end if;
  begin
    v_query := p_query_json::jsonb;
  exception when others then
    raise exception 'device-key recovery query is not canonical JSON' using errcode = '22023';
  end;
  if p_query_json <> cloud_private.canonical_json_text_v2(v_query)
    or pg_catalog.jsonb_typeof(v_query) <> 'object'
    or (select count(*) from pg_catalog.jsonb_object_keys(v_query)) <> 19
    or not v_query ?& array[
      'queryVersion', 'protocolVersion', 'ceremonyId', 'operationId', 'authorizationId',
      'authorizationReceiptSha256', 'commandId', 'commandSha256', 'ceremonyKind',
      'deviceId', 'currentKeyVersion', 'nextKeyVersion', 'priorPublicKeySha256',
      'newPublicKeySha256', 'ownerConfirmationSha256', 'expectedDeviceRowVersion',
      'challengeId', 'challengeSha256', 'proofSha256'
    ]
    or v_query->>'queryVersion' <> 'agng-device-key-ceremony-confirmation-query-v1'
    or v_query->>'protocolVersion'
      !~ '^(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)$'
    or pg_catalog.split_part(v_query->>'protocolVersion', '.', 1) <> '1'
    or v_query->>'ceremonyKind' not in ('rotate', 're_pair')
    or v_query->>'authorizationReceiptSha256' !~ '^[0-9a-f]{64}$'
    or v_query->>'commandSha256' !~ '^[0-9a-f]{64}$'
    or v_query->>'priorPublicKeySha256' !~ '^[0-9a-f]{64}$'
    or v_query->>'newPublicKeySha256' !~ '^[0-9a-f]{64}$'
    or v_query->>'ownerConfirmationSha256' !~ '^[0-9a-f]{64}$'
    or v_query->>'challengeSha256' !~ '^[0-9a-f]{64}$'
    or v_query->>'proofSha256' !~ '^[0-9a-f]{64}$' then
    raise exception 'device-key recovery query contract mismatch' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_query->>'ceremonyId', 0)
  );

  -- A retained terminal event wins over absence, but only after every exact selector matches.
  select event.* into v_event
  from cloud_private.device_key_ceremony_terminal_events event
  where event.ceremony_id = (v_query->>'ceremonyId')::uuid
    and event.challenge_id = (v_query->>'challengeId')::uuid
    and event.operator_subject_sha256 = v_subject_sha256
  for update;
  if found then
    if v_event.protocol_version <> v_query->>'protocolVersion'
      or v_event.authorization_id <> (v_query->>'authorizationId')::uuid
      or v_event.authorization_receipt_sha256 <> v_query->>'authorizationReceiptSha256'
      or v_event.operation_id <> (v_query->>'operationId')::uuid
      or v_event.command_id <> (v_query->>'commandId')::uuid
      or v_event.command_sha256 <> v_query->>'commandSha256'
      or v_event.ceremony_kind <> v_query->>'ceremonyKind'
      or v_event.device_id <> (v_query->>'deviceId')::uuid
      or v_event.current_key_version <> (v_query->>'currentKeyVersion')::integer
      or v_event.next_key_version <> (v_query->>'nextKeyVersion')::integer
      or v_event.prior_public_key_sha256 <> v_query->>'priorPublicKeySha256'
      or v_event.new_public_key_sha256 <> v_query->>'newPublicKeySha256'
      or v_event.owner_confirmation_sha256 <> v_query->>'ownerConfirmationSha256'
      or v_event.expected_device_row_version <>
        (v_query->>'expectedDeviceRowVersion')::bigint
      or v_event.challenge_sha256 <> v_query->>'challengeSha256' then
      raise exception 'device-key recovery terminal receipt binding conflict'
        using errcode = '23505';
    end if;
    insert into cloud_private.device_key_ceremony_terminal_recovery_receipts (
      query_sha256, terminal_event_id, proof_sha256
    ) values (
      p_query_sha256, v_event.event_id, v_query->>'proofSha256'
    ) on conflict on constraint device_key_ceremony_terminal_recovery_receipts_pkey
      do nothing;
    select receipt.* into strict v_receipt
    from cloud_private.device_key_ceremony_terminal_recovery_receipts receipt
    where receipt.query_sha256 = p_query_sha256;
    if v_receipt.terminal_event_id <> v_event.event_id
      or v_receipt.proof_sha256 <> v_query->>'proofSha256' then
      raise exception 'device-key recovery terminal replay conflict' using errcode = '23505';
    end if;
    return query select 'terminal_unconsumed'::text, p_query_sha256,
      v_event.terminal_status, v_event.terminal_at;
    return;
  end if;

  select session.* into v_session
  from cloud_private.device_key_ceremony_sessions session
  join cloud_private.pairing_operator_bindings binding
    on binding.id = session.operator_binding_id
      and binding.subject_sha256 = v_subject_sha256
      and binding.state = 'consumed'
  where session.ceremony_id = (v_query->>'ceremonyId')::uuid
  for update of session, binding;
  if not found then
    return query select 'pending'::text, p_query_sha256, null::text, null::timestamptz;
    return;
  end if;
  select authz.* into strict v_authorization
  from cloud_private.device_key_ceremony_authorizations authz
  where authz.authorization_id = v_session.authorization_id for update;
  select challenge.* into strict v_challenge
  from cloud_private.device_key_ceremony_challenges challenge
  where challenge.ceremony_id = v_session.ceremony_id
    and challenge.challenge_id = (v_query->>'challengeId')::uuid
  for update;

  if v_query->>'protocolVersion' <> (
      select pg_catalog.format('%s.%s.0', device.protocol_major, device.protocol_minor)
      from cloud_private.bridge_devices device where device.id = v_session.device_id
    )
    or v_authorization.authorization_id <> (v_query->>'authorizationId')::uuid
    or v_authorization.receipt_sha256 <> v_query->>'authorizationReceiptSha256'
    or v_session.operation_id <> (v_query->>'operationId')::uuid
    or v_authorization.command_id <> (v_query->>'commandId')::uuid
    or v_authorization.command_sha256 <> v_query->>'commandSha256'
    or v_session.ceremony_kind <> v_query->>'ceremonyKind'
    or v_session.device_id <> (v_query->>'deviceId')::uuid
    or v_session.current_key_version <> (v_query->>'currentKeyVersion')::integer
    or v_session.next_key_version <> (v_query->>'nextKeyVersion')::integer
    or v_session.prior_public_key_sha256 <> v_query->>'priorPublicKeySha256'
    or v_session.new_public_key_sha256 <> v_query->>'newPublicKeySha256'
    or v_authorization.owner_confirmation_sha256 <> v_query->>'ownerConfirmationSha256'
    or v_authorization.expected_device_row_version <>
      (v_query->>'expectedDeviceRowVersion')::bigint
    or v_challenge.challenge_sha256 <> v_query->>'challengeSha256'
    or encode(pg_catalog.sha256(pg_catalog.convert_to(
      cloud_private.canonical_json_text_v2(
        v_authorization.receipt_json - 'receiptSha256'
      ), 'UTF8'
    )), 'hex') <> v_authorization.receipt_sha256 then
    raise exception 'device-key recovery source binding conflict' using errcode = '23505';
  end if;

  if v_session.state = 'consumed' or v_authorization.state = 'consumed' then
    if v_session.state <> 'consumed' or v_authorization.state <> 'consumed'
      or v_challenge.consumed_at is null
      or v_challenge.proof_sha256 <> v_query->>'proofSha256'
      or v_challenge.proof_request_sha256 is null
      or not exists (
        select 1 from cloud_private.lookup_device_key_ceremony_confirmation_v2(
          v_authorization.authorization_id, v_authorization.receipt_sha256,
          v_session.ceremony_id, v_session.operation_id, v_authorization.command_id,
          v_authorization.command_sha256, v_session.ceremony_kind, v_session.device_id,
          v_session.current_key_version, v_session.next_key_version,
          v_session.prior_public_key_sha256, v_session.new_public_key_sha256,
          v_authorization.owner_confirmation_sha256,
          v_authorization.expected_device_row_version, v_challenge.challenge_id,
          v_challenge.challenge_sha256, v_query->>'proofSha256'
        )
      ) then
      raise exception 'device-key recovery confirmation evidence is incomplete'
        using errcode = '55000';
    end if;
    return query select 'confirmed'::text, p_query_sha256, null::text, null::timestamptz;
    return;
  end if;

  if v_session.state not in ('pending', 'challenged')
    or v_authorization.state <> 'authorized'
    or v_session.consumed_at is not null
    or v_authorization.consumed_at is not null
    or v_challenge.proof_sha256 is not null
    or v_challenge.proof_request_sha256 is not null then
    raise exception 'device-key recovery source state is inconsistent' using errcode = '55000';
  end if;

  -- Challenge expiry alone is non-terminal: the same authorization may issue another challenge.
  if v_authorization.expires_at > statement_timestamp() then
    return query select 'pending'::text, p_query_sha256, null::text, null::timestamptz;
    return;
  end if;

  -- Record first, then invoke the pre-existing exact rollback/expiry routine. Both operations are
  -- in this transaction, so a rollback conflict cannot leave a false terminal receipt.
  perform cloud_private.record_device_key_ceremony_terminal_event_v1(
    v_authorization.authorization_id, 'expired', statement_timestamp()
  );
  loop
    perform 1 from cloud_private.device_key_ceremony_authorizations authz
    where authz.authorization_id = v_authorization.authorization_id
      and authz.state = 'authorized';
    exit when not found;
    v_cleanup_count := cloud_private.cleanup_expired_pairing_material_v2(500);
    if v_cleanup_count = 0 then
      raise exception 'device-key recovery expiry made no progress' using errcode = '40001';
    end if;
  end loop;

  select event.* into strict v_event
  from cloud_private.device_key_ceremony_terminal_events event
  where event.authorization_id = v_authorization.authorization_id
    and event.challenge_id = v_challenge.challenge_id
    and event.operator_subject_sha256 = v_subject_sha256
  for update;
  insert into cloud_private.device_key_ceremony_terminal_recovery_receipts (
    query_sha256, terminal_event_id, proof_sha256
  ) values (
    p_query_sha256, v_event.event_id, v_query->>'proofSha256'
  ) on conflict on constraint device_key_ceremony_terminal_recovery_receipts_pkey
    do nothing;
  select receipt.* into strict v_receipt
  from cloud_private.device_key_ceremony_terminal_recovery_receipts receipt
  where receipt.query_sha256 = p_query_sha256;
  if v_receipt.terminal_event_id <> v_event.event_id
    or v_receipt.proof_sha256 <> v_query->>'proofSha256' then
    raise exception 'device-key recovery terminal replay conflict' using errcode = '23505';
  end if;
  return query select 'terminal_unconsumed'::text, p_query_sha256,
    v_event.terminal_status, v_event.terminal_at;
end
$function$;

create function cloud_private.resolve_device_key_ceremony_pre_proof_v1(
  p_query_json text, p_query_sha256 text
)
returns table (
  status text, query_sha256 text, terminal_status text, terminal_at timestamptz
)
language plpgsql volatile security definer set search_path = ''
as $function$
declare
  v_subject_sha256 text := cloud_private.current_pairing_subject_sha256();
  v_query jsonb;
  v_session cloud_private.device_key_ceremony_sessions%rowtype;
  v_authorization cloud_private.device_key_ceremony_authorizations%rowtype;
  v_event cloud_private.device_key_ceremony_pre_proof_terminal_events%rowtype;
  v_receipt cloud_private.device_key_ceremony_pre_proof_resolution_receipts%rowtype;
  v_cleanup_count integer;
  v_terminal_status text;
  v_terminal_at timestamptz := statement_timestamp();
begin
  if p_query_sha256 !~ '^[0-9a-f]{64}$'
    or encode(pg_catalog.sha256(pg_catalog.convert_to(p_query_json, 'UTF8')), 'hex')
      <> p_query_sha256 then
    raise exception 'device-key pre-proof query checksum mismatch' using errcode = '22023';
  end if;
  begin
    v_query := p_query_json::jsonb;
  exception when others then
    raise exception 'device-key pre-proof query is not canonical JSON' using errcode = '22023';
  end;
  if p_query_json <> cloud_private.canonical_json_text_v2(v_query)
    or pg_catalog.jsonb_typeof(v_query) <> 'object'
    or (select count(*) from pg_catalog.jsonb_object_keys(v_query)) <> 17
    or not v_query ?& array[
      'queryVersion', 'protocolVersion', 'ceremonyId', 'operationId', 'authorizationId',
      'authorizationReceiptSha256', 'commandId', 'commandSha256', 'ceremonyKind',
      'deviceId', 'currentKeyVersion', 'nextKeyVersion', 'priorPublicKeySha256',
      'newPublicKeySha256', 'ownerConfirmationSha256', 'expectedDeviceRowVersion',
      'enrollmentCodeSha256'
    ]
    or v_query->>'queryVersion' <> 'agng-device-key-pre-proof-resolution-query-v1'
    or v_query->>'protocolVersion'
      !~ '^(0|[1-9][0-9]*)[.](0|[1-9][0-9]*)[.](0|[1-9][0-9]*)$'
    or pg_catalog.split_part(v_query->>'protocolVersion', '.', 1) <> '1'
    or v_query->>'ceremonyKind' not in ('rotate', 're_pair')
    or v_query->>'authorizationReceiptSha256' !~ '^[0-9a-f]{64}$'
    or v_query->>'commandSha256' !~ '^[0-9a-f]{64}$'
    or v_query->>'priorPublicKeySha256' !~ '^[0-9a-f]{64}$'
    or v_query->>'newPublicKeySha256' !~ '^[0-9a-f]{64}$'
    or v_query->>'ownerConfirmationSha256' !~ '^[0-9a-f]{64}$'
    or v_query->>'enrollmentCodeSha256' !~ '^[0-9a-f]{64}$' then
    raise exception 'device-key pre-proof query contract mismatch' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_query->>'ceremonyId', 0)
  );

  select event.* into v_event
  from cloud_private.device_key_ceremony_pre_proof_terminal_events event
  where event.ceremony_id = (v_query->>'ceremonyId')::uuid
    and event.operator_subject_sha256 = v_subject_sha256
  for update;
  if found then
    if v_event.protocol_version <> v_query->>'protocolVersion'
      or v_event.authorization_id <> (v_query->>'authorizationId')::uuid
      or v_event.authorization_receipt_sha256 <> v_query->>'authorizationReceiptSha256'
      or v_event.operation_id <> (v_query->>'operationId')::uuid
      or v_event.command_id <> (v_query->>'commandId')::uuid
      or v_event.command_sha256 <> v_query->>'commandSha256'
      or v_event.ceremony_kind <> v_query->>'ceremonyKind'
      or v_event.device_id <> (v_query->>'deviceId')::uuid
      or v_event.current_key_version <> (v_query->>'currentKeyVersion')::integer
      or v_event.next_key_version <> (v_query->>'nextKeyVersion')::integer
      or v_event.prior_public_key_sha256 <> v_query->>'priorPublicKeySha256'
      or v_event.new_public_key_sha256 <> v_query->>'newPublicKeySha256'
      or v_event.owner_confirmation_sha256 <> v_query->>'ownerConfirmationSha256'
      or v_event.expected_device_row_version <>
        (v_query->>'expectedDeviceRowVersion')::bigint
      or v_event.enrollment_code_sha256 <> v_query->>'enrollmentCodeSha256' then
      raise exception 'device-key pre-proof terminal receipt binding conflict'
        using errcode = '23505';
    end if;
    insert into cloud_private.device_key_ceremony_pre_proof_resolution_receipts (
      query_sha256, terminal_event_id
    ) values (
      p_query_sha256, v_event.event_id
    ) on conflict on constraint device_key_ceremony_pre_proof_resolution_receipts_pkey
      do nothing;
    select receipt.* into strict v_receipt
    from cloud_private.device_key_ceremony_pre_proof_resolution_receipts receipt
    where receipt.query_sha256 = p_query_sha256;
    if v_receipt.terminal_event_id <> v_event.event_id then
      raise exception 'device-key pre-proof terminal replay conflict' using errcode = '23505';
    end if;
    return query select 'terminal_unconsumed'::text, p_query_sha256,
      v_event.terminal_status, v_event.terminal_at;
    return;
  end if;

  -- Session-first locking serializes this cancellation against challenge issuance and proof
  -- consumption, both of which lock the same ceremony session before committing cloud state.
  select session.* into v_session
  from cloud_private.device_key_ceremony_sessions session
  join cloud_private.pairing_operator_bindings binding
    on binding.id = session.operator_binding_id
      and binding.subject_sha256 = v_subject_sha256
      and binding.state = 'consumed'
  where session.ceremony_id = (v_query->>'ceremonyId')::uuid
  for update of session, binding;
  if not found then
    raise exception 'device-key pre-proof resolution authority denied' using errcode = '42501';
  end if;
  select authz.* into strict v_authorization
  from cloud_private.device_key_ceremony_authorizations authz
  where authz.authorization_id = v_session.authorization_id for update;

  if v_query->>'protocolVersion' <> (
      select pg_catalog.format('%s.%s.0', device.protocol_major, device.protocol_minor)
      from cloud_private.bridge_devices device where device.id = v_session.device_id
    )
    or v_authorization.authorization_id <> (v_query->>'authorizationId')::uuid
    or v_authorization.receipt_sha256 <> v_query->>'authorizationReceiptSha256'
    or v_session.operation_id <> (v_query->>'operationId')::uuid
    or v_authorization.command_id <> (v_query->>'commandId')::uuid
    or v_authorization.command_sha256 <> v_query->>'commandSha256'
    or v_session.ceremony_kind <> v_query->>'ceremonyKind'
    or v_session.device_id <> (v_query->>'deviceId')::uuid
    or v_session.current_key_version <> (v_query->>'currentKeyVersion')::integer
    or v_session.next_key_version <> (v_query->>'nextKeyVersion')::integer
    or v_session.prior_public_key_sha256 <> v_query->>'priorPublicKeySha256'
    or v_session.new_public_key_sha256 <> v_query->>'newPublicKeySha256'
    or v_authorization.owner_confirmation_sha256 <> v_query->>'ownerConfirmationSha256'
    or v_authorization.expected_device_row_version <>
      (v_query->>'expectedDeviceRowVersion')::bigint
    or v_session.code_sha256 <> v_query->>'enrollmentCodeSha256'
    or encode(pg_catalog.sha256(pg_catalog.convert_to(
      cloud_private.canonical_json_text_v2(
        v_authorization.receipt_json - 'receiptSha256'
      ), 'UTF8'
    )), 'hex') <> v_authorization.receipt_sha256 then
    raise exception 'device-key pre-proof source binding conflict' using errcode = '23505';
  end if;

  perform challenge.challenge_id
  from cloud_private.device_key_ceremony_challenges challenge
  where challenge.ceremony_id = v_session.ceremony_id
  for update;
  if v_session.state = 'consumed' or v_authorization.state = 'consumed'
    or v_session.consumed_at is not null or v_authorization.consumed_at is not null
    or exists (
      select 1 from cloud_private.device_key_ceremony_challenges challenge
      where challenge.ceremony_id = v_session.ceremony_id
        and (challenge.proof_sha256 is not null
          or challenge.proof_request_sha256 is not null)
    ) then
    raise exception 'device-key pre-proof cancellation denied after consumption'
      using errcode = '55000';
  end if;
  if v_session.state not in ('pending', 'challenged')
    or v_authorization.state <> 'authorized' then
    raise exception 'device-key pre-proof source state is inconsistent' using errcode = '55000';
  end if;

  v_terminal_status := case when v_authorization.expires_at <= v_terminal_at
    then 'expired' else 'cancelled' end;
  perform cloud_private.record_device_key_ceremony_pre_proof_terminal_event_v1(
    v_authorization.authorization_id, v_terminal_status, v_terminal_at
  );
  perform cloud_private.record_device_key_ceremony_terminal_event_v1(
    v_authorization.authorization_id, v_terminal_status, v_terminal_at
  );

  if v_authorization.expires_at > v_terminal_at then
    if v_authorization.issued_at >= v_terminal_at then
      raise exception 'device-key pre-proof cancellation clock is not yet serializable'
        using errcode = '40001';
    end if;
    update cloud_private.device_key_ceremony_authorizations authz set
      expires_at = v_terminal_at
    where authz.authorization_id = v_authorization.authorization_id
      and authz.state = 'authorized';
    if not found then
      raise exception 'device-key pre-proof cancellation lost authorization lock'
        using errcode = '40001';
    end if;
  end if;

  loop
    perform 1 from cloud_private.device_key_ceremony_authorizations authz
    where authz.authorization_id = v_authorization.authorization_id
      and authz.state = 'authorized';
    exit when not found;
    v_cleanup_count := cloud_private.cleanup_expired_pairing_material_v2(500);
    if v_cleanup_count = 0 then
      raise exception 'device-key pre-proof cancellation made no rollback progress'
        using errcode = '40001';
    end if;
  end loop;

  select event.* into strict v_event
  from cloud_private.device_key_ceremony_pre_proof_terminal_events event
  where event.authorization_id = v_authorization.authorization_id
    and event.operator_subject_sha256 = v_subject_sha256
  for update;
  insert into cloud_private.device_key_ceremony_pre_proof_resolution_receipts (
    query_sha256, terminal_event_id
  ) values (
    p_query_sha256, v_event.event_id
  ) on conflict on constraint device_key_ceremony_pre_proof_resolution_receipts_pkey
    do nothing;
  select receipt.* into strict v_receipt
  from cloud_private.device_key_ceremony_pre_proof_resolution_receipts receipt
  where receipt.query_sha256 = p_query_sha256;
  if v_receipt.terminal_event_id <> v_event.event_id then
    raise exception 'device-key pre-proof terminal replay conflict' using errcode = '23505';
  end if;
  return query select 'terminal_unconsumed'::text, p_query_sha256,
    v_event.terminal_status, v_event.terminal_at;
end
$function$;

revoke all on table cloud_private.device_key_ceremony_terminal_events from public;
revoke all on table cloud_private.device_key_ceremony_terminal_recovery_receipts from public;
revoke all on table cloud_private.device_key_ceremony_pre_proof_terminal_events from public;
revoke all on table cloud_private.device_key_ceremony_pre_proof_resolution_receipts from public;
revoke execute on function cloud_private.record_device_key_ceremony_terminal_event_v1(
  uuid, text, timestamptz
) from public;
revoke execute on function cloud_private.record_device_key_ceremony_pre_proof_terminal_event_v1(
  uuid, text, timestamptz
) from public;
revoke execute on function cloud_private.capture_device_key_ceremony_session_terminal_v1()
  from public;
revoke execute on function cloud_private.capture_device_key_ceremony_authorization_terminal_v1()
  from public;
revoke execute on function cloud_private.resolve_device_key_ceremony_recovery_v1(text, text)
  from public;
grant execute on function cloud_private.resolve_device_key_ceremony_recovery_v1(text, text)
  to cloud_portal_runtime;
revoke execute on function cloud_private.resolve_device_key_ceremony_pre_proof_v1(text, text)
  from public;
grant execute on function cloud_private.resolve_device_key_ceremony_pre_proof_v1(text, text)
  to cloud_portal_runtime;

reset role;
