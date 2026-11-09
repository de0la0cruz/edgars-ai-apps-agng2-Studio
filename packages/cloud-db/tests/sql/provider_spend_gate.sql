\set ON_ERROR_STOP on

begin;
set local role cloud_schema_owner;

update cloud_control.jobs set status = 'cancelled'
where id in (
  '60000000-0000-4000-8000-000000000006'::uuid,
  '70000000-0000-4000-8000-000000000007'::uuid
) and status = 'queued_cloud';
update cloud_control.global_controls set
  intake_state = 'active', provider_spend_paused = false,
  global_provider_concurrency = 2, global_queue_limit = 20
where singleton;
update cloud_control.public_processing_profiles set
  semantic_processing_allowed = true,
  provider_token_limit = 150,
  provider_budget_microusd = 1000000,
  model_policy_id = 'test-policy',
  model_policy_checksum = encode(pg_catalog.sha256(convert_to(
    '{"policyVersion":"agng-model-policy-v1","id":"test-policy","model":"gpt-test","inputMicrousdPerMillionTokens":1250000,"outputMicrousdPerMillionTokens":5000000}',
    'UTF8')), 'hex'),
  model_name = 'gpt-test',
  input_microusd_per_million_tokens = 1250000,
  output_microusd_per_million_tokens = 5000000,
  max_input_tokens = 100,
  max_output_tokens = 50
where id = '30000000-0000-4000-8000-000000000003'::uuid;

-- Provider-capable quota profiles are intentionally seeded draft/provider-zero. This
-- adversarial fixture activates an explicit disposable allowance before assigning it.
update cloud_control.quota_profiles set
  state = 'active',
  max_provider_jobs_per_day = 10,
  provider_token_limit = 1500,
  provider_budget_microusd = 12000000
where id = '00000000-0000-4000-8000-000000000002'::uuid;

insert into cloud_control.members (
  id, account_status, quota_profile_id, privacy_version_accepted,
  terms_version_accepted, policy_accepted_at, approved_at
) values (
  '21000000-0000-4000-8000-000000000003'::uuid, 'active',
  '00000000-0000-4000-8000-000000000002'::uuid,
  'agng-privacy-v1', 'agng-terms-v1', statement_timestamp(), statement_timestamp()
);
insert into cloud_control.member_profiles (member_id, display_name)
values ('21000000-0000-4000-8000-000000000003'::uuid, 'Provider Fixture');
insert into cloud_control.member_settings (member_id)
values ('21000000-0000-4000-8000-000000000003'::uuid);
insert into cloud_private.identity_mappings (member_id, netlify_subject, subject_sha256)
values (
  '21000000-0000-4000-8000-000000000003'::uuid,
  'provider-fixture-subject', repeat('a', 64)
);
insert into cloud_control.uploads (
  id, member_id, storage_object_key, original_display_name,
  declared_media_type, detected_media_type, declared_bytes, actual_bytes,
  sha256, state, retention_expires_at
) values (
  '51000000-0000-4000-8000-000000000005'::uuid,
  '21000000-0000-4000-8000-000000000003'::uuid,
  '21000000-0000-4000-8000-000000000003/provider/source/file',
  'provider.txt', 'text/plain', 'text/plain', 10, 10, repeat('b', 64),
  'ready', statement_timestamp() + interval '3 days'
);
insert into cloud_control.upload_manifests (
  upload_id, member_id, expected_bytes, expected_sha256,
  actual_bytes, actual_sha256, validation_state, validated_at
) values (
  '51000000-0000-4000-8000-000000000005'::uuid,
  '21000000-0000-4000-8000-000000000003'::uuid,
  10, repeat('b', 64), 10, repeat('b', 64), 'valid', statement_timestamp()
);
insert into cloud_control.jobs (
  id, member_id, request_kind, processing_profile_id,
  processing_profile_version, provider_bearing, status, expires_at
) values (
  '81000000-0000-4000-8000-000000000007'::uuid,
  '21000000-0000-4000-8000-000000000003'::uuid,
  'chat', '30000000-0000-4000-8000-000000000003'::uuid,
  1, true, 'queued_cloud', statement_timestamp() + interval '3 days'
);
insert into cloud_private.job_payloads (
  job_id, member_id, request_sha256, payload, purge_after
) values (
  '81000000-0000-4000-8000-000000000007'::uuid,
  '21000000-0000-4000-8000-000000000003'::uuid,
  repeat('c', 64), '{"requestKind":"source_bounded_question"}'::jsonb,
  statement_timestamp() + interval '3 days'
);
insert into cloud_control.job_sources (
  id, job_id, member_id, ordinal, source_kind, upload_id, frozen_revision_sha256
) values (
  '82000000-0000-4000-8000-000000000007'::uuid,
  '81000000-0000-4000-8000-000000000007'::uuid,
  '21000000-0000-4000-8000-000000000003'::uuid,
  1, 'member_upload', '51000000-0000-4000-8000-000000000005'::uuid, repeat('b', 64)
);
insert into cloud_private.idempotency_records (
  member_id, operation, idempotency_key, request_sha256,
  resource_kind, resource_id, expires_at
) values (
  '21000000-0000-4000-8000-000000000003'::uuid,
  'submit_job', 'provider-job-submit-01', repeat('c', 64), 'job',
  '81000000-0000-4000-8000-000000000007'::uuid,
  statement_timestamp() + interval '30 days'
);

reset role;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid,1,
  encode(pg_catalog.sha256(convert_to('provider-context-01-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-01-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-01-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('provider-context-01-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
declare
  v_claim jsonb;
  v_step record;
  v_auth record;
  v_retry record;
  v_policy_checksum text;
begin
  v_claim := cloud_private.claim_mailbox_v2(
    '90000000-0000-4000-8000-000000000009'::uuid, repeat('0', 64), 300, 1
  ) -> 'claimedJob';
  if v_claim ->> 'jobId' <> '81000000-0000-4000-8000-000000000007' then
    raise exception 'provider fixture job was not claimed';
  end if;
  select * into strict v_step from cloud_private.advance_job_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b1000000-0000-4000-8000-000000000001'::uuid,
    'provider-import-0001', repeat('e', 64), 'append_progress', 1,
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    (v_claim #>> '{lease,rowVersion}')::bigint,
    'importing_local', 'provider_import', '{}'::jsonb, repeat('e', 64), null
  );
  select * into strict v_step from cloud_private.advance_job_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b2000000-0000-4000-8000-000000000001'::uuid,
    'provider-accept-0001', repeat('f', 64), 'acknowledge_local_acceptance', null,
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    v_step.row_version, 'accepted_local', 'local_acceptance',
    '{"outcome":"accepted_local"}'::jsonb, repeat('f', 64), repeat('1', 64)
  );
  v_policy_checksum := encode(pg_catalog.sha256(convert_to(
    '{"policyVersion":"agng-model-policy-v1","id":"test-policy","model":"gpt-test","inputMicrousdPerMillionTokens":1250000,"outputMicrousdPerMillionTokens":5000000}',
    'UTF8')), 'hex');
  select * into strict v_auth from cloud_private.authorize_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    '83000000-0000-4000-8000-000000000007'::uuid,
    'provider-auth-replay-01',
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    v_step.row_version, v_claim ->> 'claimEnvelopeSha256',
    '30000000-0000-4000-8000-000000000003'::uuid, 1, repeat('3', 64),
    null, null, null, 'source_bounded_question', 'test-policy', v_policy_checksum,
    100, 50, 150, 375, 60
  );
  select * into strict v_retry from cloud_private.authorize_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    '83000000-0000-4000-8000-000000000007'::uuid,
    'provider-auth-replay-01',
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    v_step.row_version, v_claim ->> 'claimEnvelopeSha256',
    '30000000-0000-4000-8000-000000000003'::uuid, 1, repeat('3', 64),
    null, null, null, 'source_bounded_question', 'test-policy', v_policy_checksum,
    100, 50, 150, 375, 60
  );
  if v_retry.authorization_id <> v_auth.authorization_id
    or v_retry.authorization_sha256 <> v_auth.authorization_sha256 then
    raise exception 'provider authorization replay was not exact';
  end if;
  begin
    perform * from cloud_private.authorize_provider_execution_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      '84000000-0000-4000-8000-000000000007'::uuid,
      'provider-auth-conflict1',
      '81000000-0000-4000-8000-000000000007'::uuid, repeat('9', 64),
      v_step.row_version, v_claim ->> 'claimEnvelopeSha256',
      '30000000-0000-4000-8000-000000000003'::uuid, 1, repeat('3', 64),
      null, null, null, 'source_bounded_question', 'test-policy', v_policy_checksum,
      100, 50, 150, 375, 60
    );
    raise exception 'conflicting concurrent provider authorization was accepted';
  exception when insufficient_privilege or unique_violation then null; end;
  perform pg_catalog.set_config('test.provider_authorization_sha256', v_auth.authorization_sha256, true);
  perform pg_catalog.set_config('test.provider_authorized_row_version', v_step.row_version::text, true);
  perform pg_catalog.set_config('test.provider_policy_checksum', v_policy_checksum, true);
  perform pg_catalog.set_config('test.provider_claim_envelope_sha256', v_claim ->> 'claimEnvelopeSha256', true);
end
$test$;

reset role;
set local role cloud_schema_owner;
update cloud_private.provider_execution_authorizations authz
set expires_at = greatest(
  authz.created_at + interval '1 microsecond',
  clock_timestamp() - interval '1 microsecond'
)
where authz.id = '83000000-0000-4000-8000-000000000007'::uuid;

reset role;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid,1,
  encode(pg_catalog.sha256(convert_to('provider-context-02-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-02-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-02-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('provider-context-02-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
declare
  v_resolution record; v_release record; v_retry record; v_auth record; v_start record;
begin
  select * into strict v_resolution from cloud_private.begin_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b2400000-0000-4000-8000-000000000001'::uuid,
    'provider-expired-start-01', repeat('5', 64),
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    '83000000-0000-4000-8000-000000000007'::uuid,
    pg_catalog.current_setting('test.provider_authorization_sha256'), repeat('4', 64)
  );
  if v_resolution.outcome <> 'expired_unused' or v_resolution.started_at is not null
    or v_resolution.resolved_at is null then
    raise exception 'never-started expired authorization lacked typed resolution';
  end if;
  select * into strict v_release
  from cloud_private.release_unused_provider_authorization_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b2500000-0000-4000-8000-000000000001'::uuid,
    'provider-release-0001', repeat('6', 64),
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    '83000000-0000-4000-8000-000000000007'::uuid,
    pg_catalog.current_setting('test.provider_authorization_sha256'), repeat('7', 64)
  );
  select * into strict v_retry
  from cloud_private.release_unused_provider_authorization_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b2500000-0000-4000-8000-000000000001'::uuid,
    'provider-release-0001', repeat('6', 64),
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    '83000000-0000-4000-8000-000000000007'::uuid,
    pg_catalog.current_setting('test.provider_authorization_sha256'), repeat('7', 64)
  );
  if v_release.outcome <> 'released' or v_retry.outcome <> 'idempotent' then
    raise exception 'expired authorization lacked exact release proof';
  end if;
  select * into strict v_auth from cloud_private.authorize_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    '83100000-0000-4000-8000-000000000007'::uuid,
    'provider-auth-retry-002',
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    pg_catalog.current_setting('test.provider_claim_envelope_sha256'),
    '30000000-0000-4000-8000-000000000003'::uuid, 1, repeat('3', 64),
    null, null, null, 'source_bounded_question', 'test-policy',
    pg_catalog.current_setting('test.provider_policy_checksum'),
    100, 50, 150, 375, 60
  );
  select * into strict v_start from cloud_private.begin_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b2600000-0000-4000-8000-000000000001'::uuid,
    'provider-start-00001', repeat('8', 64),
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    v_auth.authorization_id, v_auth.authorization_sha256, repeat('4', 64)
  );
  select * into strict v_retry from cloud_private.begin_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b2600000-0000-4000-8000-000000000001'::uuid,
    'provider-start-00001', repeat('8', 64),
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    v_auth.authorization_id, v_auth.authorization_sha256, repeat('4', 64)
  );
  if v_start.outcome <> 'started' or v_retry.outcome <> 'idempotent' then
    raise exception 'provider-start marker was not exact';
  end if;
  begin
    perform * from cloud_private.release_unused_provider_authorization_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b2700000-0000-4000-8000-000000000001'::uuid,
      'provider-release-after-start', repeat('9', 64),
      '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
      pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
      v_auth.authorization_id, v_auth.authorization_sha256, repeat('a', 64)
    );
    raise exception 'started provider authorization was released as unused';
  exception when insufficient_privilege then null; end;
  perform pg_catalog.set_config('test.provider_authorization_sha256', v_auth.authorization_sha256, true);
  perform pg_catalog.set_config('test.provider_authorization_id', v_auth.authorization_id::text, true);
end
$test$;

reset role;
set local role cloud_schema_owner;
update cloud_control.global_controls
set provider_spend_paused = true where singleton;

reset role;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid,1,
  encode(pg_catalog.sha256(convert_to('provider-context-03-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-03-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-03-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('provider-context-03-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
declare v_abort record; v_retry record;
begin
  select * into strict v_abort from cloud_private.abort_provider_execution_before_call_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b2800000-0000-4000-8000-000000000001'::uuid,
    'provider-abort-00001', repeat('a', 64),
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    pg_catalog.current_setting('test.provider_authorization_id')::uuid,
    pg_catalog.current_setting('test.provider_authorization_sha256'),
    repeat('4', 64), repeat('b', 64)
  );
  select * into strict v_retry from cloud_private.abort_provider_execution_before_call_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b2800000-0000-4000-8000-000000000001'::uuid,
    'provider-abort-00001', repeat('a', 64),
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    pg_catalog.current_setting('test.provider_authorization_id')::uuid,
    pg_catalog.current_setting('test.provider_authorization_sha256'),
    repeat('4', 64), repeat('b', 64)
  );
  if v_abort.outcome <> 'aborted' or v_retry.outcome <> 'idempotent' then
    raise exception 'pre-call provider abort was not exact and retryable';
  end if;
  begin
    perform * from cloud_private.abort_provider_execution_before_call_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b2800000-0000-4000-8000-000000000001'::uuid,
      'provider-abort-00001', repeat('c', 64),
      '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
      pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
      pg_catalog.current_setting('test.provider_authorization_id')::uuid,
      pg_catalog.current_setting('test.provider_authorization_sha256'),
      repeat('4', 64), repeat('b', 64)
    );
    raise exception 'provider abort body mismatch was accepted';
  exception when unique_violation then null; end;
end
$test$;

reset role;
set local role cloud_schema_owner;
update cloud_control.global_controls
set provider_spend_paused = false where singleton;

reset role;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid,1,
  encode(pg_catalog.sha256(convert_to('provider-context-04-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-04-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-04-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('provider-context-04-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
declare v_auth record; v_start record;
begin
  select * into strict v_auth from cloud_private.authorize_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    '83200000-0000-4000-8000-000000000007'::uuid,
    'provider-auth-final-003',
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    pg_catalog.current_setting('test.provider_claim_envelope_sha256'),
    '30000000-0000-4000-8000-000000000003'::uuid, 1, repeat('3', 64),
    null, null, null, 'source_bounded_question', 'test-policy',
    pg_catalog.current_setting('test.provider_policy_checksum'),
    100, 50, 150, 375, 60
  );
  select * into strict v_start from cloud_private.begin_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b2850000-0000-4000-8000-000000000001'::uuid,
    'provider-start-final1', repeat('d', 64),
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    v_auth.authorization_id, v_auth.authorization_sha256, repeat('e', 64)
  );
  if v_start.outcome <> 'started' then
    raise exception 'final provider execution did not cross start fence';
  end if;
  perform pg_catalog.set_config('test.provider_authorization_sha256', v_auth.authorization_sha256, true);
  perform pg_catalog.set_config('test.provider_authorization_id', v_auth.authorization_id::text, true);
end
$test$;

reset role;
set local role cloud_schema_owner;
update cloud_private.provider_execution_authorizations authz
set expires_at = greatest(
  authz.created_at + interval '1 microsecond',
  clock_timestamp() - interval '1 microsecond'
)
where authz.id = pg_catalog.current_setting('test.provider_authorization_id')::uuid;
update cloud_private.job_leases lease set
  expires_at = greatest(lease.claimed_at + interval '1 microsecond',
    clock_timestamp() - interval '1 microsecond'),
  released_at = clock_timestamp(), release_reason = 'expired_reconciled'
where lease.job_id = '81000000-0000-4000-8000-000000000007'::uuid;

reset role;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid,1,
  encode(pg_catalog.sha256(convert_to('provider-context-05-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-05-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-05-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('provider-context-05-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
declare v_retry record;
begin
  select * into strict v_retry from cloud_private.begin_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b2850000-0000-4000-8000-000000000001'::uuid,
    'provider-start-final1', repeat('d', 64),
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    pg_catalog.current_setting('test.provider_authorization_id')::uuid,
    pg_catalog.current_setting('test.provider_authorization_sha256'), repeat('e', 64)
  );
  if v_retry.outcome <> 'idempotent' or v_retry.started_at is null then
    raise exception 'committed provider start was not recoverable after expiry';
  end if;
end
$test$;

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_member_context(
  '21000000-0000-4000-8000-000000000003'::uuid
);
do $test$
declare v_cancel record;
begin
  select * into strict v_cancel from cloud_private.request_job_cancellation_v2(
    '81000000-0000-4000-8000-000000000007'::uuid,
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    'provider-cancel-00001',
    repeat('2', 64)
  );
  if v_cancel.status <> 'cancel_requested' then
    raise exception 'post-authorization cancellation did not fence delivery';
  end if;
  perform pg_catalog.set_config('test.provider_cancel_row_version', v_cancel.row_version::text, true);
end
$test$;

reset role;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid,1,
  encode(pg_catalog.sha256(convert_to('provider-context-06-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-06-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-06-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('provider-context-06-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
declare v_settlement record; v_retry record; v_mailbox jsonb; v_cancel jsonb;
  v_cancel_id uuid; v_cancel_sha256 text; v_applied boolean; v_replayed boolean;
begin
  v_mailbox := cloud_private.claim_mailbox_v2(
    '90000000-0000-4000-8000-000000000009'::uuid, repeat('1', 64), 300, 1
  );
  select command.value into v_cancel
  from jsonb_array_elements(v_mailbox -> 'ownerCommands') command(value)
  where command.value ->> 'jobId' = '81000000-0000-4000-8000-000000000007'
    and command.value ->> 'commandKind' = 'cancel_local_job';
  if v_cancel is null then
    raise exception 'started provider cancellation command was not durable';
  end if;
  v_cancel_id := (v_cancel ->> 'commandId')::uuid;
  v_cancel_sha256 := v_cancel ->> 'commandSha256';
  begin
    perform cloud_private.acknowledge_local_control_command_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      v_cancel_id, v_cancel_sha256, 'applied', 'cancelled_locally'
    );
    raise exception 'started unsettled provider cancellation was finalized early';
  exception when insufficient_privilege then null; end;
  begin
    perform * from cloud_private.authorize_provider_execution_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      pg_catalog.current_setting('test.provider_authorization_id')::uuid,
      'provider-auth-replay-01',
      '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
      pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
      repeat('0', 64), '30000000-0000-4000-8000-000000000003'::uuid,
      1, repeat('3', 64), null, null, null, 'source_bounded_question',
      'test-policy', pg_catalog.current_setting('test.provider_policy_checksum'),
      100, 50, 150, 375, 60
    );
    raise exception 'cancelled job reissued a provider authorization';
  exception when insufficient_privilege or unique_violation then null; end;
  select * into strict v_settlement from cloud_private.settle_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b2900000-0000-4000-8000-000000000001'::uuid,
    'provider-settle-0001', repeat('b', 64),
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_cancel_row_version')::bigint,
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    pg_catalog.current_setting('test.provider_authorization_id')::uuid,
    pg_catalog.current_setting('test.provider_authorization_sha256'), repeat('e', 64),
    pg_catalog.current_setting('test.provider_policy_checksum'), 100, 50, 150, 375,
    repeat('5', 64)
  );
  select * into strict v_retry from cloud_private.settle_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b2900000-0000-4000-8000-000000000001'::uuid,
    'provider-settle-0001', repeat('b', 64),
    '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
    pg_catalog.current_setting('test.provider_cancel_row_version')::bigint,
    pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
    pg_catalog.current_setting('test.provider_authorization_id')::uuid,
    pg_catalog.current_setting('test.provider_authorization_sha256'), repeat('e', 64),
    pg_catalog.current_setting('test.provider_policy_checksum'), 100, 50, 150, 375,
    repeat('5', 64)
  );
  if v_settlement.outcome <> 'settled' or v_retry.outcome <> 'idempotent'
    or v_settlement.actual_microusd <> 375
    or v_settlement.authoritative_job_status <> 'cancel_requested'
    or v_retry.authoritative_job_status <> v_settlement.authoritative_job_status
    or v_retry.settlement_job_row_version <> v_settlement.settlement_job_row_version then
    raise exception 'provider settlement was not exact, one-use, and cancellation preserving';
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
    raise exception 'provider cancellation acknowledgement replay was not exact';
  end if;
  begin
    perform * from cloud_private.settle_provider_execution_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b2900000-0000-4000-8000-000000000001'::uuid,
      'provider-settle-0001', repeat('c', 64),
      '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
      pg_catalog.current_setting('test.provider_cancel_row_version')::bigint,
      pg_catalog.current_setting('test.provider_authorized_row_version')::bigint,
      pg_catalog.current_setting('test.provider_authorization_id')::uuid,
      pg_catalog.current_setting('test.provider_authorization_sha256'), repeat('e', 64),
      pg_catalog.current_setting('test.provider_policy_checksum'), 100, 50, 150, 375,
      repeat('5', 64)
    );
    raise exception 'provider settlement body mismatch was accepted';
  exception when unique_violation then null; end;
  begin
    perform * from cloud_private.complete_job_delivery_v3(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b3000000-0000-4000-8000-000000000001'::uuid,
      'cancelled-delivery-01', repeat('6', 64),
      '81000000-0000-4000-8000-000000000007'::uuid, repeat('0', 64),
      pg_catalog.current_setting('test.provider_cancel_row_version')::bigint,
      '85000000-0000-4000-8000-000000000007'::uuid, 'chat', repeat('7', 64), 10,
      '{}'::jsonb, repeat('8', 64), repeat('9', 64), 'agng-result-v1', repeat('a', 64)
    );
    raise exception 'cancelled provider result was delivered';
  exception when serialization_failure or insufficient_privilege then null; end;
end
$test$;

-- A lost post-start response is terminalized without guessing usage. Its exact reservation survives
-- a UTC rollover, the global spend gate remains paused, and a signed owner command can book the
-- conservative authorization ceiling exactly once without permitting another provider call.
reset role;
set local role cloud_schema_owner;
insert into cloud_control.jobs (
  id, member_id, request_kind, processing_profile_id,
  processing_profile_version, provider_bearing, status, expires_at
) values (
  '81100000-0000-4000-8000-000000000007'::uuid,
  '21000000-0000-4000-8000-000000000003'::uuid,
  'chat', '30000000-0000-4000-8000-000000000003'::uuid,
  1, true, 'queued_cloud', statement_timestamp() + interval '3 days'
);
insert into cloud_private.job_payloads (
  job_id, member_id, request_sha256, payload, purge_after
) values (
  '81100000-0000-4000-8000-000000000007'::uuid,
  '21000000-0000-4000-8000-000000000003'::uuid,
  repeat('d', 64), '{"requestKind":"source_bounded_question"}'::jsonb,
  statement_timestamp() + interval '3 days'
);
insert into cloud_control.job_sources (
  id, job_id, member_id, ordinal, source_kind, upload_id, frozen_revision_sha256
) values (
  '82100000-0000-4000-8000-000000000007'::uuid,
  '81100000-0000-4000-8000-000000000007'::uuid,
  '21000000-0000-4000-8000-000000000003'::uuid,
  1, 'member_upload', '51000000-0000-4000-8000-000000000005'::uuid, repeat('b', 64)
);
insert into cloud_private.idempotency_records (
  member_id, operation, idempotency_key, request_sha256,
  resource_kind, resource_id, expires_at
) values (
  '21000000-0000-4000-8000-000000000003'::uuid,
  'submit_job', 'provider-uncertain-job-01', repeat('d', 64), 'job',
  '81100000-0000-4000-8000-000000000007'::uuid,
  statement_timestamp() + interval '30 days'
);

reset role;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '90000000-0000-4000-8000-000000000009'::uuid,1,
  encode(pg_catalog.sha256(convert_to('provider-context-07-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-07-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('provider-context-07-signature','UTF8')),'hex'),
  'POST','/bridge/v1/provider-incidents','',
  encode(pg_catalog.sha256(convert_to('provider-context-07-body','UTF8')),'hex'),
  statement_timestamp(),1
);
do $test$
declare
  v_claim jsonb; v_step record; v_auth record; v_start record;
  v_incident record; v_replay record;
begin
  v_claim := cloud_private.claim_mailbox_v2(
    '90000000-0000-4000-8000-000000000009'::uuid, repeat('9', 64), 300, 1
  ) -> 'claimedJob';
  if v_claim ->> 'jobId' <> '81100000-0000-4000-8000-000000000007' then
    raise exception 'provider uncertainty fixture job was not claimed';
  end if;
  select * into strict v_step from cloud_private.advance_job_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b3100000-0000-4000-8000-000000000001'::uuid,
    'uncertain-import-0001', repeat('1', 64), 'append_progress', 1,
    '81100000-0000-4000-8000-000000000007'::uuid, repeat('9', 64),
    (v_claim #>> '{lease,rowVersion}')::bigint,
    'importing_local', 'provider_import', '{}'::jsonb, repeat('1', 64), null
  );
  select * into strict v_step from cloud_private.advance_job_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b3200000-0000-4000-8000-000000000001'::uuid,
    'uncertain-accept-0001', repeat('2', 64), 'acknowledge_local_acceptance', null,
    '81100000-0000-4000-8000-000000000007'::uuid, repeat('9', 64),
    v_step.row_version, 'accepted_local', 'local_acceptance',
    '{"outcome":"accepted_local"}'::jsonb, repeat('2', 64), repeat('3', 64)
  );
  select * into strict v_auth from cloud_private.authorize_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    '83300000-0000-4000-8000-000000000007'::uuid,
    'provider-uncertain-auth-0001',
    '81100000-0000-4000-8000-000000000007'::uuid, repeat('9', 64),
    v_step.row_version, v_claim ->> 'claimEnvelopeSha256',
    '30000000-0000-4000-8000-000000000003'::uuid, 1, repeat('3', 64),
    null, null, null, 'source_bounded_question', 'test-policy',
    pg_catalog.current_setting('test.provider_policy_checksum'),
    100, 50, 150, 375, 60
  );
  select * into strict v_start from cloud_private.begin_provider_execution_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b3300000-0000-4000-8000-000000000001'::uuid,
    'provider-uncertain-start-01', repeat('4', 64),
    '81100000-0000-4000-8000-000000000007'::uuid, repeat('9', 64),
    v_step.row_version, v_auth.authorization_id, v_auth.authorization_sha256, repeat('5', 64)
  );
  select * into strict v_incident from cloud_private.report_provider_execution_uncertain_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b3400000-0000-4000-8000-000000000001'::uuid,
    'provider-uncertain-report-01', repeat('6', 64),
    '81100000-0000-4000-8000-000000000007'::uuid, repeat('9', 64),
    v_step.row_version, v_step.row_version, v_auth.authorization_id,
    v_auth.authorization_sha256, repeat('5', 64),
    'provider_response_lost_after_start', repeat('7', 64)
  );
  select * into strict v_replay from cloud_private.report_provider_execution_uncertain_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b3400000-0000-4000-8000-000000000001'::uuid,
    'provider-uncertain-report-01', repeat('6', 64),
    '81100000-0000-4000-8000-000000000007'::uuid, repeat('9', 64),
    v_step.row_version, v_step.row_version, v_auth.authorization_id,
    v_auth.authorization_sha256, repeat('5', 64),
    'provider_response_lost_after_start', repeat('7', 64)
  );
  if v_incident.outcome <> 'recorded' or v_replay.outcome <> 'idempotent'
    or v_incident.incident_id <> 'b3400000-0000-4000-8000-000000000001'::uuid then
    raise exception 'provider uncertainty report was not exact and replayable';
  end if;
  begin
    perform * from cloud_private.report_provider_execution_uncertain_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b3400000-0000-4000-8000-000000000001'::uuid,
      'provider-uncertain-report-01', repeat('8', 64),
      '81100000-0000-4000-8000-000000000007'::uuid, repeat('9', 64),
      v_step.row_version, v_step.row_version, v_auth.authorization_id,
      v_auth.authorization_sha256, repeat('5', 64),
      'provider_response_lost_after_start', repeat('7', 64)
    );
    raise exception 'provider uncertainty body mismatch was accepted';
  exception when unique_violation then null; end;
  perform pg_catalog.set_config('test.uncertain_auth_id', v_auth.authorization_id::text, true);
  perform pg_catalog.set_config('test.uncertain_job_row_version', v_incident.job_row_version::text, true);
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if not (select controls.provider_spend_paused from cloud_control.global_controls controls
      where controls.singleton)
    or (select job.status from cloud_control.jobs job
      where job.id = '81100000-0000-4000-8000-000000000007'::uuid) <> 'failed_terminal'
    or (select authz.state from cloud_private.provider_execution_authorizations authz
      where authz.id = pg_catalog.current_setting('test.uncertain_auth_id')::uuid) <> 'uncertain'
    or (select guard.state from cloud_private.provider_call_guards guard
      join cloud_private.provider_execution_authorizations authz
        on authz.guard_id = guard.id
      where authz.id = pg_catalog.current_setting('test.uncertain_auth_id')::uuid)
        <> 'uncertain' then
    raise exception 'provider uncertainty did not fail closed';
  end if;
  perform pg_catalog.set_config(
    'test.uncertain_controls_row_version',
    (select controls.row_version::text from cloud_control.global_controls controls
      where controls.singleton), true
  );
end
$test$;

reset role;
set local role cloud_bridge_gateway_runtime;
do $test$
begin
  begin
    perform cloud_private.admin_set_provider_spend_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      pg_catalog.current_setting('test.uncertain_controls_row_version')::bigint,
      false, 'premature_uncertainty_resume', 'provider-uncertain-resume-01', repeat('f', 64)
    );
    raise exception 'provider spend resumed before uncertainty reconciliation';
  exception when object_not_in_prerequisite_state then null; end;
end
$test$;

reset role;
set local role cloud_schema_owner;
update cloud_private.member_quota_counters counter set
  usage_day = usage_day - 1, usage_month = (usage_month - interval '1 month')::date
where counter.member_id = '21000000-0000-4000-8000-000000000003'::uuid;
select cloud_private.rollover_member_quota_counter(
  '21000000-0000-4000-8000-000000000003'::uuid
);
do $test$
begin
  if (select counter.provider_tokens_reserved_day
      from cloud_private.member_quota_counters counter
      where counter.member_id = '21000000-0000-4000-8000-000000000003'::uuid) < 150
    or (select counter.provider_microusd_reserved_month
      from cloud_private.member_quota_counters counter
      where counter.member_id = '21000000-0000-4000-8000-000000000003'::uuid) < 375 then
    raise exception 'UTC rollover discarded an unresolved provider ceiling hold';
  end if;
end
$test$;

reset role;
set local role cloud_bridge_gateway_runtime;
do $test$
declare v_row_version bigint; v_replay bigint;
begin
  select cloud_private.admin_resolve_provider_uncertainty_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b3500000-0000-4000-8000-000000000001'::uuid,
    pg_catalog.current_setting('test.uncertain_auth_id')::uuid,
    '81100000-0000-4000-8000-000000000007'::uuid,
    pg_catalog.current_setting('test.uncertain_job_row_version')::bigint,
    'conservative_maximum', null, null, null, null, repeat('9', 64),
    'owner_provider_reconciliation', 'provider-uncertain-resolve-01', repeat('a', 64)
  ) into strict v_row_version;
  select cloud_private.admin_resolve_provider_uncertainty_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b3500000-0000-4000-8000-000000000001'::uuid,
    pg_catalog.current_setting('test.uncertain_auth_id')::uuid,
    '81100000-0000-4000-8000-000000000007'::uuid,
    pg_catalog.current_setting('test.uncertain_job_row_version')::bigint,
    'conservative_maximum', null, null, null, null, repeat('9', 64),
    'owner_provider_reconciliation', 'provider-uncertain-resolve-01', repeat('a', 64)
  ) into strict v_replay;
  if v_replay <> v_row_version then
    raise exception 'owner provider uncertainty resolution was not exact and fail-closed';
  end if;
  begin
    perform cloud_private.admin_resolve_provider_uncertainty_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b3500000-0000-4000-8000-000000000001'::uuid,
      pg_catalog.current_setting('test.uncertain_auth_id')::uuid,
      '81100000-0000-4000-8000-000000000007'::uuid,
      pg_catalog.current_setting('test.uncertain_job_row_version')::bigint,
      'conservative_maximum', 1, 0, 1, 2, repeat('9', 64),
      'owner_provider_reconciliation', 'provider-uncertain-resolve-01', repeat('a', 64)
    );
    raise exception 'conservative reconciliation fabricated observed usage';
  exception when invalid_parameter_value or insufficient_privilege or unique_violation then null; end;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if (select authz.state from cloud_private.provider_execution_authorizations authz
      where authz.id = pg_catalog.current_setting('test.uncertain_auth_id')::uuid)
      <> 'resolved_uncertain'
    or not (select controls.provider_spend_paused from cloud_control.global_controls controls
      where controls.singleton) then
    raise exception 'owner provider uncertainty resolution did not remain fail-closed';
  end if;
end
$test$;

-- Exact dashboard reconciliation is a separate audited path: only mathematically consistent,
-- in-authorization observations may consume the held reservation, and replay must be exact.
reset role;
set local role cloud_schema_owner;
insert into cloud_control.jobs (
  id, member_id, request_kind, processing_profile_id,
  processing_profile_version, provider_bearing, status, safe_error_code,
  safe_error_message, expires_at
) values (
  '81200000-0000-4000-8000-000000000007'::uuid,
  '21000000-0000-4000-8000-000000000003'::uuid,
  'chat', '30000000-0000-4000-8000-000000000003'::uuid,
  1, true, 'accepted_local', null, null,
  statement_timestamp() + interval '3 days'
);
update cloud_control.jobs job set
  status = 'failed_terminal',
  safe_error_code = 'provider_execution_uncertain',
  safe_error_message = 'Provider execution requires owner reconciliation.'
where job.id = '81200000-0000-4000-8000-000000000007'::uuid;
insert into cloud_private.incident_records (
  id, incident_class, severity, member_id, device_id, safe_code,
  evidence_sha256, state
) values (
  'b3600000-0000-4000-8000-000000000001'::uuid,
  'quota', 'high', '21000000-0000-4000-8000-000000000003'::uuid,
  '90000000-0000-4000-8000-000000000009'::uuid,
  'provider_execution_uncertain', repeat('a',64), 'open'
);
insert into cloud_private.provider_call_guards (
  id, member_id, job_id, idempotency_key, request_sha256,
  estimated_tokens, estimated_microusd, uncertainty_reason,
  uncertainty_evidence_sha256, state, finalized_at
) values (
  '83400000-0000-4000-8000-000000000007'::uuid,
  '21000000-0000-4000-8000-000000000003'::uuid,
  '81200000-0000-4000-8000-000000000007'::uuid,
  'provider-exact-guard-0001', repeat('a',64), 150, 375,
  'provider_usage_missing', repeat('a',64), 'uncertain', statement_timestamp()
);
insert into cloud_private.provider_execution_authorizations (
  id, guard_id, device_id, job_id, member_id, idempotency_key,
  lease_token_sha256, job_row_version, claim_envelope_sha256,
  profile_id, profile_version, profile_checksum,
  request_kind, model_policy_id, model_policy_checksum, model_name,
  input_microusd_per_million_tokens, output_microusd_per_million_tokens,
  maximum_input_tokens, maximum_output_tokens, maximum_total_tokens,
  maximum_microusd, authorization_sha256, state, expires_at,
  provider_request_sha256, provider_started_at, provider_start_operation_id,
  provider_start_idempotency_key, provider_start_body_sha256,
  provider_start_request_sha256, uncertainty_reason, uncertainty_evidence_sha256,
  uncertainty_incident_id, uncertainty_recorded_at, uncertainty_idempotency_key,
  uncertainty_body_sha256, finalized_at
) values (
  '83500000-0000-4000-8000-000000000007'::uuid,
  '83400000-0000-4000-8000-000000000007'::uuid,
  '90000000-0000-4000-8000-000000000009'::uuid,
  '81200000-0000-4000-8000-000000000007'::uuid,
  '21000000-0000-4000-8000-000000000003'::uuid,
  'provider-exact-auth-0001', repeat('8',64),
  (select job.row_version from cloud_control.jobs job
    where job.id = '81200000-0000-4000-8000-000000000007'::uuid),
  repeat('7',64), '30000000-0000-4000-8000-000000000003'::uuid,
  1, repeat('3',64), 'source_bounded_question', 'test-policy',
  pg_catalog.current_setting('test.provider_policy_checksum'), 'gpt-test',
  1250000, 5000000, 100, 50, 150, 375,
  encode(pg_catalog.sha256(convert_to('provider-exact-authorization','UTF8')),'hex'),
  'uncertain', statement_timestamp() + interval '1 hour', repeat('6',64),
  statement_timestamp(), '83600000-0000-4000-8000-000000000007'::uuid,
  'provider-exact-start-0001', repeat('5',64), repeat('4',64),
  'provider_usage_missing', repeat('a',64),
  'b3600000-0000-4000-8000-000000000001'::uuid,
  statement_timestamp(), 'provider-exact-report-0001', repeat('2',64),
  statement_timestamp()
);
update cloud_private.member_quota_counters counter set
  provider_tokens_reserved_day = counter.provider_tokens_reserved_day + 150,
  provider_microusd_reserved_month = counter.provider_microusd_reserved_month + 375
where counter.member_id = '21000000-0000-4000-8000-000000000003'::uuid;
update cloud_private.global_quota_counters counter set
  provider_microusd_reserved = counter.provider_microusd_reserved + 375
where counter.singleton;
select pg_catalog.set_config(
  'test.exact_job_row_version',
  (select job.row_version::text from cloud_control.jobs job
    where job.id = '81200000-0000-4000-8000-000000000007'::uuid), true
);
select pg_catalog.set_config(
  'test.exact_member_reserved_tokens',
  (select counter.provider_tokens_reserved_day::text
    from cloud_private.member_quota_counters counter
    where counter.member_id = '21000000-0000-4000-8000-000000000003'::uuid), true
);
select pg_catalog.set_config(
  'test.exact_member_reserved_microusd',
  (select counter.provider_microusd_reserved_month::text
    from cloud_private.member_quota_counters counter
    where counter.member_id = '21000000-0000-4000-8000-000000000003'::uuid), true
);
select pg_catalog.set_config(
  'test.exact_member_used_tokens',
  (select counter.provider_tokens_used_day::text
    from cloud_private.member_quota_counters counter
    where counter.member_id = '21000000-0000-4000-8000-000000000003'::uuid), true
);
select pg_catalog.set_config(
  'test.exact_member_used_microusd',
  (select counter.provider_microusd_used_month::text
    from cloud_private.member_quota_counters counter
    where counter.member_id = '21000000-0000-4000-8000-000000000003'::uuid), true
);
select pg_catalog.set_config(
  'test.exact_global_reserved_microusd',
  (select counter.provider_microusd_reserved::text
    from cloud_private.global_quota_counters counter where counter.singleton), true
);
select pg_catalog.set_config(
  'test.exact_global_used_microusd',
  (select counter.provider_microusd_used::text
    from cloud_private.global_quota_counters counter where counter.singleton), true
);

reset role;
set local role cloud_bridge_gateway_runtime;
do $test$
declare
  v_expected_version bigint := pg_catalog.current_setting('test.exact_job_row_version')::bigint;
  v_row_version bigint;
  v_replay bigint;
begin
  begin
    perform cloud_private.admin_resolve_provider_uncertainty_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b3700000-0000-4000-8000-000000000001'::uuid,
      '83500000-0000-4000-8000-000000000007'::uuid,
      '81200000-0000-4000-8000-000000000007'::uuid,
      v_expected_version, 'exact_provider_dashboard', 40, 10, 50, 100, 'invalid',
      'owner_provider_reconciliation', 'provider-exact-resolve-0001', repeat('b',64)
    );
    raise exception 'exact dashboard resolution accepted invalid evidence identity';
  exception when invalid_parameter_value then null; end;
  begin
    perform cloud_private.admin_resolve_provider_uncertainty_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b3700000-0000-4000-8000-000000000001'::uuid,
      '83500000-0000-4000-8000-000000000007'::uuid,
      '81200000-0000-4000-8000-000000000007'::uuid,
      v_expected_version + 1, 'exact_provider_dashboard', 40, 10, 50, 100,
      repeat('b',64), 'owner_provider_reconciliation',
      'provider-exact-resolve-0001', repeat('b',64)
    );
    raise exception 'exact dashboard resolution accepted a stale job version';
  exception when serialization_failure then null; end;
  begin
    perform cloud_private.admin_resolve_provider_uncertainty_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b3700000-0000-4000-8000-000000000001'::uuid,
      '83500000-0000-4000-8000-000000000007'::uuid,
      '81200000-0000-4000-8000-000000000007'::uuid,
      v_expected_version, 'exact_provider_dashboard', 40, 10, 50, 99,
      repeat('b',64), 'owner_provider_reconciliation',
      'provider-exact-resolve-0001', repeat('b',64)
    );
    raise exception 'exact dashboard resolution accepted incorrect provider pricing';
  exception when insufficient_privilege then null; end;
  begin
    perform cloud_private.admin_resolve_provider_uncertainty_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b3700000-0000-4000-8000-000000000001'::uuid,
      '83500000-0000-4000-8000-000000000007'::uuid,
      '81200000-0000-4000-8000-000000000007'::uuid,
      v_expected_version, 'exact_provider_dashboard', 101, 0, 101, 127,
      repeat('b',64), 'owner_provider_reconciliation',
      'provider-exact-resolve-0001', repeat('b',64)
    );
    raise exception 'exact dashboard resolution exceeded its authorization ceiling';
  exception when insufficient_privilege then null; end;

  select cloud_private.admin_resolve_provider_uncertainty_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b3700000-0000-4000-8000-000000000001'::uuid,
    '83500000-0000-4000-8000-000000000007'::uuid,
    '81200000-0000-4000-8000-000000000007'::uuid,
    v_expected_version, 'exact_provider_dashboard', 40, 10, 50, 100,
    repeat('b',64), 'owner_provider_reconciliation',
    'provider-exact-resolve-0001', repeat('b',64)
  ) into strict v_row_version;
  if not cloud_private.record_owner_command_evidence_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b3700000-0000-4000-8000-000000000001'::uuid,
    'resolve_provider_uncertainty', 'provider-exact-resolve-0001', repeat('b',64),
    repeat('d',64), repeat('e',64), repeat('f',64),
    'owner_provider_reconciliation', 'applied', v_row_version
  ) then
    raise exception 'exact dashboard owner evidence was not recorded';
  end if;
  select cloud_private.admin_resolve_provider_uncertainty_v2(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b3700000-0000-4000-8000-000000000001'::uuid,
    '83500000-0000-4000-8000-000000000007'::uuid,
    '81200000-0000-4000-8000-000000000007'::uuid,
    v_expected_version, 'exact_provider_dashboard', 40, 10, 50, 100,
    repeat('b',64), 'owner_provider_reconciliation',
    'provider-exact-resolve-0001', repeat('b',64)
  ) into strict v_replay;

  if v_row_version <> v_expected_version or v_replay <> v_row_version then
    raise exception 'exact dashboard reconciliation did not replay its exact row version';
  end if;
  begin
    perform cloud_private.admin_resolve_provider_uncertainty_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b3700000-0000-4000-8000-000000000001'::uuid,
      '83500000-0000-4000-8000-000000000007'::uuid,
      '81200000-0000-4000-8000-000000000007'::uuid,
      v_expected_version, 'exact_provider_dashboard', 40, 10, 50, 100,
      repeat('c',64), 'owner_provider_reconciliation',
      'provider-exact-resolve-0001', repeat('b',64)
    );
    raise exception 'exact dashboard replay accepted changed evidence';
  exception when unique_violation then null; end;
  begin
    perform cloud_private.admin_resolve_provider_uncertainty_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b3700000-0000-4000-8000-000000000001'::uuid,
      '83500000-0000-4000-8000-000000000007'::uuid,
      '81200000-0000-4000-8000-000000000007'::uuid,
      v_expected_version, 'exact_provider_dashboard', 39, 10, 49, 99,
      repeat('b',64), 'owner_provider_reconciliation',
      'provider-exact-resolve-0001', repeat('b',64)
    );
    raise exception 'exact dashboard replay accepted changed usage';
  exception when unique_violation then null; end;
  begin
    perform cloud_private.admin_resolve_provider_uncertainty_v2(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b3700000-0000-4000-8000-000000000001'::uuid,
      '83500000-0000-4000-8000-000000000007'::uuid,
      '81100000-0000-4000-8000-000000000007'::uuid,
      v_expected_version, 'exact_provider_dashboard', 40, 10, 50, 100,
      repeat('b',64), 'owner_provider_reconciliation',
      'provider-exact-resolve-0001', repeat('b',64)
    );
    raise exception 'exact dashboard replay accepted a changed job target';
  exception when insufficient_privilege then null; end;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if not (select controls.provider_spend_paused from cloud_control.global_controls controls
      where controls.singleton)
    or (select job.status from cloud_control.jobs job
      where job.id = '81200000-0000-4000-8000-000000000007'::uuid) <> 'failed_terminal'
    or not exists (
      select 1 from cloud_private.provider_execution_authorizations authz
      where authz.id = '83500000-0000-4000-8000-000000000007'::uuid
        and authz.state = 'resolved_uncertain'
        and authz.uncertainty_resolution_basis = 'exact_provider_dashboard'
        and authz.uncertainty_resolution_evidence_sha256 = repeat('b',64)
        and authz.actual_input_tokens = 40 and authz.actual_output_tokens = 10
        and authz.actual_total_tokens = 50 and authz.actual_microusd = 100
        and authz.uncertainty_resolution_command_id =
          'b3700000-0000-4000-8000-000000000001'::uuid
    ) or not exists (
      select 1 from cloud_private.provider_call_guards guard
      where guard.id = '83400000-0000-4000-8000-000000000007'::uuid
        and guard.state = 'resolved_uncertain'
        and guard.uncertainty_resolution_basis = 'exact_provider_dashboard'
        and guard.actual_tokens = 50 and guard.actual_microusd = 100
    ) or (select counter.provider_tokens_reserved_day
      from cloud_private.member_quota_counters counter
      where counter.member_id = '21000000-0000-4000-8000-000000000003'::uuid)
        <> pg_catalog.current_setting('test.exact_member_reserved_tokens')::bigint - 150
    or (select counter.provider_microusd_reserved_month
      from cloud_private.member_quota_counters counter
      where counter.member_id = '21000000-0000-4000-8000-000000000003'::uuid)
        <> pg_catalog.current_setting('test.exact_member_reserved_microusd')::bigint - 375
    or (select counter.provider_tokens_used_day
      from cloud_private.member_quota_counters counter
      where counter.member_id = '21000000-0000-4000-8000-000000000003'::uuid)
        <> pg_catalog.current_setting('test.exact_member_used_tokens')::bigint + 50
    or (select counter.provider_microusd_used_month
      from cloud_private.member_quota_counters counter
      where counter.member_id = '21000000-0000-4000-8000-000000000003'::uuid)
        <> pg_catalog.current_setting('test.exact_member_used_microusd')::bigint + 100
    or (select counter.provider_microusd_reserved
      from cloud_private.global_quota_counters counter where counter.singleton)
        <> pg_catalog.current_setting('test.exact_global_reserved_microusd')::bigint - 375
    or (select counter.provider_microusd_used
      from cloud_private.global_quota_counters counter where counter.singleton)
        <> pg_catalog.current_setting('test.exact_global_used_microusd')::bigint + 100 then
    raise exception 'exact dashboard reconciliation did not settle its exact bounded accounting';
  end if;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if (select count(*) from cloud_private.provider_execution_authorizations authz
      where authz.job_id = '81000000-0000-4000-8000-000000000007'::uuid) <> 3
    or (select count(*) from cloud_private.provider_execution_authorizations authz
      where authz.job_id = '81000000-0000-4000-8000-000000000007'::uuid
        and authz.state = 'settled') <> 1
    or (select count(*) from cloud_private.provider_execution_authorizations authz
      where authz.job_id = '81000000-0000-4000-8000-000000000007'::uuid
        and authz.state = 'released'
        and authz.release_reason = 'expired_unused') <> 1
    or (select count(*) from cloud_private.provider_execution_authorizations authz
      where authz.job_id = '81000000-0000-4000-8000-000000000007'::uuid
        and authz.state = 'released'
        and authz.release_reason = 'aborted_before_provider_call') <> 1
    or exists (select 1 from cloud_private.delivery_records delivery
      where delivery.job_id = '81000000-0000-4000-8000-000000000007'::uuid)
    or (select job.status from cloud_control.jobs job
      where job.id = '81000000-0000-4000-8000-000000000007'::uuid) <> 'cancelled'
    or exists (select 1 from cloud_private.job_leases lease
      where lease.job_id = '81000000-0000-4000-8000-000000000007'::uuid
        and lease.released_at is null)
    or exists (select 1 from cloud_private.job_attempts attempt
      where attempt.job_id = '81000000-0000-4000-8000-000000000007'::uuid
        and attempt.state in ('claimed','accepted_local')) then
    raise exception 'provider authorization, settlement, or delivery cardinality mismatch';
  end if;
end
$test$;

-- Account deletion must conservatively settle a started-but-unobservable call before data can be
-- removed. A merely authorized call that has already started is never treated as unused.
reset role;
set local role cloud_schema_owner;
insert into cloud_control.members (
  id, account_status, quota_profile_id, privacy_version_accepted,
  terms_version_accepted, policy_accepted_at, approved_at
) values (
  '21300000-0000-4000-8000-000000000003'::uuid, 'active',
  '00000000-0000-4000-8000-000000000002'::uuid,
  'agng-privacy-v1', 'agng-terms-v1', statement_timestamp(), statement_timestamp()
);
insert into cloud_private.member_quota_counters (
  member_id, provider_tokens_reserved_day, provider_microusd_reserved_month
) values (
  '21300000-0000-4000-8000-000000000003'::uuid, 150, 375
);
update cloud_private.global_quota_counters counter set
  provider_microusd_reserved = counter.provider_microusd_reserved + 375
where counter.singleton;
insert into cloud_control.jobs (
  id, member_id, request_kind, processing_profile_id,
  processing_profile_version, provider_bearing, status, safe_error_code,
  safe_error_message, expires_at
) values
  (
    '81300000-0000-4000-8000-000000000007'::uuid,
    '21300000-0000-4000-8000-000000000003'::uuid,
    'chat', '30000000-0000-4000-8000-000000000003'::uuid,
    1, true, 'accepted_local', null, null,
    statement_timestamp() + interval '3 days'
  ),
  (
    '81400000-0000-4000-8000-000000000007'::uuid,
    '21300000-0000-4000-8000-000000000003'::uuid,
    'chat', '30000000-0000-4000-8000-000000000003'::uuid,
    1, true, 'accepted_local', null, null,
    statement_timestamp() + interval '3 days'
  );
update cloud_control.jobs job set
  status = 'failed_terminal',
  safe_error_code = case job.id
    when '81300000-0000-4000-8000-000000000007'::uuid
      then 'provider_execution_uncertain'
    else 'provider_execution_unreconciled'
  end,
  safe_error_message = case job.id
    when '81300000-0000-4000-8000-000000000007'::uuid
      then 'Provider execution requires owner reconciliation.'
    else 'Started provider execution must be reconciled.'
  end
where job.id in (
  '81300000-0000-4000-8000-000000000007'::uuid,
  '81400000-0000-4000-8000-000000000007'::uuid
);
update cloud_control.members member set account_status = 'deletion_pending'
where member.id = '21300000-0000-4000-8000-000000000003'::uuid;
insert into cloud_private.incident_records (
  id, incident_class, severity, member_id, device_id, safe_code,
  evidence_sha256, state
) values (
  'b3800000-0000-4000-8000-000000000001'::uuid,
  'quota', 'high', '21300000-0000-4000-8000-000000000003'::uuid,
  '90000000-0000-4000-8000-000000000009'::uuid,
  'provider_execution_uncertain', repeat('d',64), 'open'
);
insert into cloud_private.provider_call_guards (
  id, member_id, job_id, idempotency_key, request_sha256,
  estimated_tokens, estimated_microusd, uncertainty_reason,
  uncertainty_evidence_sha256, state, finalized_at
) values (
  '84400000-0000-4000-8000-000000000007'::uuid,
  '21300000-0000-4000-8000-000000000003'::uuid,
  '81300000-0000-4000-8000-000000000007'::uuid,
  'provider-delete-uncertain-0001', repeat('d',64), 150, 375,
  'provider_response_lost_after_start', repeat('d',64),
  'uncertain', statement_timestamp()
), (
  '84600000-0000-4000-8000-000000000007'::uuid,
  '21300000-0000-4000-8000-000000000003'::uuid,
  '81400000-0000-4000-8000-000000000007'::uuid,
  'provider-delete-started-0001', repeat('c',64), 10, 25,
  null, null, 'reserved', null
);
insert into cloud_private.provider_execution_authorizations (
  id, guard_id, device_id, job_id, member_id, idempotency_key,
  lease_token_sha256, job_row_version, claim_envelope_sha256,
  profile_id, profile_version, profile_checksum,
  request_kind, model_policy_id, model_policy_checksum, model_name,
  input_microusd_per_million_tokens, output_microusd_per_million_tokens,
  maximum_input_tokens, maximum_output_tokens, maximum_total_tokens,
  maximum_microusd, authorization_sha256, state, expires_at,
  provider_request_sha256, provider_started_at, provider_start_operation_id,
  provider_start_idempotency_key, provider_start_body_sha256,
  provider_start_request_sha256, uncertainty_reason, uncertainty_evidence_sha256,
  uncertainty_incident_id, uncertainty_recorded_at, uncertainty_idempotency_key,
  uncertainty_body_sha256, finalized_at
) values (
  '84500000-0000-4000-8000-000000000007'::uuid,
  '84400000-0000-4000-8000-000000000007'::uuid,
  '90000000-0000-4000-8000-000000000009'::uuid,
  '81300000-0000-4000-8000-000000000007'::uuid,
  '21300000-0000-4000-8000-000000000003'::uuid,
  'provider-delete-uncertain-0001', repeat('5',64),
  (select job.row_version from cloud_control.jobs job
    where job.id = '81300000-0000-4000-8000-000000000007'::uuid),
  repeat('4',64), '30000000-0000-4000-8000-000000000003'::uuid,
  1, repeat('3',64), 'source_bounded_question', 'test-policy',
  pg_catalog.current_setting('test.provider_policy_checksum'), 'gpt-test',
  1250000, 5000000, 100, 50, 150, 375,
  encode(pg_catalog.sha256(convert_to('provider-delete-uncertain-auth','UTF8')),'hex'),
  'uncertain', statement_timestamp() + interval '1 hour', repeat('2',64),
  statement_timestamp(), '84800000-0000-4000-8000-000000000007'::uuid,
  'provider-delete-uncertain-start-0001', repeat('1',64), repeat('2',64),
  'provider_response_lost_after_start', repeat('d',64),
  'b3800000-0000-4000-8000-000000000001'::uuid,
  statement_timestamp(), 'provider-delete-uncertain-report-0001', repeat('0',64),
  statement_timestamp()
), (
  '84700000-0000-4000-8000-000000000007'::uuid,
  '84600000-0000-4000-8000-000000000007'::uuid,
  '90000000-0000-4000-8000-000000000009'::uuid,
  '81400000-0000-4000-8000-000000000007'::uuid,
  '21300000-0000-4000-8000-000000000003'::uuid,
  'provider-delete-started-0001', repeat('7',64),
  (select job.row_version from cloud_control.jobs job
    where job.id = '81400000-0000-4000-8000-000000000007'::uuid),
  repeat('6',64), '30000000-0000-4000-8000-000000000003'::uuid,
  1, repeat('3',64), 'source_bounded_question', 'test-policy',
  pg_catalog.current_setting('test.provider_policy_checksum'), 'gpt-test',
  1250000, 5000000, 5, 5, 10, 25,
  encode(pg_catalog.sha256(convert_to('provider-delete-started-auth','UTF8')),'hex'),
  'authorized', statement_timestamp() + interval '1 hour', repeat('5',64),
  statement_timestamp(), '84900000-0000-4000-8000-000000000007'::uuid,
  'provider-delete-started-call-0001', repeat('4',64), repeat('5',64),
  null, null, null, null, null, null, null
);
insert into cloud_control.deletion_requests (
  id, member_id, request_kind, cloud_state, storage_state,
  identity_state, local_state, tombstone_state, cloud_completed_at
) values (
  'b3900000-0000-4000-8000-000000000001'::uuid,
  '21300000-0000-4000-8000-000000000003'::uuid,
  'account', 'pending', 'complete', 'not_applicable', 'pending', 'created',
  null
);
insert into cloud_private.local_control_commands (
  id, command_kind, member_id, deletion_request_id, command_sha256,
  target_row_version, request_sha256, event_sequence, state,
  leased_device_id, leased_at, expires_at
) values (
  'b3910000-0000-4000-8000-000000000001'::uuid,
  'delete_local_member_data', '21300000-0000-4000-8000-000000000003'::uuid,
  'b3900000-0000-4000-8000-000000000001'::uuid,
  encode(pg_catalog.sha256(convert_to('provider-delete-local-command','UTF8')),'hex'),
  1, repeat('8',64), 1, 'leased',
  '90000000-0000-4000-8000-000000000009'::uuid,
  statement_timestamp(), statement_timestamp() + interval '1 hour'
);

reset role;
set local role cloud_bridge_gateway_runtime;
do $test$
begin
  begin
    perform * from cloud_private.acknowledge_local_deletion_v3(
      '90000000-0000-4000-8000-000000000009'::uuid,
      'b3920000-0000-4000-8000-000000000001'::uuid,
      'provider-delete-started-reject-0001', repeat('9',64),
      'b3900000-0000-4000-8000-000000000001'::uuid,
      encode(pg_catalog.sha256(convert_to('provider-delete-local-command','UTF8')),'hex'),
      repeat('e',64)
    );
    raise exception 'deletion accepted a started authorized provider call';
  exception when insufficient_privilege then null; end;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if (select authz.state from cloud_private.provider_execution_authorizations authz
      where authz.id = '84500000-0000-4000-8000-000000000007'::uuid) <> 'uncertain'
    or (select command.state from cloud_private.local_control_commands command
      where command.id = 'b3910000-0000-4000-8000-000000000001'::uuid) <> 'leased'
    or exists (select 1 from cloud_private.device_operation_receipts receipt
      where receipt.operation_id = 'b3920000-0000-4000-8000-000000000001'::uuid) then
    raise exception 'started-call deletion rejection did not roll back atomically';
  end if;
end
$test$;
delete from cloud_private.provider_execution_authorizations
where id = '84700000-0000-4000-8000-000000000007'::uuid;
delete from cloud_private.provider_call_guards
where id = '84600000-0000-4000-8000-000000000007'::uuid;
select pg_catalog.set_config(
  'test.deletion_member_used_tokens',
  (select counter.provider_tokens_used_day::text
    from cloud_private.member_quota_counters counter
    where counter.member_id = '21300000-0000-4000-8000-000000000003'::uuid), true
);
select pg_catalog.set_config(
  'test.deletion_member_used_microusd',
  (select counter.provider_microusd_used_month::text
    from cloud_private.member_quota_counters counter
    where counter.member_id = '21300000-0000-4000-8000-000000000003'::uuid), true
);
select pg_catalog.set_config(
  'test.deletion_global_reserved',
  (select counter.provider_microusd_reserved::text
    from cloud_private.global_quota_counters counter where counter.singleton), true
);
select pg_catalog.set_config(
  'test.deletion_global_used',
  (select counter.provider_microusd_used::text
    from cloud_private.global_quota_counters counter where counter.singleton), true
);

reset role;
set local role cloud_bridge_gateway_runtime;
do $test$
declare
  v_first record;
  v_replay record;
begin
  select * into strict v_first from cloud_private.acknowledge_local_deletion_v3(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b3930000-0000-4000-8000-000000000001'::uuid,
    'provider-delete-conservative-0001', repeat('a',64),
    'b3900000-0000-4000-8000-000000000001'::uuid,
    encode(pg_catalog.sha256(convert_to('provider-delete-local-command','UTF8')),'hex'),
    repeat('e',64)
  );
  select * into strict v_replay from cloud_private.acknowledge_local_deletion_v3(
    '90000000-0000-4000-8000-000000000009'::uuid,
    'b3930000-0000-4000-8000-000000000001'::uuid,
    'provider-delete-conservative-0001', repeat('a',64),
    'b3900000-0000-4000-8000-000000000001'::uuid,
    encode(pg_catalog.sha256(convert_to('provider-delete-local-command','UTF8')),'hex'),
    repeat('e',64)
  );
  if to_jsonb(v_first) <> to_jsonb(v_replay)
    or v_first.completed or v_first.local_state <> 'acknowledged' then
    raise exception 'deletion uncertainty acknowledgement did not replay exactly';
  end if;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if not (select controls.provider_spend_paused from cloud_control.global_controls controls
      where controls.singleton) then
    raise exception 'deletion reconciliation relaxed the global provider pause';
  end if;
  if not exists (
      select 1 from cloud_private.provider_execution_authorizations authz
      where authz.id = '84500000-0000-4000-8000-000000000007'::uuid
        and authz.state = 'resolved_uncertain'
        and authz.uncertainty_resolution_basis = 'conservative_deletion_maximum'
        and authz.uncertainty_resolution_evidence_sha256 = repeat('e',64)
        and authz.actual_input_tokens = authz.maximum_input_tokens
        and authz.actual_output_tokens = authz.maximum_output_tokens
        and authz.actual_total_tokens = authz.maximum_total_tokens
        and authz.actual_microusd = authz.maximum_microusd
        and authz.uncertainty_resolution_command_id is null
        and authz.uncertainty_resolution_command_sha256 is null
    ) then
    raise exception 'deletion authorization did not record conservative ceiling accounting';
  end if;
  if not exists (
      select 1 from cloud_private.provider_call_guards guard
      where guard.id = '84400000-0000-4000-8000-000000000007'::uuid
        and guard.state = 'resolved_uncertain'
        and guard.uncertainty_resolution_basis = 'conservative_deletion_maximum'
        and guard.actual_tokens = 150 and guard.actual_microusd = 375
    ) then
    raise exception 'deletion provider guard did not record conservative ceiling accounting';
  end if;
  if (select incident.state from cloud_private.incident_records incident
      where incident.id = 'b3800000-0000-4000-8000-000000000001'::uuid) <> 'resolved' then
    raise exception 'deletion uncertainty incident did not resolve';
  end if;
  if (select counter.provider_tokens_reserved_day
      from cloud_private.member_quota_counters counter
      where counter.member_id = '21300000-0000-4000-8000-000000000003'::uuid) <> 0
    or (select counter.provider_microusd_reserved_month
      from cloud_private.member_quota_counters counter
      where counter.member_id = '21300000-0000-4000-8000-000000000003'::uuid) <> 0
    or (select counter.provider_tokens_used_day
      from cloud_private.member_quota_counters counter
      where counter.member_id = '21300000-0000-4000-8000-000000000003'::uuid)
        <> pg_catalog.current_setting('test.deletion_member_used_tokens')::bigint + 150
    or (select counter.provider_microusd_used_month
      from cloud_private.member_quota_counters counter
      where counter.member_id = '21300000-0000-4000-8000-000000000003'::uuid)
        <> pg_catalog.current_setting('test.deletion_member_used_microusd')::bigint + 375
    or (select counter.provider_microusd_reserved
      from cloud_private.global_quota_counters counter where counter.singleton)
        <> pg_catalog.current_setting('test.deletion_global_reserved')::bigint - 375
    or (select counter.provider_microusd_used
      from cloud_private.global_quota_counters counter where counter.singleton)
        <> pg_catalog.current_setting('test.deletion_global_used')::bigint + 375 then
    raise exception 'deletion conservative accounting counters did not settle exactly once';
  end if;
  if (select command.state from cloud_private.local_control_commands command
      where command.id = 'b3910000-0000-4000-8000-000000000001'::uuid) <> 'acknowledged'
    or (select deletion.local_state from cloud_control.deletion_requests deletion
      where deletion.id = 'b3900000-0000-4000-8000-000000000001'::uuid) <> 'acknowledged'
    or (select member.account_status from cloud_control.members member
      where member.id = '21300000-0000-4000-8000-000000000003'::uuid) <> 'deletion_pending'
    or (select job.status from cloud_control.jobs job
      where job.id = '81300000-0000-4000-8000-000000000007'::uuid) <> 'failed_terminal' then
    raise exception 'pending deletion state machine did not retain reconciled evidence';
  end if;
end
$test$;

select pg_catalog.set_config(
  'test.deletion_settled_global_reserved',
  (select counter.provider_microusd_reserved::text
    from cloud_private.global_quota_counters counter where counter.singleton), true
);
select pg_catalog.set_config(
  'test.deletion_settled_global_used',
  (select counter.provider_microusd_used::text
    from cloud_private.global_quota_counters counter where counter.singleton), true
);
update cloud_control.deletion_requests deletion set
  cloud_state = 'complete', cloud_completed_at = statement_timestamp()
where deletion.id = 'b3900000-0000-4000-8000-000000000001'::uuid;

do $test$
begin
  if not cloud_private.finalize_deletion_if_ready_v2(
    'b3900000-0000-4000-8000-000000000001'::uuid
  ) then
    raise exception 'completed cloud deletion did not finalize';
  end if;
  if exists (
      select 1 from cloud_private.provider_execution_authorizations authz
      where authz.member_id = '21300000-0000-4000-8000-000000000003'::uuid
    )
    or exists (
      select 1 from cloud_private.provider_call_guards guard
      where guard.member_id = '21300000-0000-4000-8000-000000000003'::uuid
    )
    or exists (
      select 1 from cloud_private.incident_records incident
      where incident.member_id = '21300000-0000-4000-8000-000000000003'::uuid
    )
    or exists (
      select 1 from cloud_private.member_quota_counters counter
      where counter.member_id = '21300000-0000-4000-8000-000000000003'::uuid
    )
    or exists (
      select 1 from cloud_private.local_control_commands command
      where command.member_id = '21300000-0000-4000-8000-000000000003'::uuid
    )
    or exists (
      select 1 from cloud_control.jobs job
      where job.member_id = '21300000-0000-4000-8000-000000000003'::uuid
    ) then
    raise exception 'completed deletion retained minimized member execution state';
  end if;
  if (select member.account_status from cloud_control.members member
      where member.id = '21300000-0000-4000-8000-000000000003'::uuid) <> 'deleted'
    or (select deletion.completed_at is null
      from cloud_control.deletion_requests deletion
      where deletion.id = 'b3900000-0000-4000-8000-000000000001'::uuid)
    or (select deletion.tombstone_state from cloud_control.deletion_requests deletion
      where deletion.id = 'b3900000-0000-4000-8000-000000000001'::uuid) <> 'reconciled' then
    raise exception 'completed deletion did not preserve its pseudonymous completion record';
  end if;
  if not exists (
      select 1 from cloud_private.device_operation_receipts receipt
      where receipt.operation_id = 'b3930000-0000-4000-8000-000000000001'::uuid
        and receipt.operation = 'acknowledge_deletion'
        and receipt.resource_id = 'b3900000-0000-4000-8000-000000000001'::uuid
        and receipt.canonical_response = jsonb_build_object(
          'deletionRequestId', 'b3900000-0000-4000-8000-000000000001'::uuid,
          'localState', 'acknowledged', 'completed', false
        )
        and receipt.completed_at is not null
    ) then
    raise exception 'completed deletion lost its bounded exact-replay receipt';
  end if;
  if (select counter.provider_microusd_reserved
      from cloud_private.global_quota_counters counter where counter.singleton)
        <> pg_catalog.current_setting('test.deletion_settled_global_reserved')::bigint
    or (select counter.provider_microusd_used
      from cloud_private.global_quota_counters counter where counter.singleton)
        <> pg_catalog.current_setting('test.deletion_settled_global_used')::bigint then
    raise exception 'completed deletion changed already-settled global provider accounting';
  end if;
end
$test$;

rollback;
select 'cloud provider spend gate passed' as result;
