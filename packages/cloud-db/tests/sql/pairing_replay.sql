\set ON_ERROR_STOP on

begin;
set local role cloud_schema_owner;
insert into cloud_private.pairing_operator_bindings (
  id, netlify_subject, subject_sha256
) values (
  '11000000-0000-4000-8000-000000000001'::uuid,
  'pairing-replay-subject', repeat('1', 64)
);

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_verified_pairing_context(repeat('1', 64));
do $test$
declare
  v_session uuid;
  v_retry uuid;
  v_challenge uuid;
  v_material record;
  v_first record;
  v_replay record;
  v_public_key bytea := decode(repeat('22', 32), 'hex');
  v_public_key_sha256 text := encode(
    pg_catalog.sha256(decode(repeat('22', 32), 'hex')), 'hex'
  );
  v_expires_at timestamptz := statement_timestamp() + interval '10 minutes';
begin
  v_session := cloud_private.create_pairing_session(
    '12000000-0000-4000-8000-000000000001'::uuid, repeat('2', 64),
    '13000000-0000-4000-8000-000000000001'::uuid, v_public_key,
    v_public_key_sha256, 1, 0, 'pairing-replay-build', v_expires_at
  );
  v_retry := cloud_private.create_pairing_session(
    '12000000-0000-4000-8000-000000000001'::uuid, repeat('2', 64),
    '13000000-0000-4000-8000-000000000001'::uuid, v_public_key,
    v_public_key_sha256, 1, 0, 'pairing-replay-build', v_expires_at
  );
  if v_retry <> v_session then
    raise exception 'pairing enrollment lost-response replay changed identity';
  end if;
  begin
    perform cloud_private.create_pairing_session(
      '12000000-0000-4000-8000-000000000001'::uuid, repeat('3', 64),
      '13000000-0000-4000-8000-000000000001'::uuid, v_public_key,
      v_public_key_sha256, 1, 0, 'pairing-replay-build', v_expires_at
    );
    raise exception 'pairing enrollment accepted mismatched replay content';
  exception when unique_violation then null; end;

  select challenge_id into strict v_challenge
  from cloud_private.issue_pairing_challenge_v2(
    v_session, repeat('2', 64), repeat('4', 64), repeat('5', 64),
    statement_timestamp() + interval '5 minutes'
  );
  select * into strict v_material from cloud_private.lock_pairing_proof_material(
    v_session, v_challenge, repeat('2', 64)
  );
  select * into strict v_first from cloud_private.consume_verified_pairing_proof(
    v_session, v_challenge, repeat('2', 64), repeat('4', 64),
    repeat('6', 64), repeat('7', 64)
  );
  select * into strict v_material from cloud_private.lock_pairing_proof_material(
    v_session, v_challenge, repeat('2', 64)
  );
  select * into strict v_replay from cloud_private.consume_verified_pairing_proof(
    v_session, v_challenge, repeat('2', 64), repeat('4', 64),
    repeat('6', 64), repeat('7', 64)
  );
  if v_replay.device_id <> v_first.device_id
    or v_replay.key_version <> v_first.key_version
    or v_replay.public_key_sha256 <> v_first.public_key_sha256
    or v_replay.paired_at <> v_first.paired_at then
    raise exception 'pairing proof lost-response replay was not exact';
  end if;
  begin
    perform * from cloud_private.consume_verified_pairing_proof(
      v_session, v_challenge, repeat('2', 64), repeat('4', 64),
      repeat('6', 64), repeat('8', 64)
    );
    raise exception 'pairing proof accepted a mismatched request digest';
  exception when unique_violation then null; end;
end
$test$;

rollback;
select 'cloud pairing replay passed' as result;
