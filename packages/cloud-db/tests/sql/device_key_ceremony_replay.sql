\set ON_ERROR_STOP on

begin;
set local role cloud_schema_owner;

insert into cloud_private.pairing_operator_bindings (
  id,netlify_subject,subject_sha256,state,consumed_at
) values (
  '71000000-0000-4000-8000-000000000001'::uuid,
  'device-key-replay-subject',repeat('1',64),'consumed',statement_timestamp()
);
insert into cloud_private.bridge_devices (
  id,public_key,public_key_sha256,protocol_major,protocol_minor,
  build_identity,status,paired_at
) values (
  '72000000-0000-4000-8000-000000000001'::uuid,
  decode(repeat('22',32),'hex'),
  encode(pg_catalog.sha256(decode(repeat('22',32),'hex')),'hex'),
  1,0,'device-key-replay-build','active',statement_timestamp()
);
insert into cloud_private.device_key_versions (
  device_id,key_version,public_key,public_key_sha256,state
) values (
  '72000000-0000-4000-8000-000000000001'::uuid,1,
  decode(repeat('22',32),'hex'),
  encode(pg_catalog.sha256(decode(repeat('22',32),'hex')),'hex'),'active'
);
insert into cloud_private.pairing_sessions (
  id,operator_binding_id,proposed_device_id,code_sha256,public_key,
  public_key_sha256,key_version,protocol_major,protocol_minor,build_identity,
  state,expires_at,consumed_at
) values (
  '73000000-0000-4000-8000-000000000001'::uuid,
  '71000000-0000-4000-8000-000000000001'::uuid,
  '72000000-0000-4000-8000-000000000001'::uuid,repeat('2',64),
  decode(repeat('22',32),'hex'),
  encode(pg_catalog.sha256(decode(repeat('22',32),'hex')),'hex'),
  1,1,0,'device-key-replay-build','consumed',
  statement_timestamp()+interval '10 minutes',statement_timestamp()
);

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_verified_pairing_context(repeat('1',64));

do $test$
declare
  v_stage record; v_stage_replay record;
  v_receipt jsonb; v_receipt_replay jsonb;
  v_session uuid; v_challenge record; v_challenge_replay record; v_material record;
  v_new_key bytea:=decode(repeat('33',32),'hex');
  v_new_key_sha256 text:=encode(pg_catalog.sha256(decode(repeat('33',32),'hex')),'hex');
  v_challenge_bytes bytea:=decode(repeat('44',32),'hex');
  v_challenge_value text;
  v_other_challenge_value text;
begin
  if not cloud_private.assert_device_key_ceremony_operator_v2(null,null,
    '72000000-0000-4000-8000-000000000001'::uuid) then
    raise exception 'immutable ceremony operator assertion failed';
  end if;
  select * into strict v_stage from cloud_private.stage_identity_device_repair_authority_v2(
    '74000000-0000-4000-8000-000000000001'::uuid,
    '75000000-0000-4000-8000-000000000001'::uuid,
    '72000000-0000-4000-8000-000000000001'::uuid,
    1,1,repeat('3',64),'device-repair-replay-0001','lost_key_recovery',600
  );
  select * into strict v_stage_replay from cloud_private.stage_identity_device_repair_authority_v2(
    '74000000-0000-4000-8000-000000000001'::uuid,
    '75000000-0000-4000-8000-000000000001'::uuid,
    '72000000-0000-4000-8000-000000000001'::uuid,
    1,1,repeat('3',64),'device-repair-replay-0001','lost_key_recovery',600
  );
  if v_stage.outcome<>'staged' or v_stage_replay.outcome<>'idempotent'
    or v_stage.command_sha256<>v_stage_replay.command_sha256
    or v_stage.authority_expected_device_row_version<>2
    or v_stage_replay.authority_expected_device_row_version<>2 then
    raise exception 'identity repair authority replay was not exact';
  end if;

  v_receipt:=cloud_private.authorize_device_key_ceremony_v2(
    '76000000-0000-4000-8000-000000000001'::uuid,
    '74000000-0000-4000-8000-000000000001'::uuid,300
  );
  v_receipt_replay:=cloud_private.authorize_device_key_ceremony_v2(
    '76000000-0000-4000-8000-000000000002'::uuid,
    '74000000-0000-4000-8000-000000000001'::uuid,300
  );
  if v_receipt_replay<>v_receipt
    or v_receipt_replay->>'authorizationId'<>'76000000-0000-4000-8000-000000000001'
    or (v_receipt->>'expectedDeviceRowVersion')::bigint<>2 then
    raise exception 'authorization lost-response replay changed its receipt';
  end if;

  v_session:=cloud_private.create_device_key_ceremony_session_v2(
    '76000000-0000-4000-8000-000000000001'::uuid,v_receipt->>'receiptSha256',
    '75000000-0000-4000-8000-000000000001'::uuid,
    '77000000-0000-4000-8000-000000000001'::uuid,
    '72000000-0000-4000-8000-000000000001'::uuid,'re_pair',1,2,
    encode(pg_catalog.sha256(decode(repeat('22',32),'hex')),'hex'),
    v_new_key,v_new_key_sha256,repeat('6',64),'device-key-repair-build',null,
    statement_timestamp()+interval '4 minutes'
  );
  if v_session<>'75000000-0000-4000-8000-000000000001'::uuid then
    raise exception 'repair ceremony session identity changed';
  end if;
  v_challenge_value:=rtrim(translate(encode(v_challenge_bytes,'base64'),'+/','-_'),'=');
  v_other_challenge_value:=rtrim(translate(
    encode(decode(repeat('55',32),'hex'),'base64'),'+/','-_'),'=');
  select * into strict v_challenge
  from cloud_private.issue_device_key_ceremony_challenge_v2(
    v_session,'78000000-0000-4000-8000-000000000001'::uuid,v_challenge_value,
    repeat('6',64),encode(pg_catalog.sha256(v_challenge_bytes),'hex'),repeat('7',64),
    statement_timestamp()+interval '2 minutes'
  );
  select * into strict v_challenge_replay
  from cloud_private.issue_device_key_ceremony_challenge_v2(
    v_session,'78000000-0000-4000-8000-000000000002'::uuid,v_other_challenge_value,
    repeat('6',64),encode(pg_catalog.sha256(decode(repeat('55',32),'hex')),'hex'),repeat('7',64),
    statement_timestamp()+interval '1 minute'
  );
  if v_challenge_replay.challenge_id<>v_challenge.challenge_id
    or v_challenge_replay.challenge_value<>v_challenge.challenge_value
    or v_challenge_replay.challenge_sha256<>v_challenge.challenge_sha256
    or v_challenge_replay.issued_at<>v_challenge.issued_at
    or v_challenge_replay.expires_at<>v_challenge.expires_at then
    raise exception 'challenge lost-response replay was not exact';
  end if;
  begin
    update cloud_private.device_key_ceremony_challenges challenge set
      issued_at=statement_timestamp()-interval '2 minutes',
      expires_at=statement_timestamp()-interval '1 minute'
    where challenge.challenge_id=v_challenge.challenge_id;
    perform * from cloud_private.issue_device_key_ceremony_challenge_v2(
      v_session,'78000000-0000-4000-8000-000000000003'::uuid,v_other_challenge_value,
      repeat('6',64),encode(pg_catalog.sha256(decode(repeat('55',32),'hex')),'hex'),
      repeat('7',64),statement_timestamp()+interval '1 minute'
    );
    raise exception 'expired challenge replay returned unusable challenge material';
  exception when insufficient_privilege then null; end;
  select * into strict v_material from cloud_private.lock_device_key_ceremony_proof_v2(
    v_session,v_challenge.challenge_id,repeat('6',64)
  );
  if v_material.ceremony_state<>'challenged' or v_material.current_device_row_version<>2
    or v_material.challenge_value<>v_challenge_value then
    raise exception 'repair proof pre-activation material is not exact';
  end if;
  if exists (select 1 from cloud_private.lookup_device_key_ceremony_confirmation_v2(
    '76000000-0000-4000-8000-000000000001'::uuid,v_receipt->>'receiptSha256',
    '75000000-0000-4000-8000-000000000001'::uuid,
    '77000000-0000-4000-8000-000000000001'::uuid,
    '74000000-0000-4000-8000-000000000001'::uuid,v_stage.command_sha256,'re_pair',
    '72000000-0000-4000-8000-000000000001'::uuid,1,2,
    encode(pg_catalog.sha256(decode(repeat('22',32),'hex')),'hex'),v_new_key_sha256,
    repeat('3',64),2,v_challenge.challenge_id,v_challenge.challenge_sha256,repeat('8',64)
  )) then
    raise exception 'unfinalized ceremony exposed a recovery receipt';
  end if;
end
$test$;

reset role;
set local role cloud_schema_owner;
select cloud_private.set_verified_pairing_context(repeat('1',64));
do $test$
begin
  begin
    update cloud_private.bridge_devices device set build_identity='intervening-mutation'
    where device.id='72000000-0000-4000-8000-000000000001'::uuid;
    perform * from cloud_private.consume_verified_device_key_ceremony_v2(
      '75000000-0000-4000-8000-000000000001'::uuid,
      '78000000-0000-4000-8000-000000000001'::uuid,repeat('6',64),
      encode(pg_catalog.sha256(decode(repeat('44',32),'hex')),'hex'),
      repeat('8',64),repeat('9',64)
    );
    raise exception 'intervening device mutation did not fence activation';
  exception when serialization_failure then null; end;
end
$test$;

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_verified_pairing_context(repeat('1',64));
do $test$
declare
  v_first record; v_replay record; v_lookup record; v_lookup_replay record;
  v_stage record; v_receipt jsonb;
  v_prior_sha text:=encode(pg_catalog.sha256(decode(repeat('22',32),'hex')),'hex');
  v_new_sha text:=encode(pg_catalog.sha256(decode(repeat('33',32),'hex')),'hex');
  v_challenge_sha text:=encode(pg_catalog.sha256(decode(repeat('44',32),'hex')),'hex');
begin
  select * into strict v_first from cloud_private.consume_verified_device_key_ceremony_v2(
    '75000000-0000-4000-8000-000000000001'::uuid,
    '78000000-0000-4000-8000-000000000001'::uuid,repeat('6',64),
    v_challenge_sha,repeat('8',64),repeat('9',64)
  );
  select * into strict v_replay from cloud_private.consume_verified_device_key_ceremony_v2(
    '75000000-0000-4000-8000-000000000001'::uuid,
    '78000000-0000-4000-8000-000000000001'::uuid,repeat('6',64),
    v_challenge_sha,repeat('8',64),repeat('9',64)
  );
  if v_first.outcome<>'activated' or v_replay.outcome<>'idempotent'
    or v_first.device_row_version<>3 or v_replay.device_row_version<>3
    or v_first.expected_device_row_version<>2
    or v_first.activated_at<>v_replay.activated_at then
    raise exception 'repair activation replay or row arithmetic changed';
  end if;
  begin
    perform * from cloud_private.consume_verified_device_key_ceremony_v2(
      '75000000-0000-4000-8000-000000000001'::uuid,
      '78000000-0000-4000-8000-000000000001'::uuid,repeat('6',64),
      v_challenge_sha,repeat('8',64),repeat('a',64)
    );
    raise exception 'repair activation accepted a different proof request';
  exception when insufficient_privilege then null; end;

  select * into strict v_stage from cloud_private.stage_identity_device_repair_authority_v2(
    '74000000-0000-4000-8000-000000000001'::uuid,
    '75000000-0000-4000-8000-000000000001'::uuid,
    '72000000-0000-4000-8000-000000000001'::uuid,
    1,1,repeat('3',64),'device-repair-replay-0001','lost_key_recovery',600
  );
  v_receipt:=cloud_private.authorize_device_key_ceremony_v2(
    '76000000-0000-4000-8000-000000000099'::uuid,
    '74000000-0000-4000-8000-000000000001'::uuid,300
  );
  select * into strict v_lookup from cloud_private.lookup_device_key_ceremony_confirmation_v2(
    '76000000-0000-4000-8000-000000000001'::uuid,v_receipt->>'receiptSha256',
    '75000000-0000-4000-8000-000000000001'::uuid,
    '77000000-0000-4000-8000-000000000001'::uuid,
    '74000000-0000-4000-8000-000000000001'::uuid,v_stage.command_sha256,'re_pair',
    '72000000-0000-4000-8000-000000000001'::uuid,1,2,v_prior_sha,v_new_sha,
    repeat('3',64),2,'78000000-0000-4000-8000-000000000001'::uuid,
    v_challenge_sha,repeat('8',64)
  );
  if v_lookup.device_row_version<>3 or v_lookup.expected_device_row_version<>2
    or v_lookup.activated_at<>v_first.activated_at then
    raise exception 'durable confirmation lookup was not exact';
  end if;
  select * into strict v_lookup_replay
  from cloud_private.lookup_device_key_ceremony_confirmation_v2(
    '76000000-0000-4000-8000-000000000001'::uuid,v_receipt->>'receiptSha256',
    '75000000-0000-4000-8000-000000000001'::uuid,
    '77000000-0000-4000-8000-000000000001'::uuid,
    '74000000-0000-4000-8000-000000000001'::uuid,v_stage.command_sha256,'re_pair',
    '72000000-0000-4000-8000-000000000001'::uuid,1,2,v_prior_sha,v_new_sha,
    repeat('3',64),2,'78000000-0000-4000-8000-000000000001'::uuid,
    v_challenge_sha,repeat('8',64)
  );
  if v_lookup_replay.activated_at<>v_lookup.activated_at
    or v_lookup_replay.device_row_version<>v_lookup.device_row_version then
    raise exception 'durable confirmation recovery replay changed its receipt';
  end if;
  perform cloud_private.set_verified_pairing_context(repeat('f',64));
  if exists (select 1 from cloud_private.lookup_device_key_ceremony_confirmation_v2(
    '76000000-0000-4000-8000-000000000001'::uuid,v_receipt->>'receiptSha256',
    '75000000-0000-4000-8000-000000000001'::uuid,
    '77000000-0000-4000-8000-000000000001'::uuid,
    '74000000-0000-4000-8000-000000000001'::uuid,v_stage.command_sha256,'re_pair',
    '72000000-0000-4000-8000-000000000001'::uuid,1,2,v_prior_sha,v_new_sha,
    repeat('3',64),2,'78000000-0000-4000-8000-000000000001'::uuid,
    v_challenge_sha,repeat('8',64)
  )) then
    raise exception 'different authenticated subject recovered a finalized receipt';
  end if;
  perform cloud_private.set_verified_pairing_context(repeat('1',64));
  if exists (select 1 from cloud_private.lookup_device_key_ceremony_confirmation_v2(
    '76000000-0000-4000-8000-000000000001'::uuid,v_receipt->>'receiptSha256',
    '85000000-0000-4000-8000-000000000001'::uuid,
    '77000000-0000-4000-8000-000000000001'::uuid,
    '74000000-0000-4000-8000-000000000001'::uuid,v_stage.command_sha256,'re_pair',
    '72000000-0000-4000-8000-000000000001'::uuid,1,2,v_prior_sha,v_new_sha,
    repeat('3',64),2,'78000000-0000-4000-8000-000000000001'::uuid,
    v_challenge_sha,repeat('8',64)
  )) then
    raise exception 'different ceremony identity recovered a finalized receipt';
  end if;
  if exists (select 1 from cloud_private.lookup_device_key_ceremony_confirmation_v2(
    '76000000-0000-4000-8000-000000000001'::uuid,v_receipt->>'receiptSha256',
    '75000000-0000-4000-8000-000000000001'::uuid,
    '77000000-0000-4000-8000-000000000001'::uuid,
    '74000000-0000-4000-8000-000000000001'::uuid,v_stage.command_sha256,'re_pair',
    '72000000-0000-4000-8000-000000000001'::uuid,1,2,v_prior_sha,v_new_sha,
    repeat('3',64),2,'78000000-0000-4000-8000-000000000001'::uuid,
    v_challenge_sha,repeat('f',64)
  )) then
    raise exception 'durable confirmation lookup accepted a different proof';
  end if;
end
$test$;

-- Exercise a genuinely expired pending re-pair authority. The portal runtime may
-- stage recovery but cannot rewrite expiry timestamps; the fixture's schema owner
-- advances only the test clock fields before scheduled maintenance performs the
-- production rollback.
do $test$
declare v_stage record;
begin
  select * into strict v_stage from cloud_private.stage_identity_device_repair_authority_v2(
    '74000000-0000-4000-8000-000000000002'::uuid,
    '75000000-0000-4000-8000-000000000002'::uuid,
    '72000000-0000-4000-8000-000000000001'::uuid,
    3,2,repeat('a',64),'device-repair-expiry-0002','lost_key_recovery',600
  );
  if v_stage.outcome<>'staged' or v_stage.authority_expected_device_row_version<>4 then
    raise exception 'expiry fixture did not stage an exact re-pair authority';
  end if;
end
$test$;

reset role;
set local role cloud_schema_owner;
update cloud_private.device_key_ceremony_owner_authorities authority set
  authorized_at=statement_timestamp()-interval '2 minutes',
  expires_at=statement_timestamp()-interval '1 minute'
where authority.command_id='74000000-0000-4000-8000-000000000002'::uuid
  and authority.state='pending';
do $test$
begin
  if not exists (
    select 1 from cloud_private.device_key_ceremony_owner_authorities authority
    where authority.command_id='74000000-0000-4000-8000-000000000002'::uuid
      and authority.state='pending'
      and authority.expires_at<=statement_timestamp()
  ) then
    raise exception 'schema-owner expiry fixture did not advance the pending authority clock';
  end if;
end
$test$;

reset role;
set local role cloud_retention_runtime;
select cloud_private.run_cloud_maintenance_v2(100);

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if not exists (
      select 1 from cloud_private.device_key_ceremony_owner_authorities authority
      where authority.command_id='74000000-0000-4000-8000-000000000002'::uuid
        and authority.state='expired'
    ) or not exists (
      select 1 from cloud_private.bridge_devices device
      where device.id='72000000-0000-4000-8000-000000000001'::uuid
        and device.status='active' and device.current_key_version=2
        and device.row_version=5 and device.revoked_at is null
        and device.revoke_reason is null
    ) or not exists (
      select 1 from cloud_private.device_key_versions key
      where key.device_id='72000000-0000-4000-8000-000000000001'::uuid
        and key.key_version=2 and key.state='active' and key.revoked_at is null
        and key.rotation_evidence_sha256 is null
    ) or not exists (
      select 1 from cloud_private.audit_events audit
      where audit.device_id='72000000-0000-4000-8000-000000000001'::uuid
        and audit.action='device_repair_authority_expired_rolled_back'
        and audit.request_sha256=(
          select authority.command_sha256
          from cloud_private.device_key_ceremony_owner_authorities authority
          where authority.command_id='74000000-0000-4000-8000-000000000002'::uuid
        )
    ) then
    raise exception 'expired pending repair authority did not restore the exact safe restart state';
  end if;
end
$test$;

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_verified_pairing_context(repeat('1',64));
do $test$
declare v_restart record;
begin
  select * into strict v_restart from cloud_private.stage_identity_device_repair_authority_v2(
    '74000000-0000-4000-8000-000000000003'::uuid,
    '75000000-0000-4000-8000-000000000003'::uuid,
    '72000000-0000-4000-8000-000000000001'::uuid,
    5,2,repeat('b',64),'device-repair-expiry-0003','lost_key_recovery',600
  );
  if v_restart.outcome<>'staged'
    or v_restart.prior_device_row_version<>5
    or v_restart.authority_expected_device_row_version<>6 then
    raise exception 'expired pending repair authority did not reopen exact recovery staging';
  end if;
end
$test$;

rollback;
select 'device-key ceremony replay passed' as result;
