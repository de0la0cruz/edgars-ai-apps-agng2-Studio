\set ON_ERROR_STOP on

-- Supabase signed-upload tokens do not carry a caller-specific Content-Length limit. This fixture
-- proves that admission serializes on the member counter and reserves the full 10 MiB private
-- bucket ceiling per live bearer, while validation/expiry release only authoritative ledger rows.
begin;
set local role cloud_schema_owner;

update cloud_control.global_controls
set intake_state = 'active'
where singleton;

insert into cloud_control.quota_profiles (
  id, code, version, state, max_file_bytes, max_files_per_job,
  max_pending_ingress_bytes, max_retained_sources, max_active_jobs,
  max_queued_or_running_jobs, max_provider_jobs_per_day, max_result_bytes,
  provider_token_limit, provider_budget_microusd, definition_checksum
) values (
  'a1000000-0000-4000-8000-000000000001'::uuid,
  'upload_bearer_quota_fixture', 1, 'active', 10485760, 5,
  26214400, 5, 1, 2, 0, 2097152, 0, 0, repeat('a', 64)
);

insert into cloud_control.members (
  id, account_status, quota_profile_id, privacy_version_accepted,
  terms_version_accepted, policy_accepted_at, approved_at
) values (
  'a2000000-0000-4000-8000-000000000002'::uuid, 'active',
  'a1000000-0000-4000-8000-000000000001'::uuid,
  'agng-privacy-v1', 'agng-terms-v1', statement_timestamp(), statement_timestamp()
);

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_member_context(
  'a2000000-0000-4000-8000-000000000002'::uuid
);

do $test$
declare
  v_first record;
  v_replay record;
  v_second record;
begin
  select * into strict v_first from cloud_private.reserve_upload_v3(
    'a3000000-0000-4000-8000-000000000003'::uuid,
    'bearer-quota-first-0001', repeat('1', 64),
    'a2000000-0000-4000-8000-000000000002/upload/first/source',
    'first.txt', 'text/plain', 1, repeat('2', 64),
    'I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT', 3600
  );
  select * into strict v_replay from cloud_private.reserve_upload_v3(
    'a3000000-0000-4000-8000-000000000003'::uuid,
    'bearer-quota-first-0001', repeat('1', 64),
    'a2000000-0000-4000-8000-000000000002/upload/first/source',
    'first.txt', 'text/plain', 1, repeat('2', 64),
    'I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT', 7200
  );
  if not v_first.created or v_replay.created
    or v_first.provider_capability_maximum_bytes <> 10485760
    or v_replay.provider_capability_maximum_bytes <> 10485760 then
    raise exception 'one-byte upload did not receive one exact full-ceiling reservation';
  end if;
  perform pg_catalog.set_config(
    'test.upload_bearer_first_row_version', v_replay.row_version::text, true
  );

  select * into strict v_second from cloud_private.reserve_upload_v3(
    'a4000000-0000-4000-8000-000000000004'::uuid,
    'bearer-quota-second-001', repeat('3', 64),
    'a2000000-0000-4000-8000-000000000002/upload/second/source',
    'second.txt', 'text/plain', 1, repeat('4', 64),
    'I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT', 3600
  );
  perform pg_catalog.set_config(
    'test.upload_bearer_second_row_version', v_second.row_version::text, true
  );

  begin
    perform * from cloud_private.reserve_upload_v3(
      'a5000000-0000-4000-8000-000000000005'::uuid,
      'bearer-quota-third-0001', repeat('5', 64),
      'a2000000-0000-4000-8000-000000000002/upload/third/source',
      'third.txt', 'text/plain', 1, repeat('6', 64),
      'I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT', 3600
    );
    raise exception 'a third bearer exceeded the serialized 25 MiB admission quota';
  exception when program_limit_exceeded then null;
  end;
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
declare
  v_counter cloud_private.member_quota_counters%rowtype;
begin
  select counter.* into strict v_counter
  from cloud_private.member_quota_counters counter
  where counter.member_id = 'a2000000-0000-4000-8000-000000000002'::uuid;
  if v_counter.pending_ingress_bytes <> 20971520
    or v_counter.storage_bytes_reserved <> 20971520
    or v_counter.retained_source_files <> 2
    or exists (
      select 1 from cloud_control.uploads upload
      where upload.id = 'a5000000-0000-4000-8000-000000000005'::uuid
    )
    or (select count(*) from cloud_private.quota_ledger ledger
      where ledger.member_id = v_counter.member_id) <> 6
    or exists (
      select 1 from cloud_private.quota_ledger ledger
      where ledger.member_id = v_counter.member_id
        and ledger.dimension in ('pending_ingress_bytes','storage_bytes')
        and ledger.reserved_amount <> 10485760
    ) then
    raise exception 'full-ceiling admission or idempotent replay accounting mismatch';
  end if;
end
$test$;

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_member_context(
  'a2000000-0000-4000-8000-000000000002'::uuid
);
do $test$
begin
  perform * from cloud_private.complete_upload_validation_v2(
    'a3000000-0000-4000-8000-000000000003'::uuid,
    'bearer-quota-complete-01', repeat('7', 64),
    pg_catalog.current_setting('test.upload_bearer_first_row_version')::bigint,
    1, repeat('2', 64), 'text/plain', 'upload_validated'
  );
  perform * from cloud_private.complete_upload_validation_v2(
    'a4000000-0000-4000-8000-000000000004'::uuid,
    'bearer-quota-quarantine1', repeat('8', 64),
    pg_catalog.current_setting('test.upload_bearer_second_row_version')::bigint,
    2, repeat('9', 64), 'text/plain', 'upload_mismatch'
  );
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
declare
  v_counter cloud_private.member_quota_counters%rowtype;
begin
  select counter.* into strict v_counter
  from cloud_private.member_quota_counters counter
  where counter.member_id = 'a2000000-0000-4000-8000-000000000002'::uuid;
  if v_counter.pending_ingress_bytes <> 0
    or v_counter.storage_bytes_reserved <> 0
    or v_counter.storage_bytes_stored <> 1
    or v_counter.retained_source_files <> 1
    or exists (
      select 1 from cloud_private.quota_ledger ledger
      where ledger.resource_id = 'a3000000-0000-4000-8000-000000000003'::uuid
        and (
          ledger.state <> 'settled'
          or ledger.reserved_amount <> case
            when ledger.dimension = 'retained_source_files' then 1 else 10485760 end
          or ledger.actual_amount <> 1
        )
    )
    or exists (
      select 1 from cloud_private.quota_ledger ledger
      where ledger.resource_id = 'a4000000-0000-4000-8000-000000000004'::uuid
        and (ledger.state <> 'released' or ledger.actual_amount is not null)
    ) then
    raise exception 'actual-byte settlement or quarantine release was not exact';
  end if;
end
$test$;

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_member_context(
  'a2000000-0000-4000-8000-000000000002'::uuid
);
do $test$
declare v_expiring record;
begin
  select * into strict v_expiring from cloud_private.reserve_upload_v3(
    'a6000000-0000-4000-8000-000000000006'::uuid,
    'bearer-quota-expiring-01', repeat('a', 64),
    'a2000000-0000-4000-8000-000000000002/upload/expiring/source',
    'expiring.txt', 'text/plain', 1, repeat('b', 64),
    'I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT', 3600
  );
  if v_expiring.provider_capability_maximum_bytes <> 10485760 then
    raise exception 'expiring bearer did not reserve the provider ceiling';
  end if;
end
$test$;

reset role;
set local role cloud_schema_owner;
update cloud_private.quota_ledger ledger set
  reserved_at = statement_timestamp() - interval '2 hours',
  expires_at = statement_timestamp() - interval '1 hour'
where ledger.member_id = 'a2000000-0000-4000-8000-000000000002'::uuid
  and ledger.resource_id = 'a6000000-0000-4000-8000-000000000006'::uuid
  and ledger.state = 'reserved';

reset role;
set local role cloud_retention_runtime;
select cloud_private.run_cloud_maintenance_v2(500);
select cloud_private.run_cloud_maintenance_v2(500);

reset role;
set local role cloud_schema_owner;
update cloud_control.uploads upload set state = 'expired'
where upload.id = 'a6000000-0000-4000-8000-000000000006'::uuid;
update cloud_control.uploads upload set
  state = 'deleted', deleted_at = statement_timestamp()
where upload.id = 'a4000000-0000-4000-8000-000000000004'::uuid;
update cloud_control.uploads upload set
  state = 'deleted', deleted_at = statement_timestamp()
where upload.id = 'a3000000-0000-4000-8000-000000000003'::uuid;

do $test$
declare
  v_counter cloud_private.member_quota_counters%rowtype;
begin
  select counter.* into strict v_counter
  from cloud_private.member_quota_counters counter
  where counter.member_id = 'a2000000-0000-4000-8000-000000000002'::uuid;
  if v_counter.pending_ingress_bytes <> 0
    or v_counter.storage_bytes_reserved <> 0
    or v_counter.storage_bytes_stored <> 0
    or v_counter.retained_source_files <> 0
    or exists (
      select 1 from cloud_private.quota_ledger ledger
      where ledger.resource_id = 'a6000000-0000-4000-8000-000000000006'::uuid
        and ledger.state <> 'expired'
    ) then
    raise exception 'expiry/deletion replay produced a leak, double release, or negative counter';
  end if;

  update cloud_control.uploads upload set original_display_name = 'already-deleted'
  where upload.id = 'a3000000-0000-4000-8000-000000000003'::uuid;
  if exists (
    select 1 from cloud_private.member_quota_counters counter
    where counter.member_id = v_counter.member_id and (
      counter.pending_ingress_bytes <> 0
      or counter.storage_bytes_reserved <> 0
      or counter.storage_bytes_stored <> 0
      or counter.retained_source_files <> 0
    )
  ) then
    raise exception 'terminal upload replay decremented quota twice';
  end if;
end
$test$;

rollback;
select 'provider upload bearer quota passed' as result;
