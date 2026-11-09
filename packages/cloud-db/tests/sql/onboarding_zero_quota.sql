\set ON_ERROR_STOP on

begin;
set local role cloud_portal_runtime;

do $test$
declare
  v_first record;
  v_replay record;
begin
  select * into strict v_first from cloud_private.register_identity_subject(
    'zero-quota-onboarding-subject', encode(
      pg_catalog.sha256(convert_to('zero-quota-onboarding-subject','UTF8')), 'hex'
    )
  );
  select * into strict v_replay from cloud_private.register_identity_subject(
    'zero-quota-onboarding-subject', encode(
      pg_catalog.sha256(convert_to('zero-quota-onboarding-subject','UTF8')), 'hex'
    )
  );
  if not v_first.created or v_replay.created or v_replay.member_id<>v_first.member_id then
    raise exception 'identity registration replay was not exact';
  end if;
  perform pg_catalog.set_config('test.zero_quota_member_id',v_first.member_id::text,true);
end
$test$;

reset role;
set local role cloud_schema_owner;
do $test$
declare v_member cloud_control.members%rowtype;
begin
  update cloud_control.global_controls set intake_state='active' where singleton;
  select member.* into strict v_member from cloud_control.members member
  where member.id=pg_catalog.current_setting('test.zero_quota_member_id')::uuid;
  if v_member.account_status<>'pending_owner_approval' or v_member.quota_profile_id is not null then
    raise exception 'new identity received admission or implicit quota';
  end if;
  update cloud_control.members member set
    account_status='active',
    privacy_version_accepted=controls.current_privacy_version,
    terms_version_accepted=controls.current_terms_version,
    policy_accepted_at=statement_timestamp()
  from cloud_control.global_controls controls
  where controls.singleton and member.id=v_member.id;
end
$test$;

reset role;
set local role cloud_portal_runtime;
select cloud_private.set_member_context(
  pg_catalog.current_setting('test.zero_quota_member_id')::uuid
);

do $test$
declare v_member_id uuid:=pg_catalog.current_setting('test.zero_quota_member_id')::uuid;
begin
  begin
    perform * from cloud_private.reserve_upload_v3(
      '99000000-0000-4000-8000-000000000001'::uuid,
      'zero-quota-upload-0001',repeat('a',64),
      v_member_id::text || '/input/a.txt','a.txt','text/plain',1,repeat('b',64),
      'I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT',300
    );
    raise exception 'active member without quota reserved an upload';
  exception when insufficient_privilege then null; end;

  begin
    perform * from cloud_private.submit_job_v2(
      'zero-quota-job-000001',repeat('c',64),'chat',
      '10000000-0000-4000-8000-000000000001'::uuid,1,
      null,null,false,
      array['99000000-0000-4000-8000-000000000001'::uuid],array[]::uuid[],
      jsonb_build_object('requestVersion','zero-quota-fixture-v1')
    );
    raise exception 'active member without quota submitted a job';
  exception when insufficient_privilege then null; end;
end
$test$;

rollback;
select 'zero-quota onboarding passed' as result;
