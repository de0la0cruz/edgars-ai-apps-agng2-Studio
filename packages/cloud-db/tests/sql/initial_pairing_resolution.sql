begin;
set local role cloud_schema_owner;
insert into cloud_private.pairing_operator_bindings (
  id, netlify_subject, subject_sha256
) values (
  '21000000-0000-4000-8000-000000000001'::uuid,
  'initial-pairing-resolution-subject', repeat('a', 64)
);

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_verified_pairing_context(repeat('a', 64));
do $pre_consumption$
declare
  v_result record;
  v_replay record;
  v_challenge uuid;
  v_public_key_a bytea := decode(repeat('31', 32), 'hex');
  v_public_key_a_sha text := encode(pg_catalog.sha256(v_public_key_a), 'hex');
  v_public_key_b bytea := decode(repeat('32', 32), 'hex');
  v_public_key_b_sha text := encode(pg_catalog.sha256(v_public_key_b), 'hex');
  v_public_key_d bytea := decode(repeat('34', 32), 'hex');
  v_public_key_d_sha text := encode(pg_catalog.sha256(v_public_key_d), 'hex');
begin
  -- Unknown/pre-session cancellation creates a durable exact tombstone. Replay is byte-identical,
  -- and a later session with the cancelled identity cannot be created.
  select * into strict v_result from cloud_private.resolve_initial_pairing_v1(
    '22000000-0000-4000-8000-000000000001'::uuid,
    '22000000-0000-4000-8000-000000000001'::uuid,
    '23000000-0000-4000-8000-000000000001'::uuid,
    1, v_public_key_a_sha, true
  );
  select * into strict v_replay from cloud_private.resolve_initial_pairing_v1(
    '22000000-0000-4000-8000-000000000001'::uuid,
    '22000000-0000-4000-8000-000000000001'::uuid,
    '23000000-0000-4000-8000-000000000001'::uuid,
    1, v_public_key_a_sha, true
  );
  if v_result.outcome <> 'terminal_unconsumed'
    or v_replay.cancelled_at <> v_result.cancelled_at then
    raise exception 'pre-session cancellation replay was not exact';
  end if;
  begin
    perform cloud_private.create_pairing_session(
      '22000000-0000-4000-8000-000000000001'::uuid, repeat('1', 64),
      '23000000-0000-4000-8000-000000000001'::uuid,
      v_public_key_a, v_public_key_a_sha,
      1, 0, 'cancelled-pre-session-build', statement_timestamp() + interval '10 minutes'
    );
    raise exception 'tombstoned pre-session identity was recreated';
  exception when insufficient_privilege then null; end;

  -- Cancellation after challenge issuance serializes before proof consumption. The exact replay
  -- stays terminal and proof material is unavailable after cancellation wins.
  perform cloud_private.create_pairing_session(
    '24000000-0000-4000-8000-000000000001'::uuid, repeat('2', 64),
    '25000000-0000-4000-8000-000000000001'::uuid,
    v_public_key_b, v_public_key_b_sha,
    1, 0, 'challenged-cancel-build', statement_timestamp() + interval '10 minutes'
  );
  select challenge_id into strict v_challenge
  from cloud_private.issue_pairing_challenge_v2(
    '24000000-0000-4000-8000-000000000001'::uuid, repeat('2', 64),
    repeat('3', 64), repeat('4', 64), statement_timestamp() + interval '5 minutes'
  );
  select * into strict v_result from cloud_private.resolve_initial_pairing_v1(
    '24000000-0000-4000-8000-000000000001'::uuid,
    '24000000-0000-4000-8000-000000000001'::uuid,
    '25000000-0000-4000-8000-000000000001'::uuid,
    1, v_public_key_b_sha, false
  );
  if v_result.outcome <> 'pending' then
    raise exception 'unconsumed challenge was not reported pending';
  end if;
  select * into strict v_result from cloud_private.resolve_initial_pairing_v1(
    '24000000-0000-4000-8000-000000000001'::uuid,
    '24000000-0000-4000-8000-000000000001'::uuid,
    '25000000-0000-4000-8000-000000000001'::uuid,
    1, v_public_key_b_sha, true
  );
  select * into strict v_replay from cloud_private.resolve_initial_pairing_v1(
    '24000000-0000-4000-8000-000000000001'::uuid,
    '24000000-0000-4000-8000-000000000001'::uuid,
    '25000000-0000-4000-8000-000000000001'::uuid,
    1, v_public_key_b_sha, true
  );
  if v_result.outcome <> 'terminal_unconsumed'
    or v_replay.cancelled_at <> v_result.cancelled_at then
    raise exception 'challenged cancellation replay was not exact';
  end if;
  begin
    perform * from cloud_private.lock_pairing_proof_material(
      '24000000-0000-4000-8000-000000000001'::uuid, v_challenge, repeat('2', 64)
    );
    raise exception 'cancelled challenge exposed proof material';
  exception when insufficient_privilege then null; end;

  -- Prepare an explicit expired-state case. Expiry itself is never local deletion authority;
  -- authoritative cancellation still has to tombstone it.
  perform cloud_private.create_pairing_session(
    '26000000-0000-4000-8000-000000000001'::uuid, repeat('5', 64),
    '27000000-0000-4000-8000-000000000001'::uuid,
    v_public_key_d, v_public_key_d_sha,
    1, 0, 'expired-cancel-build', statement_timestamp() + interval '10 minutes'
  );
end
$pre_consumption$;

reset role;
set local role cloud_schema_owner;
update cloud_private.pairing_sessions set state = 'expired'
where id = '26000000-0000-4000-8000-000000000001'::uuid;
reset role;
set local role cloud_portal_runtime;
select cloud_private.set_verified_pairing_context(repeat('a', 64));

do $expiry_and_consumption$
declare
  v_result record;
  v_replay record;
  v_challenge uuid;
  v_material record;
  v_consumed record;
  v_public_key_c bytea := decode(repeat('36', 32), 'hex');
  v_public_key_c_sha text := encode(pg_catalog.sha256(v_public_key_c), 'hex');
  v_public_key_d_sha text := encode(
    pg_catalog.sha256(decode(repeat('34', 32), 'hex')), 'hex'
  );
begin
  select * into strict v_result from cloud_private.resolve_initial_pairing_v1(
    '26000000-0000-4000-8000-000000000001'::uuid,
    '26000000-0000-4000-8000-000000000001'::uuid,
    '27000000-0000-4000-8000-000000000001'::uuid,
    1, v_public_key_d_sha, false
  );
  if v_result.outcome <> 'pending' then
    raise exception 'expiry was incorrectly treated as local deletion authority';
  end if;
  select * into strict v_result from cloud_private.resolve_initial_pairing_v1(
    '26000000-0000-4000-8000-000000000001'::uuid,
    '26000000-0000-4000-8000-000000000001'::uuid,
    '27000000-0000-4000-8000-000000000001'::uuid,
    1, v_public_key_d_sha, true
  );
  if v_result.outcome <> 'terminal_unconsumed' then
    raise exception 'expired enrollment did not require authoritative cancellation';
  end if;

  -- If proof consumption wins the shared enrollment lock, a cancellation request returns the
  -- exact historical redacted confirmation and can never create a tombstone.
  perform cloud_private.create_pairing_session(
    '28000000-0000-4000-8000-000000000001'::uuid, repeat('6', 64),
    '29000000-0000-4000-8000-000000000001'::uuid,
    v_public_key_c, v_public_key_c_sha,
    1, 0, 'consumed-resolution-build', statement_timestamp() + interval '10 minutes'
  );
  select challenge_id into strict v_challenge
  from cloud_private.issue_pairing_challenge_v2(
    '28000000-0000-4000-8000-000000000001'::uuid, repeat('6', 64),
    repeat('7', 64), repeat('8', 64), statement_timestamp() + interval '5 minutes'
  );
  select * into strict v_material from cloud_private.lock_pairing_proof_material(
    '28000000-0000-4000-8000-000000000001'::uuid, v_challenge, repeat('6', 64)
  );
  select * into strict v_consumed from cloud_private.consume_verified_pairing_proof(
    '28000000-0000-4000-8000-000000000001'::uuid, v_challenge, repeat('6', 64),
    repeat('7', 64), repeat('9', 64), repeat('c', 64)
  );
  select * into strict v_result from cloud_private.resolve_initial_pairing_v1(
    '28000000-0000-4000-8000-000000000001'::uuid,
    '28000000-0000-4000-8000-000000000001'::uuid,
    '29000000-0000-4000-8000-000000000001'::uuid,
    1, v_public_key_c_sha, true
  );
  select * into strict v_replay from cloud_private.resolve_initial_pairing_v1(
    '28000000-0000-4000-8000-000000000001'::uuid,
    '28000000-0000-4000-8000-000000000001'::uuid,
    '29000000-0000-4000-8000-000000000001'::uuid,
    1, v_public_key_c_sha, false
  );
  if v_result.outcome <> 'consumed'
    or v_result.paired_at <> v_consumed.paired_at
    or v_replay.paired_at <> v_result.paired_at then
    raise exception 'consumption-winning resolution did not return exact confirmation';
  end if;
  begin
    perform 1 from cloud_private.initial_pairing_cancellation_tombstones tombstone
    where tombstone.enrollment_id = '28000000-0000-4000-8000-000000000001'::uuid;
    raise exception 'portal runtime read cancellation tombstones directly';
  exception when insufficient_privilege then null; end;
end
$expiry_and_consumption$;

reset role;
set local role cloud_schema_owner;
do $consumed_pairing_was_not_tombstoned$
begin
  if exists (
    select 1 from cloud_private.initial_pairing_cancellation_tombstones tombstone
    where tombstone.enrollment_id = '28000000-0000-4000-8000-000000000001'::uuid
  ) then
    raise exception 'consumed pairing was tombstoned';
  end if;
end
$consumed_pairing_was_not_tombstoned$;
reset role;

rollback;
select 'initial pairing resolution passed' as result;
