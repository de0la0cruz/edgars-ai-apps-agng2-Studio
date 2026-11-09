\set ON_ERROR_STOP on

begin;
set local role cloud_schema_owner;

-- A second job remains available after the first fixture job proves exact mutation replay.
insert into cloud_control.jobs (
  id, member_id, request_kind, processing_profile_id,
  processing_profile_version, provider_bearing, status, expires_at
) values (
  '71000000-0000-4000-8000-000000000007'::uuid,
  '20000000-0000-4000-8000-000000000002'::uuid,
  'chat', '30000000-0000-4000-8000-000000000003'::uuid,
  1, false, 'queued_cloud', statement_timestamp() + interval '3 days'
);
insert into cloud_private.job_payloads (
  job_id, member_id, request_sha256, payload, purge_after
) values (
  '71000000-0000-4000-8000-000000000007'::uuid,
  '20000000-0000-4000-8000-000000000002'::uuid,
  repeat('1', 64), '{"requestKind":"source_bounded_question"}'::jsonb,
  statement_timestamp() + interval '3 days'
);
insert into cloud_control.job_sources (
  id, job_id, member_id, ordinal, source_kind, upload_id, frozen_revision_sha256
) values (
  '72000000-0000-4000-8000-000000000007'::uuid,
  '71000000-0000-4000-8000-000000000007'::uuid,
  '20000000-0000-4000-8000-000000000002'::uuid,
  1, 'member_upload', '50000000-0000-4000-8000-000000000005'::uuid, repeat('9', 64)
);
insert into cloud_private.idempotency_records (
  member_id, operation, idempotency_key, request_sha256,
  resource_kind, resource_id, expires_at
) values (
  '20000000-0000-4000-8000-000000000002'::uuid,
  'submit_job', 'state-machine-job-0002', repeat('1', 64), 'job',
  '71000000-0000-4000-8000-000000000007'::uuid,
  statement_timestamp() + interval '30 days'
);

reset role;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid, 1,
  encode(pg_catalog.sha256(convert_to('state-machine-context-01-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('state-machine-context-01-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('state-machine-context-01-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('state-machine-context-01-body','UTF8')),'hex'),
  statement_timestamp(),1
);

do $test$
declare
  v_claim jsonb;
  v_first record;
  v_retry record;
  v_prep record;
  v_row bigint;
begin
  v_claim := cloud_private.claim_mailbox_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    repeat('a', 64), 300, 1
  ) -> 'claimedJob';
  if v_claim ->> 'jobId' <> '70000000-0000-4000-8000-000000000007' then
    raise exception 'unexpected first hardening fixture claim';
  end if;
  v_row := (v_claim #>> '{lease,rowVersion}')::bigint;

  select * into strict v_first from cloud_private.advance_job_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a1000000-0000-4000-8000-000000000001'::uuid,
    'progress-replay-0001', repeat('b', 64), 'append_progress', 1,
    '70000000-0000-4000-8000-000000000007'::uuid, repeat('a', 64), v_row,
    'importing_local', 'import_started', '{"code":"import_started"}'::jsonb,
    repeat('b', 64), null
  );
  select * into strict v_retry from cloud_private.advance_job_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a1000000-0000-4000-8000-000000000001'::uuid,
    'progress-replay-0001', repeat('b', 64), 'append_progress', 1,
    '70000000-0000-4000-8000-000000000007'::uuid, repeat('a', 64), v_row,
    'importing_local', 'import_started', '{"code":"import_started"}'::jsonb,
    repeat('b', 64), null
  );
  if v_retry.row_version <> v_first.row_version or v_retry.status <> v_first.status then
    raise exception 'progress lost-response replay changed its canonical result';
  end if;
  begin
    perform * from cloud_private.advance_job_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'a1000000-0000-4000-8000-000000000002'::uuid,
      'progress-conflict-0002', repeat('c', 64), 'append_progress', 1,
      '70000000-0000-4000-8000-000000000007'::uuid, repeat('a', 64),
      v_first.row_version, 'importing_local', 'import_duplicate', '{}'::jsonb,
      repeat('c', 64), null
    );
    raise exception 'duplicate progress event sequence was accepted';
  exception when unique_violation then null; end;

  v_row := v_first.row_version;
  select * into strict v_first from cloud_private.advance_job_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a2000000-0000-4000-8000-000000000001'::uuid,
    'accept-replay-00001', repeat('d', 64), 'acknowledge_local_acceptance', null,
    '70000000-0000-4000-8000-000000000007'::uuid, repeat('a', 64), v_row,
    'accepted_local', 'local_acceptance', '{"outcome":"accepted_local"}'::jsonb,
    repeat('d', 64), repeat('e', 64)
  );
  select * into strict v_retry from cloud_private.advance_job_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a2000000-0000-4000-8000-000000000001'::uuid,
    'accept-replay-00001', repeat('d', 64), 'acknowledge_local_acceptance', null,
    '70000000-0000-4000-8000-000000000007'::uuid, repeat('a', 64), v_row,
    'accepted_local', 'local_acceptance', '{"outcome":"accepted_local"}'::jsonb,
    repeat('d', 64), repeat('e', 64)
  );
  if v_retry.row_version <> v_first.row_version then
    raise exception 'acceptance lost-response replay changed row version';
  end if;

  v_row := v_first.row_version;
  -- A transport retry has a fresh nonce/signing digest, but the durable operation receipt is
  -- keyed to the exact raw-body digest. Both signed requests must replay one canonical result.
  perform cloud_private.consume_verified_device_request(
    '90000000-0000-4000-8000-000000000009'::uuid, 1,
    encode(pg_catalog.sha256(convert_to('state-renew-nonce-a', 'UTF8')), 'hex'),
    repeat('4', 64), repeat('5', 64), 'POST',
    '/bridge/v1/jobs/70000000-0000-4000-8000-000000000007/lease-renewals',
    '', repeat('f', 64), statement_timestamp(), 1
  );
  select * into strict v_first from cloud_private.renew_job_lease_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a3000000-0000-4000-8000-000000000001'::uuid,
    'renew-replay-000001', repeat('f', 64),
    '70000000-0000-4000-8000-000000000007'::uuid, repeat('a', 64), v_row, 300
  );
  perform cloud_private.consume_verified_device_request(
    '90000000-0000-4000-8000-000000000009'::uuid, 1,
    encode(pg_catalog.sha256(convert_to('state-renew-nonce-b', 'UTF8')), 'hex'),
    repeat('6', 64), repeat('7', 64), 'POST',
    '/bridge/v1/jobs/70000000-0000-4000-8000-000000000007/lease-renewals',
    '', repeat('f', 64), statement_timestamp(), 1
  );
  select * into strict v_retry from cloud_private.renew_job_lease_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a3000000-0000-4000-8000-000000000001'::uuid,
    'renew-replay-000001', repeat('f', 64),
    '70000000-0000-4000-8000-000000000007'::uuid, repeat('a', 64), v_row, 300
  );
  if v_retry.row_version <> v_first.row_version
    or v_retry.lease_expires_at <> v_first.lease_expires_at then
    raise exception 'lease lost-response replay was not exact';
  end if;
  begin
    perform * from cloud_private.renew_job_lease_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'a3000000-0000-4000-8000-000000000001'::uuid,
      'renew-replay-000001', repeat('0', 64),
      '70000000-0000-4000-8000-000000000007'::uuid, repeat('a', 64), v_row, 300
    );
    raise exception 'same receipt key accepted a different raw-body digest';
  exception when unique_violation then null; end;

  v_row := v_first.row_version;
  select * into strict v_first from cloud_private.advance_job_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a4000000-0000-4000-8000-000000000001'::uuid,
    'running-progress-001', repeat('1', 64), 'append_progress', 2,
    '70000000-0000-4000-8000-000000000007'::uuid, repeat('a', 64), v_row,
    'running_local', 'generation_started', '{}'::jsonb, repeat('1', 64), null
  );
  select * into strict v_first from cloud_private.advance_job_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a5000000-0000-4000-8000-000000000001'::uuid,
    'delivery-progress-01', repeat('2', 64), 'append_progress', 3,
    '70000000-0000-4000-8000-000000000007'::uuid, repeat('a', 64),
    v_first.row_version, 'result_pending_delivery', 'result_ready', '{}'::jsonb,
    repeat('2', 64), null
  );
  v_row := v_first.row_version;
  select * into strict v_prep from cloud_private.prepare_job_delivery_v4(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a6000000-0000-4000-8000-000000000001'::uuid,
    'delivery-replay-0001', repeat('3', 64),
    '70000000-0000-4000-8000-000000000007'::uuid, repeat('a', 64), v_row,
    '73000000-0000-4000-8000-000000000007'::uuid, 'chat', repeat('4', 64), 10,
    '{"detailVersion":"agng-member-artifact-detail-v1","displayName":"Fixture result","citations":[],"provenance":{}}'::jsonb,
    repeat('d', 64), repeat('6', 64),
    'agng-result-v1', repeat('7', 64)
  );
  select * into strict v_first from cloud_private.finalize_job_delivery_v4(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a6000000-0000-4000-8000-000000000001'::uuid,
    'delivery-replay-0001',repeat('3',64),v_prep.delivery_id,
    v_prep.storage_object_key,v_prep.content_type,v_prep.result_bytes,v_prep.result_sha256
  );
  select * into strict v_retry from cloud_private.finalize_job_delivery_v4(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a6000000-0000-4000-8000-000000000001'::uuid,
    'delivery-replay-0001',repeat('3',64),v_prep.delivery_id,
    v_prep.storage_object_key,v_prep.content_type,v_prep.result_bytes,v_prep.result_sha256
  );
  if not v_first.created or v_retry.created
    or v_retry.row_version <> v_first.row_version then
    raise exception 'delivery lost-response replay was not canonical';
  end if;
  begin
    perform * from cloud_private.finalize_job_delivery_v4(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'a6000000-0000-4000-8000-000000000001'::uuid,
      'delivery-replay-0001',repeat('3',64),v_prep.delivery_id,
      v_prep.storage_object_key,v_prep.content_type,v_prep.result_bytes,repeat('9',64)
    );
    raise exception 'tampered duplicate delivery evidence was accepted';
  exception when insufficient_privilege or unique_violation then null; end;
end
$test$;

-- Claim the second job so account deletion must create a durable local cancellation command.
do $test$
declare v_claim jsonb;
begin
  v_claim := cloud_private.claim_mailbox_v2(
    '90000000-0000-4000-8000-000000000009'::uuid, repeat('b', 64), 300, 1
  ) -> 'claimedJob';
  if v_claim ->> 'jobId' <> '71000000-0000-4000-8000-000000000007' then
    raise exception 'unexpected second hardening fixture claim';
  end if;
end
$test$;

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_member_context(
  '20000000-0000-4000-8000-000000000002'::uuid
);
select * from cloud_private.request_account_deletion(
  'delete-replay-000001', repeat('a', 64)
);

reset role;
set local role cloud_schema_owner;
do $test$
declare v_deletion_id uuid; v_cancel_id uuid; v_cancel_sha256 text;
begin
  if (select status from cloud_control.jobs
      where id = '71000000-0000-4000-8000-000000000007'::uuid) <> 'cancel_requested'
    or not exists (
      select 1 from cloud_private.local_control_commands command
      where command.job_id = '71000000-0000-4000-8000-000000000007'::uuid
        and command.command_kind = 'cancel_local_job'
    ) then
    raise exception 'account deletion did not atomically fence its leased job';
  end if;
  if exists (select 1 from cloud_private.job_payloads payload
      where payload.member_id = '20000000-0000-4000-8000-000000000002'::uuid)
    or exists (select 1 from cloud_control.member_profiles profile
      where profile.member_id = '20000000-0000-4000-8000-000000000002'::uuid
        and (profile.display_name <> '' or profile.accessibility_preferences <> '{}'::jsonb))
    or exists (select 1 from cloud_control.member_settings settings
      where settings.member_id = '20000000-0000-4000-8000-000000000002'::uuid
        and (settings.memory_enabled or settings.conversation_projection_enabled
          or settings.preferences <> '{}'::jsonb))
    or exists (select 1 from cloud_control.uploads upload
      where upload.member_id = '20000000-0000-4000-8000-000000000002'::uuid
        and (upload.original_display_name <> 'deleted-upload'
          or upload.detected_media_type is not null or upload.sha256 is not null)) then
    raise exception 'account deletion did not atomically scrub member cloud PII';
  end if;
  select deletion.id into strict v_deletion_id
  from cloud_control.deletion_requests deletion
  where deletion.member_id = '20000000-0000-4000-8000-000000000002'::uuid
    and deletion.completed_at is null
  order by deletion.requested_at desc limit 1;
  select command.id, command.command_sha256 into strict v_cancel_id, v_cancel_sha256
  from cloud_private.local_control_commands command
  where command.job_id = '71000000-0000-4000-8000-000000000007'::uuid
    and command.command_kind = 'cancel_local_job';
  update cloud_private.local_control_commands command set
    issued_at = statement_timestamp() - interval '8 days',
    expires_at = statement_timestamp() - interval '1 day'
  where command.id = v_cancel_id;
  perform pg_catalog.set_config('test.hardening_deletion_id', v_deletion_id::text, true);
  perform pg_catalog.set_config('test.hardening_cancel_id', v_cancel_id::text, true);
  perform pg_catalog.set_config('test.hardening_cancel_sha256', v_cancel_sha256, true);
end
$test$;

reset role;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid, 1,
  encode(pg_catalog.sha256(convert_to('state-machine-context-02-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('state-machine-context-02-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('state-machine-context-02-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('state-machine-context-02-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
declare
  v_mailbox jsonb;
  v_deletion jsonb;
  v_cancel jsonb;
  v_deletion_id uuid := pg_catalog.current_setting('test.hardening_deletion_id')::uuid;
  v_cancel_id uuid := pg_catalog.current_setting('test.hardening_cancel_id')::uuid;
  v_cancel_sha256 text := pg_catalog.current_setting('test.hardening_cancel_sha256');
  v_first record;
  v_retry record;
  v_applied boolean;
  v_replayed boolean;
begin
  v_mailbox := cloud_private.claim_mailbox_v2(
    '90000000-0000-4000-8000-000000000009'::uuid, repeat('c', 64), 300, 1
  );
  select command.value into v_deletion
  from jsonb_array_elements(v_mailbox -> 'deletionCommands') command(value)
  where command.value ->> 'deletionId' = v_deletion_id::text;
  if v_deletion is null then raise exception 'deletion command was not leased'; end if;
  select command.value into v_cancel
  from jsonb_array_elements(v_mailbox -> 'ownerCommands') command(value)
  where command.value ->> 'commandId' = v_cancel_id::text;
  if v_cancel is null or v_cancel ->> 'commandSha256' <> v_cancel_sha256 then
    raise exception 'expired exact cancellation command was not re-armed after offline interval';
  end if;
  v_applied := cloud_private.acknowledge_local_control_command_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    v_cancel_id, v_cancel_sha256, 'applied', 'cancelled_locally'
  );
  v_replayed := cloud_private.acknowledge_local_control_command_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    v_cancel_id, v_cancel_sha256, 'applied', 'cancelled_locally'
  );
  if not v_applied or v_replayed then
    raise exception 'local cancellation acknowledgement lost-response replay was not exact';
  end if;
  begin
    perform * from cloud_private.acknowledge_local_deletion_v3(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'a7000000-0000-4000-8000-000000000001'::uuid,
      'deletion-ack-wrong1', repeat('b', 64),
      (v_deletion ->> 'deletionId')::uuid, repeat('0', 64), repeat('c', 64)
    );
    raise exception 'wrong deletion command digest was accepted';
  exception when insufficient_privilege then null; end;
  select * into strict v_first from cloud_private.acknowledge_local_deletion_v3(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a7000000-0000-4000-8000-000000000002'::uuid,
    'deletion-ack-right1', repeat('d', 64),
    (v_deletion ->> 'deletionId')::uuid, v_deletion ->> 'commandSha256', repeat('e', 64)
  );
  select * into strict v_retry from cloud_private.acknowledge_local_deletion_v3(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'a7000000-0000-4000-8000-000000000002'::uuid,
    'deletion-ack-right1', repeat('d', 64),
    (v_deletion ->> 'deletionId')::uuid, v_deletion ->> 'commandSha256', repeat('e', 64)
  );
  if v_first.local_state <> 'acknowledged'
    or v_retry.completed <> v_first.completed then
    raise exception 'deletion acknowledgement replay was not exact';
  end if;
  begin
    perform * from cloud_private.complete_job_delivery_v3(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'a8000000-0000-4000-8000-000000000001'::uuid,
      'delivery-after-delete', repeat('f', 64),
      '70000000-0000-4000-8000-000000000007'::uuid, repeat('a', 64), 1,
      '73000000-0000-4000-8000-000000000007'::uuid, 'chat', repeat('4', 64), 10,
      '{"source":"fixture"}'::jsonb, repeat('5', 64), repeat('6', 64),
      'agng-result-v1', repeat('7', 64)
    );
    raise exception 'delivery crossed the account deletion barrier';
  exception when insufficient_privilege then null; end;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
declare v_deletion_id uuid; v_finalized boolean; v_job_status text; v_active_leases bigint;
begin
  select deletion.id into strict v_deletion_id from cloud_control.deletion_requests deletion
  where deletion.member_id = '20000000-0000-4000-8000-000000000002'::uuid
    and deletion.completed_at is null order by deletion.requested_at desc limit 1;
  update cloud_control.deletion_requests set
    cloud_state = 'complete', storage_state = 'complete', identity_state = 'complete'
  where id = v_deletion_id;
  v_finalized := cloud_private.finalize_deletion_if_ready_v2(v_deletion_id);
  if v_finalized or (select account_status from cloud_control.members
      where id = '20000000-0000-4000-8000-000000000002'::uuid) <> 'deletion_pending' then
    raise exception 'deletion finalizer trusted stale phase flags over live targets';
  end if;
  if exists (select 1 from cloud_control.deletion_requests deletion
      where deletion.id = v_deletion_id
        and (deletion.storage_state <> 'pending' or deletion.identity_state <> 'pending')) then
    raise exception 'deletion finalizer did not repair stale phase flags';
  end if;
  if (select count(*) from cloud_control.job_events event
      where event.job_id = '70000000-0000-4000-8000-000000000007'::uuid
        and event.event_type = 'import_started') <> 1 then
    raise exception 'progress replay duplicated its event';
  end if;
  if (select count(*) from cloud_private.device_nonces nonce
      where nonce.device_id = '90000000-0000-4000-8000-000000000009'::uuid
        and nonce.body_sha256 = repeat('f', 64)
        and nonce.request_sha256 in (repeat('4', 64), repeat('6', 64))) <> 2 then
    raise exception 'fresh signed nonces did not preserve the exact raw-body identity';
  end if;
  select status into v_job_status from cloud_control.jobs
    where id = '71000000-0000-4000-8000-000000000007'::uuid;
  select count(*) into v_active_leases from cloud_private.job_leases lease
    where lease.job_id = '71000000-0000-4000-8000-000000000007'::uuid
      and lease.released_at is null;
  if v_job_status <> 'cancelled' or v_active_leases <> 0 then
    raise exception 'local deletion acknowledgement did not finish cancellation: %, %',
      v_job_status, v_active_leases;
  end if;
  if exists (select 1 from cloud_private.job_attempts attempt
      where attempt.member_id = '20000000-0000-4000-8000-000000000002'::uuid
        and attempt.state in ('claimed','accepted_local')) then
    raise exception 'local deletion acknowledgement left an active job attempt';
  end if;
end
$test$;

rollback;
select 'cloud state-machine hardening passed' as result;
