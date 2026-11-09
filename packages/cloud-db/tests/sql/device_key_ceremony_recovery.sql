\set ON_ERROR_STOP on

begin;
set local role cloud_schema_owner;

insert into cloud_private.pairing_operator_bindings (
  id, netlify_subject, subject_sha256, state, consumed_at
) values (
  '91000000-0000-4000-8000-000000000001'::uuid,
  'device-key-recovery-subject', repeat('1', 64), 'consumed', statement_timestamp()
);
insert into cloud_private.bridge_devices (
  id, public_key, public_key_sha256, protocol_major, protocol_minor,
  build_identity, status, paired_at
) values (
  '92000000-0000-4000-8000-000000000001'::uuid,
  decode(repeat('22', 32), 'hex'),
  encode(pg_catalog.sha256(decode(repeat('22', 32), 'hex')), 'hex'),
  1, 0, 'device-key-recovery-build', 'active', statement_timestamp()
);
insert into cloud_private.device_key_versions (
  device_id, key_version, public_key, public_key_sha256, state
) values (
  '92000000-0000-4000-8000-000000000001'::uuid, 1,
  decode(repeat('22', 32), 'hex'),
  encode(pg_catalog.sha256(decode(repeat('22', 32), 'hex')), 'hex'), 'active'
);
insert into cloud_private.pairing_sessions (
  id, operator_binding_id, proposed_device_id, code_sha256, public_key,
  public_key_sha256, key_version, protocol_major, protocol_minor, build_identity,
  state, expires_at, consumed_at
) values (
  '93000000-0000-4000-8000-000000000001'::uuid,
  '91000000-0000-4000-8000-000000000001'::uuid,
  '92000000-0000-4000-8000-000000000001'::uuid, repeat('2', 64),
  decode(repeat('22', 32), 'hex'),
  encode(pg_catalog.sha256(decode(repeat('22', 32), 'hex')), 'hex'),
  1, 1, 0, 'device-key-recovery-build', 'consumed',
  statement_timestamp() + interval '10 minutes', statement_timestamp()
);
-- Test-only and transaction-scoped: production does not grant this internal canonicalizer.
grant execute on function cloud_private.canonical_json_text_v2(jsonb)
  to cloud_portal_runtime;
create temporary table device_key_recovery_query_fixture (
  query_json text not null, query_sha256 text not null
);
grant select, insert on table device_key_recovery_query_fixture to cloud_portal_runtime;

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_verified_pairing_context(repeat('1', 64));

do $test$
declare
  v_stage record; v_receipt jsonb; v_challenge record; v_result record;
  v_new_key bytea := decode(repeat('33', 32), 'hex');
  v_new_key_sha256 text := encode(pg_catalog.sha256(decode(repeat('33', 32), 'hex')), 'hex');
  v_challenge_bytes bytea := decode(repeat('44', 32), 'hex');
  v_challenge_value text;
  v_query text; v_query_sha256 text; v_version_query text; v_version_query_sha256 text;
begin
  select * into strict v_stage from cloud_private.stage_identity_device_repair_authority_v2(
    '94000000-0000-4000-8000-000000000001'::uuid,
    '95000000-0000-4000-8000-000000000001'::uuid,
    '92000000-0000-4000-8000-000000000001'::uuid,
    1, 1, repeat('3', 64), 'device-key-recovery-0001', 'lost_key_recovery', 600
  );
  v_receipt := cloud_private.authorize_device_key_ceremony_v2(
    '96000000-0000-4000-8000-000000000001'::uuid,
    '94000000-0000-4000-8000-000000000001'::uuid, 300
  );
  perform cloud_private.create_device_key_ceremony_session_v2(
    '96000000-0000-4000-8000-000000000001'::uuid, v_receipt->>'receiptSha256',
    '95000000-0000-4000-8000-000000000001'::uuid,
    '97000000-0000-4000-8000-000000000001'::uuid,
    '92000000-0000-4000-8000-000000000001'::uuid, 're_pair', 1, 2,
    encode(pg_catalog.sha256(decode(repeat('22', 32), 'hex')), 'hex'),
    v_new_key, v_new_key_sha256, repeat('6', 64), 'device-key-recovery-build', null,
    statement_timestamp() + interval '4 minutes'
  );
  v_challenge_value := rtrim(translate(encode(v_challenge_bytes, 'base64'), '+/', '-_'), '=');
  select * into strict v_challenge
  from cloud_private.issue_device_key_ceremony_challenge_v2(
    '95000000-0000-4000-8000-000000000001'::uuid,
    '98000000-0000-4000-8000-000000000001'::uuid,
    v_challenge_value, repeat('6', 64),
    encode(pg_catalog.sha256(v_challenge_bytes), 'hex'), repeat('7', 64),
    statement_timestamp() + interval '2 minutes'
  );
  v_query := cloud_private.canonical_json_text_v2(jsonb_build_object(
    'queryVersion', 'agng-device-key-ceremony-confirmation-query-v1',
    'protocolVersion', '1.0.0',
    'ceremonyId', '95000000-0000-4000-8000-000000000001',
    'operationId', '97000000-0000-4000-8000-000000000001',
    'authorizationId', '96000000-0000-4000-8000-000000000001',
    'authorizationReceiptSha256', v_receipt->>'receiptSha256',
    'commandId', '94000000-0000-4000-8000-000000000001',
    'commandSha256', v_stage.command_sha256,
    'ceremonyKind', 're_pair',
    'deviceId', '92000000-0000-4000-8000-000000000001',
    'currentKeyVersion', 1, 'nextKeyVersion', 2,
    'priorPublicKeySha256', encode(pg_catalog.sha256(decode(repeat('22', 32), 'hex')), 'hex'),
    'newPublicKeySha256', v_new_key_sha256,
    'ownerConfirmationSha256', repeat('3', 64),
    'expectedDeviceRowVersion', 2,
    'challengeId', v_challenge.challenge_id,
    'challengeSha256', v_challenge.challenge_sha256,
    'proofSha256', repeat('8', 64)
  ));
  v_query_sha256 := encode(pg_catalog.sha256(convert_to(v_query, 'UTF8')), 'hex');
  insert into pg_temp.device_key_recovery_query_fixture values (v_query, v_query_sha256);
  select * into strict v_result
  from cloud_private.resolve_device_key_ceremony_recovery_v1(v_query, v_query_sha256);
  if v_result.status <> 'pending' or v_result.query_sha256 <> v_query_sha256
    or v_result.terminal_status is not null or v_result.terminal_at is not null then
    raise exception 'live device-key ceremony did not return an exact pending result';
  end if;
  begin
    perform * from cloud_private.resolve_device_key_ceremony_recovery_v1(
      v_query, repeat('f', 64)
    );
    raise exception 'device-key recovery accepted a mismatched query checksum';
  exception when invalid_parameter_value then null; end;
  v_version_query := cloud_private.canonical_json_text_v2(
    v_query::jsonb || jsonb_build_object('protocolVersion', '1.0.1')
  );
  v_version_query_sha256 := encode(
    pg_catalog.sha256(convert_to(v_version_query, 'UTF8')), 'hex'
  );
  begin
    perform * from cloud_private.resolve_device_key_ceremony_recovery_v1(
      v_version_query, v_version_query_sha256
    );
    raise exception 'device-key recovery accepted a different protocol selector';
  exception when unique_violation then null; end;
  v_version_query := cloud_private.canonical_json_text_v2(
    v_query::jsonb || jsonb_build_object('protocolVersion', '01.0.0')
  );
  v_version_query_sha256 := encode(
    pg_catalog.sha256(convert_to(v_version_query, 'UTF8')), 'hex'
  );
  begin
    perform * from cloud_private.resolve_device_key_ceremony_recovery_v1(
      v_version_query, v_version_query_sha256
    );
    raise exception 'device-key recovery accepted a noncanonical protocol selector';
  exception when invalid_parameter_value then null; end;
end
$test$;

-- Expiring only the challenge is not enough to delete local key material: the enclosing
-- authorization remains capable of issuing a replacement challenge.
reset role;
set local role cloud_schema_owner;
update cloud_private.device_key_ceremony_challenges challenge set
  issued_at = statement_timestamp() - interval '2 minutes',
  expires_at = statement_timestamp() - interval '1 minute'
where challenge.challenge_id = '98000000-0000-4000-8000-000000000001'::uuid;

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_verified_pairing_context(repeat('1', 64));
do $test$
declare v_query text; v_query_sha256 text; v_result record;
begin
  select query_json, query_sha256 into strict v_query, v_query_sha256
  from pg_temp.device_key_recovery_query_fixture;
  select * into strict v_result
  from cloud_private.resolve_device_key_ceremony_recovery_v1(v_query, v_query_sha256);
  if v_result.status <> 'pending' then
    raise exception 'challenge-only expiry incorrectly became terminal';
  end if;
end
$test$;

-- Advance only server-owned clocks. Recovery must atomically run the pre-existing rollback before
-- it can issue an authoritative terminal receipt.
reset role;
set local role cloud_schema_owner;
update cloud_private.device_key_ceremony_authorizations authz set
  issued_at = statement_timestamp() - interval '3 minutes',
  expires_at = statement_timestamp() - interval '1 minute'
where authz.authorization_id = '96000000-0000-4000-8000-000000000001'::uuid;
update cloud_private.device_key_ceremony_sessions session set
  created_at = statement_timestamp() - interval '3 minutes',
  expires_at = statement_timestamp() - interval '1 minute'
where session.ceremony_id = '95000000-0000-4000-8000-000000000001'::uuid;

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_verified_pairing_context(repeat('1', 64));
do $test$
declare v_query text; v_query_sha256 text; v_result record; v_replay record;
begin
  select query_json, query_sha256 into strict v_query, v_query_sha256
  from pg_temp.device_key_recovery_query_fixture;
  select * into strict v_result
  from cloud_private.resolve_device_key_ceremony_recovery_v1(v_query, v_query_sha256);
  select * into strict v_replay
  from cloud_private.resolve_device_key_ceremony_recovery_v1(v_query, v_query_sha256);
  if v_result.status <> 'terminal_unconsumed' or v_result.terminal_status <> 'expired'
    or v_result.terminal_at is null or v_result.query_sha256 <> v_query_sha256
    or v_replay.status <> v_result.status or v_replay.terminal_at <> v_result.terminal_at then
    raise exception 'expired device-key recovery receipt was not exact and replay-stable';
  end if;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if not exists (
      select 1 from cloud_private.device_key_ceremony_terminal_events event
      where event.authorization_id = '96000000-0000-4000-8000-000000000001'::uuid
        and event.challenge_id = '98000000-0000-4000-8000-000000000001'::uuid
        and event.protocol_version = '1.0.0'
        and event.terminal_status = 'expired'
    ) or not exists (
      select 1 from cloud_private.device_key_ceremony_terminal_recovery_receipts receipt
      join cloud_private.device_key_ceremony_terminal_events event
        on event.event_id = receipt.terminal_event_id
      where event.authorization_id = '96000000-0000-4000-8000-000000000001'::uuid
        and receipt.proof_sha256 = repeat('8', 64)
    ) or not exists (
      select 1 from cloud_private.bridge_devices device
      where device.id = '92000000-0000-4000-8000-000000000001'::uuid
        and device.status = 'active' and device.current_key_version = 1
        and device.row_version = 3
    ) or not exists (
      select 1 from cloud_private.device_key_versions key
      where key.device_id = '92000000-0000-4000-8000-000000000001'::uuid
        and key.key_version = 1 and key.state = 'active'
        and key.revoked_at is null and key.rotation_evidence_sha256 is null
    ) then
    raise exception 'terminal receipt was issued without exact rollback evidence';
  end if;
end
$test$;

-- A challenge commit whose response is lost leaves the local bridge without a challenge/proof
-- selector. The challenge-independent enrollment digest must still cancel and roll back exactly.
create temporary table device_key_pre_proof_query_fixture (
  query_json text not null, query_sha256 text not null
);
grant select, insert on table device_key_pre_proof_query_fixture to cloud_portal_runtime;

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_verified_pairing_context(repeat('1', 64));
do $test$
declare
  v_stage record; v_receipt jsonb; v_challenge record;
  v_new_key bytea := decode(repeat('55', 32), 'hex');
  v_new_key_sha256 text := encode(pg_catalog.sha256(decode(repeat('55', 32), 'hex')), 'hex');
  v_challenge_bytes bytea := decode(repeat('66', 32), 'hex');
  v_challenge_value text; v_query text; v_query_sha256 text;
begin
  select * into strict v_stage from cloud_private.stage_identity_device_repair_authority_v2(
    'a4000000-0000-4000-8000-000000000001'::uuid,
    'a5000000-0000-4000-8000-000000000001'::uuid,
    '92000000-0000-4000-8000-000000000001'::uuid,
    3, 1, repeat('c', 64), 'device-key-pre-proof-0001', 'lost_key_recovery', 600
  );
  v_receipt := cloud_private.authorize_device_key_ceremony_v2(
    'a6000000-0000-4000-8000-000000000001'::uuid,
    'a4000000-0000-4000-8000-000000000001'::uuid, 300
  );
  perform cloud_private.create_device_key_ceremony_session_v2(
    'a6000000-0000-4000-8000-000000000001'::uuid, v_receipt->>'receiptSha256',
    'a5000000-0000-4000-8000-000000000001'::uuid,
    'a7000000-0000-4000-8000-000000000001'::uuid,
    '92000000-0000-4000-8000-000000000001'::uuid, 're_pair', 1, 2,
    encode(pg_catalog.sha256(decode(repeat('22', 32), 'hex')), 'hex'),
    v_new_key, v_new_key_sha256, repeat('d', 64), 'device-key-recovery-build', null,
    statement_timestamp() + interval '4 minutes'
  );
  v_challenge_value := rtrim(translate(encode(v_challenge_bytes, 'base64'), '+/', '-_'), '=');
  select * into strict v_challenge
  from cloud_private.issue_device_key_ceremony_challenge_v2(
    'a5000000-0000-4000-8000-000000000001'::uuid,
    'a8000000-0000-4000-8000-000000000001'::uuid,
    v_challenge_value, repeat('d', 64),
    encode(pg_catalog.sha256(v_challenge_bytes), 'hex'), repeat('e', 64),
    statement_timestamp() + interval '2 minutes'
  );
  -- Simulate losing v_challenge after cloud committed it: the persisted query uses no challenge.
  v_query := cloud_private.canonical_json_text_v2(jsonb_build_object(
    'queryVersion', 'agng-device-key-pre-proof-resolution-query-v1',
    'protocolVersion', '1.0.0',
    'ceremonyId', 'a5000000-0000-4000-8000-000000000001',
    'operationId', 'a7000000-0000-4000-8000-000000000001',
    'authorizationId', 'a6000000-0000-4000-8000-000000000001',
    'authorizationReceiptSha256', v_receipt->>'receiptSha256',
    'commandId', 'a4000000-0000-4000-8000-000000000001',
    'commandSha256', v_stage.command_sha256,
    'ceremonyKind', 're_pair',
    'deviceId', '92000000-0000-4000-8000-000000000001',
    'currentKeyVersion', 1, 'nextKeyVersion', 2,
    'priorPublicKeySha256', encode(pg_catalog.sha256(decode(repeat('22', 32), 'hex')), 'hex'),
    'newPublicKeySha256', v_new_key_sha256,
    'ownerConfirmationSha256', repeat('c', 64),
    'expectedDeviceRowVersion', 4,
    'enrollmentCodeSha256', repeat('d', 64)
  ));
  v_query_sha256 := encode(pg_catalog.sha256(convert_to(v_query, 'UTF8')), 'hex');
  insert into pg_temp.device_key_pre_proof_query_fixture values (v_query, v_query_sha256);
end
$test$;

-- A separate statement models the retry after the challenge response was lost.
do $test$
declare v_query text; v_query_sha256 text; v_result record; v_replay record;
  v_wrong_query text; v_wrong_sha256 text; v_version_query text; v_version_sha256 text;
begin
  select query_json, query_sha256 into strict v_query, v_query_sha256
  from pg_temp.device_key_pre_proof_query_fixture;
  v_version_query := cloud_private.canonical_json_text_v2(
    v_query::jsonb || jsonb_build_object('protocolVersion', '1.0.1')
  );
  v_version_sha256 := encode(
    pg_catalog.sha256(convert_to(v_version_query, 'UTF8')), 'hex'
  );
  begin
    perform * from cloud_private.resolve_device_key_ceremony_pre_proof_v1(
      v_version_query, v_version_sha256
    );
    raise exception 'pre-proof cancellation accepted a different protocol selector';
  exception when unique_violation then null; end;
  select * into strict v_result
  from cloud_private.resolve_device_key_ceremony_pre_proof_v1(v_query, v_query_sha256);
  select * into strict v_replay
  from cloud_private.resolve_device_key_ceremony_pre_proof_v1(v_query, v_query_sha256);
  if v_result.status <> 'terminal_unconsumed' or v_result.terminal_status <> 'cancelled'
    or v_result.terminal_at is null or v_result.query_sha256 <> v_query_sha256
    or v_replay.terminal_at <> v_result.terminal_at then
    raise exception 'pre-proof commit-response-loss resolution was not exact and replay-stable';
  end if;
  v_wrong_query := cloud_private.canonical_json_text_v2(
    v_query::jsonb || jsonb_build_object('enrollmentCodeSha256', repeat('f', 64))
  );
  v_wrong_sha256 := encode(pg_catalog.sha256(convert_to(v_wrong_query, 'UTF8')), 'hex');
  begin
    perform * from cloud_private.resolve_device_key_ceremony_pre_proof_v1(
      v_wrong_query, v_wrong_sha256
    );
    raise exception 'pre-proof resolution accepted a different enrollment digest';
  exception when unique_violation then null; end;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if not exists (
      select 1 from cloud_private.device_key_ceremony_pre_proof_terminal_events event
      where event.authorization_id = 'a6000000-0000-4000-8000-000000000001'::uuid
        and event.enrollment_code_sha256 = repeat('d', 64)
        and event.protocol_version = '1.0.0'
        and event.terminal_status = 'cancelled'
    ) or not exists (
      select 1 from cloud_private.device_key_ceremony_pre_proof_resolution_receipts receipt
      join cloud_private.device_key_ceremony_pre_proof_terminal_events event
        on event.event_id = receipt.terminal_event_id
      where event.authorization_id = 'a6000000-0000-4000-8000-000000000001'::uuid
    ) or not exists (
      select 1 from cloud_private.device_key_ceremony_challenges challenge
      where challenge.challenge_id = 'a8000000-0000-4000-8000-000000000001'::uuid
        and challenge.proof_sha256 is null and challenge.proof_request_sha256 is null
    ) or not exists (
      select 1 from cloud_private.device_key_ceremony_authorizations authz
      where authz.authorization_id = 'a6000000-0000-4000-8000-000000000001'::uuid
        and authz.state = 'expired'
    ) or not exists (
      select 1 from cloud_private.bridge_devices device
      where device.id = '92000000-0000-4000-8000-000000000001'::uuid
        and device.status = 'active' and device.current_key_version = 1
        and device.row_version = 5
    ) or not exists (
      select 1 from cloud_private.device_key_versions key
      where key.device_id = '92000000-0000-4000-8000-000000000001'::uuid
        and key.key_version = 1 and key.state = 'active'
        and key.revoked_at is null and key.rotation_evidence_sha256 is null
    ) then
    raise exception 'pre-proof terminal receipt was issued without exact rollback evidence';
  end if;
end
$test$;

-- The same session-first lock is shared with proof consumption. If activation commits first,
-- pre-proof cancellation must lose without creating a terminal tombstone or changing active state.
reset role;
set local role cloud_portal_runtime;
select cloud_private.set_verified_pairing_context(repeat('1', 64));
do $test$
declare
  v_stage record; v_receipt jsonb; v_challenge record; v_activation record;
  v_new_key bytea := decode(repeat('77', 32), 'hex');
  v_new_key_sha256 text := encode(pg_catalog.sha256(decode(repeat('77', 32), 'hex')), 'hex');
  v_challenge_bytes bytea := decode(repeat('88', 32), 'hex');
  v_challenge_value text; v_query text; v_query_sha256 text;
begin
  select * into strict v_stage from cloud_private.stage_identity_device_repair_authority_v2(
    'b4000000-0000-4000-8000-000000000001'::uuid,
    'b5000000-0000-4000-8000-000000000001'::uuid,
    '92000000-0000-4000-8000-000000000001'::uuid,
    5, 1, repeat('a', 64), 'device-key-proof-wins-0001', 'lost_key_recovery', 600
  );
  v_receipt := cloud_private.authorize_device_key_ceremony_v2(
    'b6000000-0000-4000-8000-000000000001'::uuid,
    'b4000000-0000-4000-8000-000000000001'::uuid, 300
  );
  perform cloud_private.create_device_key_ceremony_session_v2(
    'b6000000-0000-4000-8000-000000000001'::uuid, v_receipt->>'receiptSha256',
    'b5000000-0000-4000-8000-000000000001'::uuid,
    'b7000000-0000-4000-8000-000000000001'::uuid,
    '92000000-0000-4000-8000-000000000001'::uuid, 're_pair', 1, 2,
    encode(pg_catalog.sha256(decode(repeat('22', 32), 'hex')), 'hex'),
    v_new_key, v_new_key_sha256, repeat('b', 64), 'device-key-recovery-build', null,
    statement_timestamp() + interval '4 minutes'
  );
  v_challenge_value := rtrim(translate(encode(v_challenge_bytes, 'base64'), '+/', '-_'), '=');
  select * into strict v_challenge
  from cloud_private.issue_device_key_ceremony_challenge_v2(
    'b5000000-0000-4000-8000-000000000001'::uuid,
    'b8000000-0000-4000-8000-000000000001'::uuid,
    v_challenge_value, repeat('b', 64),
    encode(pg_catalog.sha256(v_challenge_bytes), 'hex'), repeat('d', 64),
    statement_timestamp() + interval '2 minutes'
  );
  v_query := cloud_private.canonical_json_text_v2(jsonb_build_object(
    'queryVersion', 'agng-device-key-pre-proof-resolution-query-v1',
    'protocolVersion', '1.0.0',
    'ceremonyId', 'b5000000-0000-4000-8000-000000000001',
    'operationId', 'b7000000-0000-4000-8000-000000000001',
    'authorizationId', 'b6000000-0000-4000-8000-000000000001',
    'authorizationReceiptSha256', v_receipt->>'receiptSha256',
    'commandId', 'b4000000-0000-4000-8000-000000000001',
    'commandSha256', v_stage.command_sha256,
    'ceremonyKind', 're_pair',
    'deviceId', '92000000-0000-4000-8000-000000000001',
    'currentKeyVersion', 1, 'nextKeyVersion', 2,
    'priorPublicKeySha256', encode(pg_catalog.sha256(decode(repeat('22', 32), 'hex')), 'hex'),
    'newPublicKeySha256', v_new_key_sha256,
    'ownerConfirmationSha256', repeat('a', 64),
    'expectedDeviceRowVersion', 6,
    'enrollmentCodeSha256', repeat('b', 64)
  ));
  v_query_sha256 := encode(pg_catalog.sha256(convert_to(v_query, 'UTF8')), 'hex');

  select * into strict v_activation
  from cloud_private.consume_verified_device_key_ceremony_v2(
    'b5000000-0000-4000-8000-000000000001'::uuid,
    'b8000000-0000-4000-8000-000000000001'::uuid,
    repeat('b', 64), v_challenge.challenge_sha256, repeat('e', 64), repeat('f', 64)
  );
  if v_activation.outcome <> 'activated' or v_activation.device_row_version <> 7 then
    raise exception 'proof-consumption race fixture did not activate exactly';
  end if;
  begin
    perform * from cloud_private.resolve_device_key_ceremony_pre_proof_v1(
      v_query, v_query_sha256
    );
    raise exception 'pre-proof cancellation won after proof consumption';
  exception when object_not_in_prerequisite_state then null; end;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if exists (
      select 1 from cloud_private.device_key_ceremony_pre_proof_terminal_events event
      where event.authorization_id = 'b6000000-0000-4000-8000-000000000001'::uuid
    ) or exists (
      select 1 from cloud_private.device_key_ceremony_pre_proof_resolution_receipts receipt
      join cloud_private.device_key_ceremony_pre_proof_terminal_events event
        on event.event_id = receipt.terminal_event_id
      where event.authorization_id = 'b6000000-0000-4000-8000-000000000001'::uuid
    ) or not exists (
      select 1 from cloud_private.device_key_ceremony_authorizations authz
      where authz.authorization_id = 'b6000000-0000-4000-8000-000000000001'::uuid
        and authz.state = 'consumed' and authz.consumed_at is not null
    ) or not exists (
      select 1 from cloud_private.device_key_ceremony_challenges challenge
      where challenge.challenge_id = 'b8000000-0000-4000-8000-000000000001'::uuid
        and challenge.proof_sha256 = repeat('e', 64)
        and challenge.proof_request_sha256 = repeat('f', 64)
        and challenge.consumed_at is not null
    ) or not exists (
      select 1 from cloud_private.bridge_devices device
      where device.id = '92000000-0000-4000-8000-000000000001'::uuid
        and device.status = 'active' and device.current_key_version = 2
        and device.public_key_sha256 =
          encode(pg_catalog.sha256(decode(repeat('77', 32), 'hex')), 'hex')
        and device.row_version = 7
    ) then
    raise exception 'pre-proof cancellation changed a proof-consumed ceremony';
  end if;
end
$test$;

rollback;
select 'device-key ceremony recovery passed' as result;
