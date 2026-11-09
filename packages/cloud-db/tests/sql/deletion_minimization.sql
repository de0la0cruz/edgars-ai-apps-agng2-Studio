\set ON_ERROR_STOP on

begin;
set local role cloud_schema_owner;

update cloud_control.global_controls set intake_state = 'active', global_queue_limit = 20
where singleton;

insert into cloud_control.public_processing_profiles (
  id, family_id, version, opaque_name, checksum, state,
  allowed_request_kinds, retrieval_limit, output_character_limit,
  citation_excerpt_limit, ontology_checksum, terminology_checksum,
  reading_protocol_checksum, system_prompt_checksum, effective_at
) values (
  'd1000000-0000-4000-8000-000000000001'::uuid,
  'd1000000-0000-4000-8000-000000000002'::uuid,
  1, 'Deletion minimization fixture', repeat('1',64), 'published',
  array['chat']::text[], 4, 4000, 400,
  repeat('2',64), repeat('3',64), repeat('4',64), repeat('5',64),
  statement_timestamp()
);

insert into cloud_control.members (
  id, account_status, quota_profile_id, privacy_version_accepted,
  terms_version_accepted, policy_accepted_at, approved_at
) values (
  'd2000000-0000-4000-8000-000000000001'::uuid, 'active',
  '00000000-0000-4000-8000-000000000001'::uuid,
  'privacy-deletion-fixture', 'terms-deletion-fixture',
  statement_timestamp(), statement_timestamp()
);
insert into cloud_control.member_profiles (
  member_id, display_name, locale, timezone, accessibility_preferences
) values (
  'd2000000-0000-4000-8000-000000000001'::uuid,
  'Personally identifying display name', 'es-US', 'America/Detroit',
  '{"screenReader":true}'::jsonb
);
insert into cloud_control.member_settings (
  member_id, conversation_projection_enabled, memory_enabled, preferences
) values (
  'd2000000-0000-4000-8000-000000000001'::uuid,
  true, true, '{"privateSetting":"remove-me"}'::jsonb
);
insert into cloud_control.members (id, account_status, quota_profile_id) values (
  'e2000000-0000-4000-8000-000000000002'::uuid,
  'active', '00000000-0000-4000-8000-000000000001'::uuid
);
insert into cloud_private.member_quota_counters (
  member_id, active_jobs, concurrent_ai_jobs,
  provider_microusd_reserved_month, provider_microusd_used_month
) values
  ('d2000000-0000-4000-8000-000000000001'::uuid, 1, 1, 100, 25),
  ('e2000000-0000-4000-8000-000000000002'::uuid, 3, 2, 200, 50);
update cloud_private.global_quota_counters global_counter set
  active_jobs=4, concurrent_provider_jobs=3,
  provider_microusd_reserved=300, provider_microusd_used=999
where global_counter.singleton;
insert into cloud_control.members (id, account_status, quota_profile_id) values (
  'e2000000-0000-4000-8000-000000000003'::uuid,
  'active', '00000000-0000-4000-8000-000000000001'::uuid
);
insert into cloud_control.member_profiles (member_id) values (
  'e2000000-0000-4000-8000-000000000003'::uuid
);
insert into cloud_control.member_settings (member_id) values (
  'e2000000-0000-4000-8000-000000000003'::uuid
);
insert into cloud_private.identity_mappings (
  id, member_id, netlify_subject, subject_sha256
) values (
  'e3000000-0000-4000-8000-000000000003'::uuid,
  'e2000000-0000-4000-8000-000000000003'::uuid,
  'owner-deletion-replay-subject',
  encode(pg_catalog.sha256(convert_to('owner-deletion-replay-subject','UTF8')),'hex')
);
insert into cloud_private.identity_mappings (
  id, member_id, netlify_subject, subject_sha256
) values (
  'd3000000-0000-4000-8000-000000000001'::uuid,
  'd2000000-0000-4000-8000-000000000001'::uuid,
  'deleted-netlify-identity-subject',
  encode(pg_catalog.sha256(convert_to('deleted-netlify-identity-subject','UTF8')),'hex')
);
insert into cloud_control.uploads (
  id, member_id, storage_object_key, original_display_name,
  declared_media_type, detected_media_type, declared_bytes, actual_bytes,
  sha256, state, retention_expires_at, imported_at
) values (
  'd4000000-0000-4000-8000-000000000001'::uuid,
  'd2000000-0000-4000-8000-000000000001'::uuid,
  'd2000000-0000-4000-8000-000000000001/private/deletion-source.txt',
  'identifying-filename.txt', 'text/plain', 'text/plain', 18, 18,
  repeat('6',64), 'imported', statement_timestamp() + interval '30 days',
  statement_timestamp()
);
insert into cloud_control.upload_manifests (
  upload_id, member_id, expected_sha256, expected_bytes,
  actual_sha256, actual_bytes, validation_state, validated_at
) values (
  'd4000000-0000-4000-8000-000000000001'::uuid,
  'd2000000-0000-4000-8000-000000000001'::uuid,
  repeat('6',64), 18, repeat('6',64), 18, 'valid', statement_timestamp()
);
insert into cloud_control.jobs (
  id, member_id, request_kind, processing_profile_id,
  processing_profile_version, provider_bearing, status, expires_at,
  completed_at
) values (
  'd5000000-0000-4000-8000-000000000001'::uuid,
  'd2000000-0000-4000-8000-000000000001'::uuid,
  'chat', 'd1000000-0000-4000-8000-000000000001'::uuid,
  1, false, 'completed', statement_timestamp() + interval '30 days',
  statement_timestamp()
);
insert into cloud_private.job_payloads (
  job_id, member_id, request_sha256, payload, purge_after
) values (
  'd5000000-0000-4000-8000-000000000001'::uuid,
  'd2000000-0000-4000-8000-000000000001'::uuid,
  repeat('7',64), '{"requestText":"private prompt that must be removed"}'::jsonb,
  statement_timestamp() + interval '30 days'
);
insert into cloud_control.job_sources (
  id, job_id, member_id, ordinal, source_kind, upload_id,
  frozen_revision_sha256
) values (
  'd6000000-0000-4000-8000-000000000001'::uuid,
  'd5000000-0000-4000-8000-000000000001'::uuid,
  'd2000000-0000-4000-8000-000000000001'::uuid,
  1, 'member_upload', 'd4000000-0000-4000-8000-000000000001'::uuid,
  repeat('8',64)
);
insert into cloud_control.job_events (
  job_id, member_id, sequence, event_type, safe_stage, safe_payload
) values (
  'd5000000-0000-4000-8000-000000000001'::uuid,
  'd2000000-0000-4000-8000-000000000001'::uuid,
  1, 'fixture_completed', 'completed', '{"derived":"remove-me"}'::jsonb
);
insert into cloud_control.artifacts (
  id, member_id, job_id, artifact_type, storage_object_key,
  sha256, byte_count, provenance_summary, state, retention_expires_at
) values (
  'd7000000-0000-4000-8000-000000000001'::uuid,
  'd2000000-0000-4000-8000-000000000001'::uuid,
  'd5000000-0000-4000-8000-000000000001'::uuid,
  'chat',
  'd2000000-0000-4000-8000-000000000001/private/deletion-result.md',
  repeat('9',64), 32,
  '{"detailVersion":"agng-member-artifact-detail-v1","displayName":"Private result","citations":[],"provenance":{"private":"remove-me"}}'::jsonb,
  'available', statement_timestamp() + interval '30 days'
);
insert into cloud_control.memory_index (
  id, member_id, artifact_id, label, projection_sha256
) values (
  'd8000000-0000-4000-8000-000000000001'::uuid,
  'd2000000-0000-4000-8000-000000000001'::uuid,
  'd7000000-0000-4000-8000-000000000001'::uuid,
  'Private saved memory', repeat('a',64)
);
insert into cloud_private.moderation_cases (
  member_id, target_kind, target_id, reason_code, safe_note
) values (
  'd2000000-0000-4000-8000-000000000001'::uuid,
  'artifact', 'd7000000-0000-4000-8000-000000000001'::uuid,
  'fixture_review', 'member-derived note to remove'
);
insert into cloud_private.incident_records (
  incident_class, severity, member_id, safe_code, evidence_sha256
) values (
  'deletion', 'low', 'd2000000-0000-4000-8000-000000000001'::uuid,
  'fixture_incident', repeat('b',64)
);

insert into cloud_private.bridge_devices (
  id, public_key, public_key_sha256, protocol_major, protocol_minor,
  build_identity, status, paired_at
) values (
  'd9000000-0000-4000-8000-000000000001'::uuid,
  decode(repeat('42',32),'hex'), repeat('c',64), 1, 0,
  'deletion-minimization-fixture', 'active', statement_timestamp()
);
insert into cloud_private.device_key_versions (
  device_id, key_version, public_key, public_key_sha256, state
) values (
  'd9000000-0000-4000-8000-000000000001'::uuid, 1,
  decode(repeat('42',32),'hex'), repeat('c',64), 'active'
);
insert into cloud_private.egress_delivery_preparations (
  delivery_id, job_id, member_id, device_id, operation_id, idempotency_key,
  request_body_sha256, lease_token_sha256, expected_job_row_version,
  artifact_type, storage_object_key, content_type, result_sha256, result_bytes,
  provenance_summary, acceptance_evidence_sha256, delivery_evidence_sha256,
  safe_projection_version, safe_projection_sha256, state, inspection_sha256,
  artifact_id, artifact_row_version, write_not_after, finalized_at
) values (
  'd7000000-0000-4000-8000-000000000001'::uuid,
  'd5000000-0000-4000-8000-000000000001'::uuid,
  'd2000000-0000-4000-8000-000000000001'::uuid,
  'd9000000-0000-4000-8000-000000000001'::uuid,
  'db000000-0000-4000-8000-000000000001'::uuid,
  'deletion-egress-fixture-0001', repeat('1',64), repeat('2',64), 1,
  'chat', 'd2000000-0000-4000-8000-000000000001/private/deletion-result.md',
  'text/markdown', repeat('9',64), 32, '{}'::jsonb, repeat('3',64), repeat('4',64),
  'agng-result-v1', repeat('5',64), 'finalized', repeat('6',64),
  'd7000000-0000-4000-8000-000000000001'::uuid, 1,
  statement_timestamp() + interval '10 minutes', statement_timestamp()
);
insert into cloud_private.owner_member_operation_receipts_v2 (
  device_id, operation, idempotency_key, command_sha256, member_id,
  expected_row_version, target_sha256, reason_code, canonical_response, completed_at
) values (
  'd9000000-0000-4000-8000-000000000001'::uuid,
  'set_member_status', 'deletion-owner-receipt-0001', repeat('7',64),
  'd2000000-0000-4000-8000-000000000001'::uuid, 1, repeat('8',64),
  'fixture_owner_action', '{"rowVersion":2}'::jsonb, statement_timestamp()
);
insert into cloud_private.owner_command_evidence_v2 (
  command_id, device_id, command_kind, idempotency_key, command_sha256,
  actor_evidence_sha256, expected_before_sha256, intended_after_sha256,
  reason_code, outcome, resulting_row_version
) values (
  'dc000000-0000-4000-8000-000000000001'::uuid,
  'd9000000-0000-4000-8000-000000000001'::uuid,
  'set_member_status', 'deletion-evidence-fixture-0001', repeat('7',64),
  repeat('9',64), repeat('a',64), repeat('b',64),
  'fixture_owner_action', 'applied', 2
);

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_member_context(
  'd2000000-0000-4000-8000-000000000001'::uuid
);
select to_jsonb(request.*)::text as response_json
from cloud_private.request_account_deletion(
  'delete-minimize-fixture-0001', repeat('d',64)
) request
\gset member_delete_response_
select set_config('test.member_delete_response', :'member_delete_response_response_json', true);

reset role;
set local role cloud_schema_owner;
select deletion.id as deletion_id
from cloud_control.deletion_requests deletion
where deletion.member_id = 'd2000000-0000-4000-8000-000000000001'::uuid
  and deletion.request_kind = 'account'
order by deletion.requested_at desc limit 1
\gset deletion_
select set_config('test.deletion_id', :'deletion_deletion_id', true);

do $test$
begin
  if (select account_status from cloud_control.members
      where id = 'd2000000-0000-4000-8000-000000000001'::uuid)
      <> 'deletion_pending' then
    raise exception 'account access was not blocked synchronously';
  end if;
  if exists (select 1 from cloud_private.job_payloads payload
      where payload.member_id = 'd2000000-0000-4000-8000-000000000001'::uuid)
    or exists (select 1 from cloud_control.uploads upload
      where upload.member_id = 'd2000000-0000-4000-8000-000000000001'::uuid
        and upload.original_display_name <> 'deleted-upload') then
    raise exception 'initial deletion did not immediately scrub content or filename PII';
  end if;
end
$test$;

reset role;
set local role cloud_deletion_maintenance_runtime;
select claim.claim_id
from cloud_private.claim_deletion_maintenance_v2(repeat('0',64),120) claim
\gset failed_identity_
select set_config('test.failed_identity_claim_id', :'failed_identity_claim_id', true);
select to_jsonb(failure.*)::text as response_json
from cloud_private.fail_deletion_maintenance_v2(
  :'failed_identity_claim_id'::uuid, repeat('0',64), 'identity_retry_fixture'
) failure
\gset failed_identity_response_
select set_config(
  'test.failed_identity_response', :'failed_identity_response_response_json', true
);

select claim.claim_id, claim.phase, claim.immutable_identity_subject
from cloud_private.claim_deletion_maintenance_v2(repeat('1',64),120) claim
\gset identity_
select set_config('test.identity_phase', :'identity_phase', true);
do $test$
begin
  if current_setting('test.identity_phase') <> 'identity_mapping' then
    raise exception 'deletion maintenance did not claim identity first';
  end if;
end
$test$;
select * from cloud_private.acknowledge_deletion_maintenance_v2(
  :'identity_claim_id'::uuid, repeat('1',64), 'applied', 'identity_deleted'
);

select claim.claim_id, claim.phase, claim.opaque_object_key
from cloud_private.claim_deletion_maintenance_v2(repeat('2',64),120) claim
\gset ingress_
select set_config('test.ingress_phase', :'ingress_phase', true);
do $test$
begin
  if current_setting('test.ingress_phase') <> 'ingress_storage' then
    raise exception 'deletion maintenance did not claim ingress after identity';
  end if;
end
$test$;
select * from cloud_private.acknowledge_deletion_maintenance_v2(
  :'ingress_claim_id'::uuid, repeat('2',64), 'applied', 'storage_deleted'
);

-- A still-live signed egress write capability must keep deletion from claiming or completing the
-- object; otherwise a provider could recreate it after an early delete.
do $test$
begin
  if exists (
    select 1 from cloud_private.claim_deletion_maintenance_v2(repeat('3',64),120)
  ) then
    raise exception 'egress deletion bypassed a live provider write barrier';
  end if;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if (select storage_state from cloud_control.deletion_requests
      where id = current_setting('test.deletion_id')::uuid) = 'complete' then
    raise exception 'deletion completed while an egress write capability was live';
  end if;
end
$test$;

update cloud_private.egress_delivery_preparations preparation set
  prepared_at = statement_timestamp() - interval '10 minutes',
  write_not_after = statement_timestamp() - interval '6 minutes'
where preparation.delivery_id = 'd7000000-0000-4000-8000-000000000001'::uuid;

reset role;
set local role cloud_deletion_maintenance_runtime;
select claim.claim_id, claim.phase, claim.opaque_object_key
from cloud_private.claim_deletion_maintenance_v2(repeat('3',64),120) claim
\gset egress_
select set_config('test.egress_claim_id', :'egress_claim_id', true);
select set_config('test.egress_phase', :'egress_phase', true);
do $test$
begin
  if current_setting('test.egress_phase') <> 'egress_storage' then
    raise exception 'deletion maintenance did not claim egress after ingress';
  end if;
end
$test$;
select to_jsonb(acknowledgement.*)::text as response_json
from cloud_private.acknowledge_deletion_maintenance_v2(
  :'egress_claim_id'::uuid, repeat('3',64), 'applied', 'storage_deleted'
) acknowledgement
\gset egress_ack_response_
select set_config('test.egress_ack_response', :'egress_ack_response_response_json', true);

-- A lost response can replay after the exact target has been minimized away.
do $test$
declare v_replay record;
begin
  select * into strict v_replay from cloud_private.acknowledge_deletion_maintenance_v2(
    current_setting('test.egress_claim_id')::uuid,
    repeat('3',64), 'applied', 'storage_deleted'
  );
  if to_jsonb(v_replay) <> current_setting('test.egress_ack_response')::jsonb then
    raise exception 'minimized maintenance claim did not replay byte-for-field exactly';
  end if;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
declare v_member cloud_control.members%rowtype;
begin
  select member.* into strict v_member from cloud_control.members member
  where member.id = 'd2000000-0000-4000-8000-000000000001'::uuid;
  if v_member.account_status <> 'deletion_pending'
    or v_member.quota_profile_id is not null
    or v_member.privacy_version_accepted is not null
    or v_member.terms_version_accepted is not null
    or v_member.policy_accepted_at is not null
    or v_member.approved_at is not null
    or v_member.suspended_at is not null then
    raise exception 'pending-local member anchor was not pseudonymized';
  end if;
  if exists (select 1 from cloud_private.identity_mappings identity
      where identity.member_id = v_member.id)
    or exists (select 1 from cloud_control.member_profiles profile
      where profile.member_id = v_member.id)
    or exists (select 1 from cloud_control.member_settings settings
      where settings.member_id = v_member.id)
    or exists (select 1 from cloud_control.uploads upload
      where upload.member_id = v_member.id)
    or exists (select 1 from cloud_control.jobs job where job.member_id = v_member.id)
    or exists (select 1 from cloud_control.job_sources source where source.member_id = v_member.id)
    or exists (select 1 from cloud_control.job_events event where event.member_id = v_member.id)
    or exists (select 1 from cloud_control.artifacts artifact where artifact.member_id = v_member.id)
    or exists (select 1 from cloud_control.memory_index memory where memory.member_id = v_member.id)
    or exists (select 1 from cloud_private.job_payloads payload where payload.member_id = v_member.id)
    or exists (select 1 from cloud_private.quota_ledger ledger where ledger.member_id = v_member.id)
    or exists (select 1 from cloud_private.member_quota_counters counter where counter.member_id = v_member.id)
    or exists (select 1 from cloud_private.moderation_cases moderation where moderation.member_id = v_member.id)
    or exists (select 1 from cloud_private.incident_records incident where incident.member_id = v_member.id)
    or exists (select 1 from cloud_private.owner_member_operation_receipts_v2 receipt
      where receipt.member_id = v_member.id)
    or exists (select 1 from cloud_private.owner_command_evidence_v2 evidence
      where evidence.command_id = 'dc000000-0000-4000-8000-000000000001'::uuid) then
    raise exception 'pending-local retained member content or attributable metadata';
  end if;
  if exists (
    select 1 from cloud_private.egress_delivery_preparations preparation
    where preparation.member_id = v_member.id and (
      preparation.state <> 'deleted'
      or preparation.deleted_at is null
      or preparation.deleted_at < preparation.write_not_after + interval '5 minutes'
    )
  ) then
    raise exception 'egress deletion did not complete after the write barrier';
  end if;
  if exists (select 1 from cloud_private.member_quota_counters counter
      where counter.member_id = v_member.id)
    or not exists (
      select 1 from cloud_private.member_quota_counters counter
      where counter.member_id = 'e2000000-0000-4000-8000-000000000002'::uuid
        and counter.active_jobs = 3 and counter.concurrent_ai_jobs = 2
        and counter.provider_microusd_reserved_month = 200
        and counter.provider_microusd_used_month = 50
    )
    or not exists (
      select 1 from cloud_private.global_quota_counters global_counter
      where global_counter.singleton and global_counter.active_jobs = 3
        and global_counter.concurrent_provider_jobs = 2
        and global_counter.provider_microusd_reserved = 200
        and global_counter.provider_microusd_used = 999
    ) then
    raise exception 'deletion corrupted another tenant or aggregate quota counters';
  end if;
  if (select count(*) from cloud_private.deletion_maintenance_claims claim
      where claim.deletion_request_id = current_setting('test.deletion_id')::uuid) <> 4
    or exists (select 1 from cloud_private.deletion_maintenance_claims claim
      where claim.deletion_request_id = current_setting('test.deletion_id')::uuid
        and (claim.object_key is not null or claim.identity_mapping_id is not null
          or claim.minimized_at is null or claim.replay_expires_at is null
          or claim.canonical_response is null)) then
    raise exception 'terminal maintenance claims retained a raw target';
  end if;
  if (select count(*) from cloud_private.audit_events audit
      where audit.member_id = v_member.id) <> 1
    or not exists (select 1 from cloud_private.audit_events audit
      where audit.member_id = v_member.id
        and audit.action = 'account_deletion_minimized'
        and audit.request_sha256 is null
        and audit.safe_details ->> 'phase' = 'pending_local') then
    raise exception 'pending-local audit was not minimized';
  end if;
  if (select count(*) from cloud_private.idempotency_records record
      where record.member_id = v_member.id) <> 1
    or not exists (select 1 from cloud_private.idempotency_records record
      where record.member_id = v_member.id
        and record.operation = 'request_account_deletion'
        and record.resource_id = current_setting('test.deletion_id')::uuid) then
    raise exception 'pending-local retained unnecessary idempotency records';
  end if;
  if (select count(*) from cloud_private.retention_tombstones tombstone
      where tombstone.deletion_request_id = current_setting('test.deletion_id')::uuid) <> 1 then
    raise exception 'pseudonymous non-resurrection tombstone is missing';
  end if;
end
$test$;

reset role;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  'd9000000-0000-4000-8000-000000000001'::uuid,1,
  encode(pg_catalog.sha256(convert_to('deletion-context-01-nonce','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('deletion-context-01-request','UTF8')),'hex'),
  encode(pg_catalog.sha256(convert_to('deletion-context-01-signature','UTF8')),'hex'),
  'POST','/bridge/v1/test-authentication','',
  encode(pg_catalog.sha256(convert_to('deletion-context-01-body','UTF8')),'hex'),
  statement_timestamp(),1
);
select to_jsonb(result.*)::text as response_json
from cloud_private.admin_initiate_account_deletion_v2(
  'd9000000-0000-4000-8000-000000000001'::uuid,
  'e2000000-0000-4000-8000-000000000003'::uuid,
  1, 'owner_requested_fixture', 'owner-delete-replay-fixture-0001', repeat('c',64)
) result
\gset owner_delete_response_
select set_config('test.owner_delete_response', :'owner_delete_response_response_json', true);
reset role;
set local role cloud_schema_owner;
update cloud_control.members member set deleted_at=member.deleted_at
where member.id='e2000000-0000-4000-8000-000000000003'::uuid;
reset role;
set local role cloud_bridge_gateway_runtime;
do $test$
declare v_replay record;
begin
  select * into strict v_replay from cloud_private.admin_initiate_account_deletion_v2(
    'd9000000-0000-4000-8000-000000000001'::uuid,
    'e2000000-0000-4000-8000-000000000003'::uuid,
    1, 'owner_requested_fixture', 'owner-delete-replay-fixture-0001', repeat('c',64)
  );
  if to_jsonb(v_replay) <> current_setting('test.owner_delete_response')::jsonb then
    raise exception 'owner deletion initiation did not replay the frozen first response';
  end if;
  begin
    perform * from cloud_private.admin_initiate_account_deletion_v2(
      'd9000000-0000-4000-8000-000000000001'::uuid,
      'e2000000-0000-4000-8000-000000000003'::uuid,
      1, 'owner_requested_fixture', 'owner-delete-replay-fixture-0001', repeat('d',64)
    );
    raise exception 'owner deletion replay accepted different command content';
  exception when unique_violation then null; end;
  begin
    perform * from cloud_private.admin_initiate_account_deletion_v2(
      'd9000000-0000-4000-8000-000000000001'::uuid,
      'e2000000-0000-4000-8000-000000000003'::uuid,
      2, 'owner_requested_fixture', 'owner-delete-replay-fixture-0001', repeat('c',64)
    );
    raise exception 'owner deletion replay accepted a different expected row version';
  exception when unique_violation then null; end;
  begin
    perform * from cloud_private.admin_initiate_account_deletion_v2(
      'd9000000-0000-4000-8000-000000000001'::uuid,
      'e2000000-0000-4000-8000-000000000003'::uuid,
      1, 'owner_requested_changed', 'owner-delete-replay-fixture-0001', repeat('c',64)
    );
    raise exception 'owner deletion replay accepted a different reason code';
  exception when unique_violation then null; end;
end
$test$;
select cloud_private.claim_mailbox_v2(
  'd9000000-0000-4000-8000-000000000001'::uuid, repeat('e',64), 120, 1
) as mailbox
\gset deletion_mailbox_

select command.value ->> 'commandSha256' as command_sha256
from jsonb_array_elements(:'deletion_mailbox_mailbox'::jsonb -> 'deletionCommands') command(value)
where command.value ->> 'deletionId' = :'deletion_deletion_id'
\gset local_
select set_config('test.local_command_sha256', :'local_command_sha256', true);

do $test$
declare v_first record; v_retry record;
begin
  select * into strict v_first from cloud_private.acknowledge_local_deletion_v3(
    'd9000000-0000-4000-8000-000000000001'::uuid,
    'da000000-0000-4000-8000-000000000001'::uuid,
    'delete-local-minimize-0001', repeat('f',64),
    current_setting('test.deletion_id')::uuid,
    current_setting('test.local_command_sha256'), repeat('0',64)
  );
  select * into strict v_retry from cloud_private.acknowledge_local_deletion_v3(
    'd9000000-0000-4000-8000-000000000001'::uuid,
    'da000000-0000-4000-8000-000000000001'::uuid,
    'delete-local-minimize-0001', repeat('f',64),
    current_setting('test.deletion_id')::uuid,
    current_setting('test.local_command_sha256'), repeat('0',64)
  );
  if not v_first.completed or not v_retry.completed
    or v_first.deletion_request_id <> v_retry.deletion_request_id
    or v_retry.local_state <> 'acknowledged' then
    raise exception 'final local deletion acknowledgement did not replay exactly';
  end if;
end
$test$;

reset role;
set local role cloud_deletion_maintenance_runtime;
do $test$
declare v_ack_replay record; v_failure_replay record;
begin
  select * into strict v_ack_replay from cloud_private.acknowledge_deletion_maintenance_v2(
    current_setting('test.egress_claim_id')::uuid,
    repeat('3',64), 'applied', 'storage_deleted'
  );
  if to_jsonb(v_ack_replay) <> current_setting('test.egress_ack_response')::jsonb then
    raise exception 'final minimization changed exact acknowledgement replay';
  end if;
  select * into strict v_failure_replay from cloud_private.fail_deletion_maintenance_v2(
    current_setting('test.failed_identity_claim_id')::uuid,
    repeat('0',64), 'identity_retry_fixture'
  );
  if to_jsonb(v_failure_replay) <> current_setting('test.failed_identity_response')::jsonb then
    raise exception 'later deletion state changed exact failure replay';
  end if;
  begin
    perform * from cloud_private.acknowledge_deletion_maintenance_v2(
      current_setting('test.egress_claim_id')::uuid,
      repeat('3',64), 'applied', 'different_storage_result'
    );
    raise exception 'acknowledgement replay accepted different terminal content';
  exception when unique_violation then null; end;
  begin
    perform * from cloud_private.fail_deletion_maintenance_v2(
      current_setting('test.failed_identity_claim_id')::uuid,
      repeat('0',64), 'different_identity_retry'
    );
    raise exception 'failure replay accepted different terminal content';
  exception when unique_violation then null; end;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
declare v_member cloud_control.members%rowtype;
begin
  select member.* into strict v_member from cloud_control.members member
  where member.id = 'd2000000-0000-4000-8000-000000000001'::uuid;
  if v_member.account_status <> 'deleted' or v_member.deleted_at is null then
    raise exception 'member anchor did not reach deleted';
  end if;
  if exists (select 1 from cloud_private.local_control_commands command
      where command.member_id = v_member.id)
    or (select count(*) from cloud_private.audit_events audit
      where audit.member_id = v_member.id) <> 1
    or not exists (select 1 from cloud_private.audit_events audit
      where audit.member_id = v_member.id
        and audit.action = 'account_deletion_minimized'
        and audit.request_sha256 is null
        and audit.safe_details ->> 'phase' = 'completed')
    or (select count(*) from cloud_private.device_operation_receipts receipt
      where receipt.operation = 'acknowledge_deletion'
        and receipt.resource_id = current_setting('test.deletion_id')::uuid) <> 1 then
    raise exception 'final deletion did not leave only the exact replay/audit minimum';
  end if;
end
$test$;

reset role;
set local role cloud_portal_runtime;
do $test$
declare v_request_replay record;
begin
  perform cloud_private.set_member_context(
    'd2000000-0000-4000-8000-000000000001'::uuid
  );
  select * into strict v_request_replay from cloud_private.request_account_deletion(
    'delete-minimize-fixture-0001', repeat('d',64)
  );
  if to_jsonb(v_request_replay) <> current_setting('test.member_delete_response')::jsonb then
    raise exception 'later local completion changed exact member deletion replay';
  end if;
  begin
    perform * from cloud_private.request_account_deletion(
      'delete-minimize-fixture-0001', repeat('e',64)
    );
    raise exception 'member deletion replay accepted different request content';
  exception when unique_violation then null; end;
  begin
    perform * from cloud_private.register_identity_subject(
      'deleted-netlify-identity-subject',
      encode(pg_catalog.sha256(convert_to('deleted-netlify-identity-subject','UTF8')),'hex')
    );
    raise exception 'deleted Identity subject was rebound';
  exception when insufficient_privilege then null; end;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if exists (select 1 from cloud_private.identity_mappings identity
      where identity.netlify_subject = 'deleted-netlify-identity-subject')
    or (select count(*) from cloud_control.members member
      where member.id = 'd2000000-0000-4000-8000-000000000001'::uuid) <> 1 then
    raise exception 'subject replay resurrected or rebound a tenant';
  end if;
  update cloud_private.deletion_maintenance_claims claim set
    minimized_at = statement_timestamp() - interval '31 days',
    replay_expires_at = statement_timestamp() - interval '1 day'
  where claim.deletion_request_id = current_setting('test.deletion_id')::uuid;
  update cloud_private.device_operation_receipts receipt set
    created_at = statement_timestamp() - interval '31 days',
    completed_at = statement_timestamp() - interval '31 days'
  where receipt.operation = 'acknowledge_deletion'
    and receipt.resource_id = current_setting('test.deletion_id')::uuid;
  update cloud_private.idempotency_records record set
    created_at = statement_timestamp() - interval '31 days',
    expires_at = statement_timestamp() - interval '1 day'
  where record.member_id = 'd2000000-0000-4000-8000-000000000001'::uuid;
end
$test$;

reset role;
set local role cloud_retention_runtime;
select cloud_private.run_cloud_maintenance_v2(100);

reset role;
set local role cloud_schema_owner;
do $test$
begin
  if exists (select 1 from cloud_private.deletion_maintenance_claims claim
      where claim.deletion_request_id = current_setting('test.deletion_id')::uuid)
    or exists (select 1 from cloud_private.device_operation_receipts receipt
      where receipt.operation = 'acknowledge_deletion'
        and receipt.resource_id = current_setting('test.deletion_id')::uuid)
    or exists (select 1 from cloud_private.idempotency_records record
      where record.member_id = 'd2000000-0000-4000-8000-000000000001'::uuid)
    or not exists (select 1 from cloud_private.retention_tombstones tombstone
      where tombstone.deletion_request_id = current_setting('test.deletion_id')::uuid) then
    raise exception 'bounded replay cleanup removed too little or the non-resurrection tombstone';
  end if;
end
$test$;

rollback;
select 'cloud account deletion minimization passed' as result;
