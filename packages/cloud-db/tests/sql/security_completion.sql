\set ON_ERROR_STOP on

do $test$
begin
  if exists (
    select 1 from pg_catalog.pg_class class
    join pg_catalog.pg_namespace namespace on namespace.oid = class.relnamespace
    where namespace.nspname = 'cloud_private'
      and class.relname in (
        'device_key_versions', 'pairing_sessions', 'pairing_challenges', 'pairing_attempts',
        'member_quota_counters', 'global_quota_counters', 'quota_ledger',
        'provider_call_guards', 'delivery_records', 'local_control_commands'
        , 'owner_command_evidence_v2', 'device_operation_receipts',
        'member_operation_receipts'
      ) and (not class.relrowsecurity or not class.relforcerowsecurity)
  ) then
    raise exception 'a Phase 6B security-completion relation lacks forced RLS';
  end if;
  if has_table_privilege('cloud_portal_runtime', 'cloud_private.quota_ledger', 'select')
    or has_table_privilege('cloud_bridge_gateway_runtime', 'cloud_private.device_nonces', 'insert')
    or has_table_privilege('cloud_retention_runtime', 'cloud_control.artifacts', 'select') then
    raise exception 'a runtime role received direct private-table authority';
  end if;
  if has_function_privilege(
      'cloud_bridge_gateway_runtime',
      'cloud_private.renew_job_lease(uuid,uuid,text,bigint,integer)', 'execute'
    ) or has_function_privilege(
      'cloud_bridge_gateway_runtime',
      'cloud_private.advance_job(uuid,uuid,text,bigint,text,text,jsonb,text,text)', 'execute'
    ) or has_function_privilege(
      'cloud_bridge_gateway_runtime',
      'cloud_private.complete_job_delivery_v2(uuid,uuid,text,bigint,uuid,text,text,bigint,jsonb,text,text,text,text)',
      'execute'
    ) then
    raise exception 'bridge can bypass durable device-operation receipts';
  end if;
  if not has_function_privilege(
      'cloud_bridge_gateway_runtime',
      'cloud_private.renew_job_lease_v2(uuid,uuid,text,text,uuid,text,bigint,integer)', 'execute'
    ) or not has_function_privilege(
      'cloud_bridge_gateway_runtime',
      'cloud_private.advance_job_v2(uuid,uuid,text,text,text,bigint,uuid,text,bigint,text,text,jsonb,text,text)',
      'execute'
    ) or not has_function_privilege(
      'cloud_bridge_gateway_runtime',
      'cloud_private.prepare_job_delivery_v4(uuid,uuid,text,text,uuid,text,bigint,uuid,text,text,bigint,jsonb,text,text,text,text)',
      'execute'
    ) or not has_function_privilege(
      'cloud_bridge_gateway_runtime',
      'cloud_private.finalize_job_delivery_v4(uuid,uuid,text,text,uuid,text,text,bigint,text)',
      'execute'
    ) then
    raise exception 'bridge durable mutation allowlist is incomplete';
  end if;
  if has_function_privilege(
      'cloud_portal_runtime',
      'cloud_private.finalize_upload_validation(uuid,bigint,text,text,text)', 'execute'
    ) or not has_function_privilege(
      'cloud_portal_runtime',
      'cloud_private.complete_upload_validation_v2(uuid,text,text,bigint,bigint,text,text,text)',
      'execute'
    ) then
    raise exception 'portal upload completion can bypass or lacks durable receipts';
  end if;
  if not has_function_privilege(
      'cloud_bridge_gateway_runtime',
      'cloud_private.begin_provider_execution_v2(uuid,uuid,text,text,uuid,text,bigint,uuid,text,text)',
      'execute'
    ) or not has_function_privilege(
      'cloud_bridge_gateway_runtime',
      'cloud_private.release_unused_provider_authorization_v2(uuid,uuid,text,text,uuid,text,bigint,uuid,text,text)',
      'execute'
    ) or not has_function_privilege(
      'cloud_bridge_gateway_runtime',
      'cloud_private.abort_provider_execution_before_call_v2(uuid,uuid,text,text,uuid,text,bigint,uuid,text,text,text)',
      'execute'
    ) or not has_function_privilege(
      'cloud_bridge_gateway_runtime',
      'cloud_private.settle_provider_execution_v2(uuid,uuid,text,text,uuid,text,bigint,bigint,uuid,text,text,text,bigint,bigint,bigint,bigint,text)',
      'execute'
    ) then
    raise exception 'bridge provider lifecycle allowlist is incomplete';
  end if;
end
$test$;

begin;
set local role cloud_schema_owner;

insert into cloud_private.bridge_devices (
  id, public_key, public_key_sha256, protocol_major, protocol_minor,
  build_identity, status, paired_at
) values (
  '90000000-0000-4000-8000-000000000009'::uuid,
  decode(repeat('22', 32), 'hex'), repeat('d', 64), 1, 0,
  'security-completion-fixture', 'active', statement_timestamp()
);
insert into cloud_private.device_key_versions (
  device_id, key_version, public_key, public_key_sha256, state
) values (
  '90000000-0000-4000-8000-000000000009'::uuid, 1,
  decode(repeat('22', 32), 'hex'), repeat('d', 64), 'active'
);
insert into cloud_control.deletion_requests (
  id, member_id, request_kind
) values (
  '91000000-0000-4000-8000-000000000009'::uuid,
  '10000000-0000-4000-8000-000000000001'::uuid, 'account'
);
insert into cloud_private.local_control_commands (
  id, command_kind, member_id, job_id, command_sha256,
  event_sequence, expires_at
) values (
  '92000000-0000-4000-8000-000000000009'::uuid,
  'reconcile_local_job',
  '20000000-0000-4000-8000-000000000002'::uuid,
  '70000000-0000-4000-8000-000000000007'::uuid,
  repeat('5', 64), 2, statement_timestamp() + interval '1 day'
);
commit;

begin;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid,1,
  encode(pg_catalog.sha256(convert_to('security-context-01-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('security-context-01-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('security-context-01-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('security-context-01-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
declare v_mailbox jsonb; v_claim jsonb; v_first record; v_retry record;
begin
  v_mailbox := cloud_private.claim_mailbox_v2(
    '90000000-0000-4000-8000-000000000009'::uuid, repeat('6', 64), 300, 1
  );
  v_claim := v_mailbox -> 'claimedJob';
  if v_claim is null or jsonb_array_length(v_mailbox -> 'ownerCommands') <> 1
    or jsonb_array_length(v_mailbox -> 'deletionCommands') <> 1
    or v_claim ->> 'jobId' <> '70000000-0000-4000-8000-000000000007' then
    raise exception 'bounded mailbox aggregation mismatch';
  end if;
  select * into strict v_first from cloud_private.authorize_ingress_download_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    '93000000-0000-4000-8000-000000000009'::uuid,
    'security-ingress-auth-0001',
    '70000000-0000-4000-8000-000000000007'::uuid, repeat('6', 64),
    (v_claim #>> '{lease,rowVersion}')::bigint,
    '50000000-0000-4000-8000-000000000005'::uuid,
    '50000000-0000-4000-8000-000000000005'::uuid,
    '20000000-0000-4000-8000-000000000002/job/object-b/file',
    10, repeat('9', 64), 'text/plain', 60
  );
  select * into strict v_retry from cloud_private.authorize_ingress_download_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    '93000000-0000-4000-8000-000000000009'::uuid,
    'security-ingress-auth-0001',
    '70000000-0000-4000-8000-000000000007'::uuid, repeat('6', 64),
    (v_claim #>> '{lease,rowVersion}')::bigint,
    '50000000-0000-4000-8000-000000000005'::uuid,
    '50000000-0000-4000-8000-000000000005'::uuid,
    '20000000-0000-4000-8000-000000000002/job/object-b/file',
    10, repeat('9', 64), 'text/plain', 60
  );
  if v_retry.authorization_id <> v_first.authorization_id
    or v_retry.expires_at <> v_first.expires_at then
    raise exception 'ingress authorization replay was not idempotent';
  end if;
  begin
    perform * from cloud_private.authorize_ingress_download_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      '94000000-0000-4000-8000-000000000009'::uuid,
      'security-ingress-auth-0002',
      '70000000-0000-4000-8000-000000000007'::uuid, repeat('6', 64),
      (v_claim #>> '{lease,rowVersion}')::bigint,
      '50000000-0000-4000-8000-000000000005'::uuid,
      '50000000-0000-4000-8000-000000000005'::uuid,
      '20000000-0000-4000-8000-000000000002/job/object-b/file',
      10, repeat('8', 64), 'text/plain', 60
    );
    raise exception 'tampered ingress metadata was accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform * from cloud_private.authorize_ingress_download_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      '95000000-0000-4000-8000-000000000009'::uuid,
      'security-ingress-auth-0003',
      '70000000-0000-4000-8000-000000000007'::uuid, repeat('6', 64),
      (v_claim #>> '{lease,rowVersion}')::bigint,
      '40000000-0000-4000-8000-000000000004'::uuid,
      '40000000-0000-4000-8000-000000000004'::uuid,
      '10000000-0000-4000-8000-000000000001/job/object-a/file',
      10, repeat('8', 64), 'text/plain', 60
    );
    raise exception 'cross-member ingress authorization was accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform * from cloud_private.authorize_ingress_download_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      '96000000-0000-4000-8000-000000000009'::uuid,
      'security-ingress-auth-0004',
      '70000000-0000-4000-8000-000000000007'::uuid, repeat('7', 64),
      (v_claim #>> '{lease,rowVersion}')::bigint,
      '50000000-0000-4000-8000-000000000005'::uuid,
      '50000000-0000-4000-8000-000000000005'::uuid,
      '20000000-0000-4000-8000-000000000002/job/object-b/file',
      10, repeat('9', 64), 'text/plain', 60
    );
    raise exception 'wrong ingress lease token was accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform * from cloud_private.authorize_ingress_download_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      '97000000-0000-4000-8000-000000000009'::uuid,
      'security-ingress-auth-0005',
      '70000000-0000-4000-8000-000000000007'::uuid, repeat('6', 64), 1,
      '50000000-0000-4000-8000-000000000005'::uuid,
      '50000000-0000-4000-8000-000000000005'::uuid,
      '20000000-0000-4000-8000-000000000002/job/object-b/file',
      10, repeat('9', 64), 'text/plain', 60
    );
    raise exception 'stale ingress job version was accepted';
  exception when insufficient_privilege then null; end;
end
$test$;
reset role;
set local role cloud_schema_owner;
update cloud_control.jobs set status = 'cancel_requested'
where id = '70000000-0000-4000-8000-000000000007'::uuid;
reset role;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid,1,
  encode(pg_catalog.sha256(convert_to('security-context-02-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('security-context-02-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('security-context-02-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('security-context-02-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
begin
  begin
    perform * from cloud_private.authorize_ingress_download_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      '98000000-0000-4000-8000-000000000009'::uuid,
      'security-ingress-auth-0006',
      '70000000-0000-4000-8000-000000000007'::uuid, repeat('6', 64), 3,
      '50000000-0000-4000-8000-000000000005'::uuid,
      '50000000-0000-4000-8000-000000000005'::uuid,
      '20000000-0000-4000-8000-000000000002/job/object-b/file',
      10, repeat('9', 64), 'text/plain', 60
    );
    raise exception 'cancelled ingress authorization was accepted';
  exception when insufficient_privilege then null; end;
end
$test$;
rollback;

begin;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid,1,
  encode(pg_catalog.sha256(convert_to('security-context-03-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('security-context-03-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('security-context-03-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('security-context-03-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
begin
  perform cloud_private.claim_mailbox_v2(
    '90000000-0000-4000-8000-000000000009'::uuid, repeat('7', 64), 300, 1
  );
end
$test$;
reset role;
set local role cloud_schema_owner;
update cloud_control.members set account_status = 'deletion_pending'
where id = '20000000-0000-4000-8000-000000000002'::uuid;
reset role;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid,1,
  encode(pg_catalog.sha256(convert_to('security-context-04-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('security-context-04-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('security-context-04-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('security-context-04-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
begin
  begin
    perform * from cloud_private.authorize_ingress_download_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      '99000000-0000-4000-8000-000000000009'::uuid,
      'security-ingress-auth-0007',
      '70000000-0000-4000-8000-000000000007'::uuid, repeat('7', 64), 2,
      '50000000-0000-4000-8000-000000000005'::uuid,
      '50000000-0000-4000-8000-000000000005'::uuid,
      '20000000-0000-4000-8000-000000000002/job/object-b/file',
      10, repeat('9', 64), 'text/plain', 60
    );
    raise exception 'deletion-pending member ingress authorization was accepted';
  exception when insufficient_privilege then null; end;
end
$test$;
rollback;

begin;
set local role cloud_portal_runtime;
select cloud_private.set_member_context(
  '20000000-0000-4000-8000-000000000002'::uuid
);
do $test$
declare v_first record; v_retry record; v_complete record; v_complete_retry record;
begin
  select * into strict v_first from cloud_private.reserve_upload_v3(
    'c0000000-0000-4000-8000-000000000001'::uuid,
    'security-reserve-upload-0001', repeat('f', 64),
    '20000000-0000-4000-8000-000000000002/runtime-proof/object',
    'runtime-proof.txt', 'text/plain', 12, repeat('e', 64),
    'I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT', 3600
  );
  select * into strict v_retry from cloud_private.reserve_upload_v3(
    'c0000000-0000-4000-8000-000000000001'::uuid,
    'security-reserve-upload-0001', repeat('f', 64),
    '20000000-0000-4000-8000-000000000002/runtime-proof/object',
    'runtime-proof.txt', 'text/plain', 12, repeat('e', 64),
    'I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT', 7200
  );
  if not v_first.created or v_retry.created
    or v_retry.storage_object_key <> v_first.storage_object_key
    or v_retry.declared_media_type <> 'text/plain'
    or v_retry.declared_bytes <> 12
    or v_retry.expected_sha256 <> repeat('e', 64)
    or v_retry.provider_write_capability_not_after
      <= v_first.provider_write_capability_not_after then
    raise exception 'authoritative upload reservation retry mismatch';
  end if;
  select * into strict v_complete from cloud_private.complete_upload_validation_v2(
    v_retry.upload_id, 'security-complete-upload1', repeat('1', 64),
    v_retry.row_version, 12, repeat('e', 64), 'text/plain', 'upload_validated'
  );
  select * into strict v_complete_retry from cloud_private.complete_upload_validation_v2(
    v_retry.upload_id, 'security-complete-upload1', repeat('1', 64),
    v_retry.row_version, 12, repeat('e', 64), 'text/plain', 'upload_validated'
  );
  if v_complete.state <> 'ready'
    or v_complete_retry.row_version <> v_complete.row_version then
    raise exception 'upload completion lost-response replay was not exact';
  end if;
  begin
    perform * from cloud_private.complete_upload_validation_v2(
      v_retry.upload_id, 'security-complete-upload1', repeat('2', 64),
      v_retry.row_version, 12, repeat('e', 64), 'text/plain', 'upload_validated'
    );
    raise exception 'upload completion receipt accepted a different body digest';
  exception when unique_violation then null; end;
end
$test$;
rollback;

begin;
set local role cloud_schema_owner;
insert into cloud_control.uploads (
  id, member_id, storage_object_key, original_display_name,
  declared_media_type, declared_bytes, state, created_at, retention_expires_at
) values (
  'c0000000-0000-4000-8000-000000000002'::uuid,
  '10000000-0000-4000-8000-000000000001'::uuid,
  '10000000-0000-4000-8000-000000000001/expired-proof/object',
  'expired-proof.txt', 'text/plain', 10, 'reserved',
  statement_timestamp() - interval '2 days', statement_timestamp() - interval '1 day'
);
reset role;
set local role cloud_retention_runtime;
do $test$
begin
  if (cloud_private.run_cloud_maintenance_v2(10) ->> 'retentionTransitions')::integer < 1 then
    raise exception 'global retention adapter did not claim expired work';
  end if;
end
$test$;
rollback;

begin;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid,1,
  encode(pg_catalog.sha256(convert_to('security-context-05-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('security-context-05-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('security-context-05-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('security-context-05-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
begin
  if not cloud_private.record_owner_command_evidence_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'd0000000-0000-4000-8000-000000000001'::uuid,
    'inspect_bounded_audit', 'security-owner-command-0001',
    repeat('1', 64), repeat('2', 64), repeat('3', 64), repeat('4', 64),
    'security_review', 'rejected', null
  ) then raise exception 'owner command evidence was not created'; end if;
  if cloud_private.record_owner_command_evidence_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'd0000000-0000-4000-8000-000000000001'::uuid,
    'inspect_bounded_audit', 'security-owner-command-0001',
    repeat('1', 64), repeat('2', 64), repeat('3', 64), repeat('4', 64),
    'security_review', 'rejected', null
  ) then raise exception 'owner command evidence retry was not idempotent'; end if;
end
$test$;
rollback;

begin;
set local role cloud_bridge_gateway_runtime;
do $test$
begin
  perform * from cloud_private.lock_active_device_key(
    '90000000-0000-4000-8000-000000000009'::uuid, 1
  );
  perform cloud_private.consume_verified_device_request(
    '90000000-0000-4000-8000-000000000009'::uuid, 1,
    repeat('1', 64), repeat('2', 64), repeat('3', 64), 'POST',
    '/bridge/v1/heartbeat', '', repeat('4', 64), statement_timestamp(), 1
  );
  begin
    perform cloud_private.consume_verified_device_request(
      '90000000-0000-4000-8000-000000000009'::uuid, 1,
      repeat('1', 64), repeat('2', 64), repeat('3', 64), 'POST',
      '/bridge/v1/heartbeat', '', repeat('4', 64), statement_timestamp(), 1
    );
    raise exception 'duplicate hashed nonce was accepted';
  exception when unique_violation then null;
  end;
end
$test$;
rollback;

begin;
set local role cloud_schema_owner;
do $test$
declare v_index integer; v_rejected boolean := false; v_state text;
begin
  for v_index in 1..5 loop
    begin
      insert into cloud_control.uploads (
        id, member_id, storage_object_key, original_display_name,
        declared_media_type, declared_bytes, retention_expires_at
      ) values (
        ('a0000000-0000-4000-8000-' || lpad(v_index::text, 12, '0'))::uuid,
        '10000000-0000-4000-8000-000000000001'::uuid,
        '10000000-0000-4000-8000-000000000001/quota/object-' || v_index::text,
        'quota-' || v_index::text || '.txt', 'text/plain', 10,
        statement_timestamp() + interval '1 day'
      );
    exception when sqlstate '54000' then v_rejected := true;
    end;
  end loop;
  if not v_rejected then raise exception 'retained-source quota did not reject overflow'; end if;

  insert into cloud_control.jobs (
    id, member_id, request_kind, processing_profile_id, processing_profile_version,
    provider_bearing, status, expires_at
  ) values (
    'b0000000-0000-4000-8000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid, 'chat',
    '30000000-0000-4000-8000-000000000003'::uuid, 1, false, 'queued_cloud',
    statement_timestamp() + interval '1 day'
  );
  update cloud_control.jobs set status = 'cancelled'
  where id = 'b0000000-0000-4000-8000-000000000001'::uuid and status = 'queued_cloud';
  if not found then raise exception 'immediate queued cancellation transition failed'; end if;

  v_state := cloud_private.evaluate_global_safety_state(49, 100);
  if v_state <> 'healthy' then raise exception '49 percent watermark mismatch'; end if;
  v_state := cloud_private.evaluate_global_safety_state(50, 100);
  if v_state <> 'informational' then raise exception '50 percent watermark mismatch'; end if;
  v_state := cloud_private.evaluate_global_safety_state(75, 100);
  if v_state <> 'warning' then raise exception '75 percent watermark mismatch'; end if;
  v_state := cloud_private.evaluate_global_safety_state(90, 100);
  if v_state <> 'intake_paused' then raise exception '90 percent watermark mismatch'; end if;
end
$test$;
rollback;

select 'cloud security completion matrix passed' as result;
