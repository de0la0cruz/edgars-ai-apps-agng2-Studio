\set ON_ERROR_STOP on

do $test$
declare
  v_role text;
  v_expected_signatures text[];
  v_missing_signature text;
  v_unexpected_signature text;
begin
  if (
    select count(*)
    from pg_catalog.pg_roles
    where rolname in (
      'cloud_schema_owner', 'cloud_migration', 'cloud_portal_runtime',
      'cloud_bridge_gateway_runtime', 'cloud_retention_runtime',
      'cloud_deletion_maintenance_runtime', 'cloud_owner_export_runtime'
    )
  ) <> 7 then
    raise exception 'the exact cloud group-role set is missing';
  end if;
  if exists (
    select 1
    from pg_catalog.pg_roles
    where rolname in (
      'cloud_schema_owner', 'cloud_migration', 'cloud_portal_runtime',
      'cloud_bridge_gateway_runtime', 'cloud_retention_runtime',
      'cloud_deletion_maintenance_runtime', 'cloud_owner_export_runtime'
    )
      and (
        rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolreplication
        or rolbypassrls
        or rolconfig is distinct from array['search_path=pg_catalog']::text[]
      )
  ) then
    raise exception 'a cloud group role has forbidden attributes';
  end if;
  if exists (
    select 1
    from pg_catalog.pg_auth_members as membership
    join pg_catalog.pg_roles as granted on granted.oid = membership.roleid
    join pg_catalog.pg_roles as recipient on recipient.oid = membership.member
    where granted.rolname = 'cloud_schema_owner'
      and recipient.rolname in (
        'cloud_portal_runtime', 'cloud_bridge_gateway_runtime', 'cloud_retention_runtime',
        'cloud_deletion_maintenance_runtime', 'cloud_owner_export_runtime'
      )
  ) then
    raise exception 'a runtime role can assume the schema owner';
  end if;
  if exists (
    select 1
    from pg_catalog.pg_class as class
    join pg_catalog.pg_namespace as namespace on namespace.oid = class.relnamespace
    where namespace.nspname in ('cloud_control', 'cloud_private')
      and class.relkind in ('r', 'p')
      and (not class.relrowsecurity or not class.relforcerowsecurity)
  ) then
    raise exception 'an application table lacks enabled and forced RLS';
  end if;
  if exists (
    select 1
    from pg_catalog.pg_class as class
    join pg_catalog.pg_namespace as namespace on namespace.oid = class.relnamespace
    where namespace.nspname = 'public'
      and class.relkind in ('r', 'p')
      and class.relname like 'cloud_%'
  ) then
    raise exception 'a cloud application table was created in public';
  end if;
  if exists (
    select 1
    from pg_catalog.pg_type as type
    join pg_catalog.pg_namespace as namespace on namespace.oid = type.typnamespace
    join pg_catalog.pg_type as privilege_source on privilege_source.oid = case
      when type.typelem <> 0 then type.typelem else type.oid
    end
    cross join lateral pg_catalog.aclexplode(
      coalesce(
        privilege_source.typacl,
        pg_catalog.acldefault('T', privilege_source.typowner)
      )
    ) as privilege
    where namespace.nspname in ('cloud_control','cloud_private')
      and privilege.grantee = 0
      and privilege.privilege_type = 'USAGE'
  ) then
    raise exception 'an application type or its effective array authority remains usable by public';
  end if;
  if exists (
    select 1 from information_schema.table_privileges privilege
    where privilege.grantee in (
      'cloud_portal_runtime','cloud_bridge_gateway_runtime','cloud_retention_runtime',
      'cloud_deletion_maintenance_runtime','cloud_owner_export_runtime'
    ) and privilege.table_schema in ('cloud_control','cloud_private')
  ) or exists (
    select 1 from information_schema.column_privileges privilege
    where privilege.grantee in (
      'cloud_portal_runtime','cloud_bridge_gateway_runtime','cloud_retention_runtime',
      'cloud_deletion_maintenance_runtime','cloud_owner_export_runtime'
    ) and privilege.table_schema in ('cloud_control','cloud_private')
      and not (
        privilege.grantee='cloud_portal_runtime' and privilege.privilege_type='SELECT' and (
          (privilege.table_schema='cloud_control' and privilege.table_name='global_controls'
            and privilege.column_name in ('singleton','current_privacy_version','current_terms_version'))
          or (privilege.table_schema='cloud_control' and privilege.table_name='quota_profiles'
            and privilege.column_name in ('id','version','max_file_bytes','max_files_per_job',
              'max_queued_or_running_jobs','max_result_bytes','max_provider_jobs_per_day',
              'provider_token_limit','provider_budget_microusd'))
          or (privilege.table_schema='cloud_control' and privilege.table_name='members'
            and privilege.column_name in ('id','account_status','quota_profile_id',
              'privacy_version_accepted','terms_version_accepted','updated_at'))
          or (privilege.table_schema='cloud_control' and privilege.table_name='member_profiles'
            and privilege.column_name in ('member_id','display_name','locale','timezone','updated_at','row_version'))
          or (privilege.table_schema='cloud_control' and privilege.table_name='member_settings'
            and privilege.column_name in ('member_id','conversation_projection_enabled','memory_enabled',
              'default_retention_days','updated_at'))
          or (privilege.table_schema='cloud_control' and privilege.table_name='public_processing_profiles'
            and privilege.column_name in ('id','version','row_version','checksum','opaque_name','state',
              'allowed_source_modes','allowed_request_kinds','semantic_processing_allowed','model_policy_id',
              'model_policy_checksum','model_name','input_microusd_per_million_tokens',
              'output_microusd_per_million_tokens','max_input_tokens','max_output_tokens',
              'provider_token_limit','provider_budget_microusd','output_character_limit',
              'citation_excerpt_limit','effective_at'))
          or (privilege.table_schema='cloud_control' and privilege.table_name='published_source_releases'
            and privilege.column_name in ('id','version','row_version','processing_profile_id',
              'checksum','state','effective_at'))
          or (privilege.table_schema='cloud_control' and privilege.table_name='published_source_aliases'
            and privilege.column_name in ('id','release_id','opaque_alias','public_title','citation_excerpt_limit'))
          or (privilege.table_schema='cloud_control' and privilege.table_name='station_status'
            and privilege.column_name in ('singleton','state','last_heartbeat_at','safe_build_identity',
              'bounded_capacity','bounded_queue_depth','updated_at'))
          or (privilege.table_schema='cloud_private' and privilege.table_name='member_quota_counters'
            and privilege.column_name in ('member_id','provider_jobs_day','provider_tokens_reserved_day',
              'provider_tokens_used_day','provider_microusd_reserved_month','provider_microusd_used_month'))
        )
      )
  ) then
    raise exception 'a runtime role received non-allowlisted direct table authority';
  end if;
  if has_table_privilege('cloud_portal_runtime','cloud_control.jobs','select')
    or has_table_privilege('cloud_portal_runtime','cloud_control.uploads','select')
    or has_table_privilege('cloud_portal_runtime','cloud_control.artifacts','select')
    or has_table_privilege('cloud_portal_runtime','cloud_control.job_events','select')
    or has_table_privilege('cloud_portal_runtime','cloud_private.identity_mappings','select')
    or has_table_privilege('cloud_bridge_gateway_runtime','cloud_control.jobs','select')
    or has_table_privilege('cloud_retention_runtime','cloud_control.uploads','select')
    or has_table_privilege('cloud_deletion_maintenance_runtime','cloud_private.owner_export_preparations','select')
    or has_table_privilege('cloud_owner_export_runtime','cloud_private.owner_export_preparations','select')
    or has_table_privilege('public','cloud_private.owner_export_claim_receipts','select') then
    raise exception 'a broad direct runtime select escaped the final allowlist';
  end if;
  if not has_column_privilege(
      'cloud_portal_runtime','cloud_control.members','account_status','select'
    ) or not has_column_privilege(
      'cloud_portal_runtime','cloud_control.public_processing_profiles','opaque_name','select'
    ) or not has_column_privilege(
      'cloud_portal_runtime','cloud_control.station_status','safe_build_identity','select'
    ) or not has_column_privilege(
      'cloud_portal_runtime','cloud_control.published_source_releases','checksum','select'
    ) or not has_column_privilege(
      'cloud_portal_runtime','cloud_control.published_source_aliases','public_title','select'
    ) or has_column_privilege(
      'cloud_portal_runtime','cloud_control.global_controls','intake_state','select'
    ) or has_column_privilege(
      'cloud_portal_runtime','cloud_control.quota_profiles','code','select'
    ) or has_column_privilege(
      'cloud_portal_runtime','cloud_control.members','policy_accepted_at','select'
    ) or has_column_privilege(
      'cloud_portal_runtime','cloud_control.member_profiles','accessibility_preferences','select'
    ) or has_column_privilege(
      'cloud_portal_runtime','cloud_control.member_settings','preferences','select'
    ) or has_column_privilege(
      'cloud_portal_runtime','cloud_control.public_processing_profiles','system_prompt_checksum','select'
    ) or has_column_privilege(
      'cloud_portal_runtime','cloud_control.published_source_aliases','revision_checksum','select'
    ) or has_column_privilege(
      'cloud_portal_runtime','cloud_control.published_source_releases','revoked_at','select'
    ) or has_column_privilege(
      'cloud_portal_runtime','cloud_control.station_status','device_id','select'
    ) then
    raise exception 'portal direct-column projection is incomplete or over-broad';
  end if;
  foreach v_role in array array[
    'cloud_portal_runtime','cloud_bridge_gateway_runtime','cloud_retention_runtime',
    'cloud_deletion_maintenance_runtime','cloud_owner_export_runtime'
  ] loop
    v_expected_signatures := case v_role
      when 'cloud_portal_runtime' then array[
        'cloud_private.current_member_id()',
        'cloud_private.set_member_context(uuid)',
        'cloud_private.resolve_identity_subject(text)',
        'cloud_private.register_identity_subject(text,text)',
        'cloud_private.set_verified_pairing_context(text)',
        'cloud_private.bind_pairing_operator(text,text,text)',
        'cloud_private.create_pairing_session(uuid,text,uuid,bytea,text,integer,integer,text,timestamptz)',
        'cloud_private.issue_pairing_challenge_v2(uuid,text,text,text,timestamptz)',
        'cloud_private.lock_pairing_proof_material(uuid,uuid,text)',
        'cloud_private.consume_verified_pairing_proof(uuid,uuid,text,text,text,text)',
        'cloud_private.resolve_initial_pairing_v1(uuid,uuid,uuid,integer,text,boolean)',
        'cloud_private.assert_device_key_ceremony_operator_v2(uuid,uuid,uuid)',
        'cloud_private.stage_identity_device_repair_authority_v2(uuid,uuid,uuid,bigint,integer,text,text,text,integer)',
        'cloud_private.authorize_device_key_ceremony_v2(uuid,uuid,integer)',
        'cloud_private.lock_device_key_ceremony_authorization_v2(uuid,text)',
        'cloud_private.create_device_key_ceremony_session_v2(uuid,text,uuid,uuid,uuid,text,integer,integer,text,bytea,text,text,text,text,timestamptz)',
        'cloud_private.issue_device_key_ceremony_challenge_v2(uuid,uuid,text,text,text,text,timestamptz)',
        'cloud_private.lock_device_key_ceremony_proof_v2(uuid,uuid,text)',
        'cloud_private.consume_verified_device_key_ceremony_v2(uuid,uuid,text,text,text,text)',
        'cloud_private.lookup_device_key_ceremony_confirmation_v2(uuid,text,uuid,uuid,uuid,text,text,uuid,integer,integer,text,text,text,bigint,uuid,text,text)',
        'cloud_private.resolve_device_key_ceremony_recovery_v1(text,text)',
        'cloud_private.resolve_device_key_ceremony_pre_proof_v1(text,text)',
        'cloud_private.list_member_job_projections(integer)',
        'cloud_private.get_member_job_projection(uuid)',
        'cloud_private.list_member_artifact_projections(integer)',
        'cloud_private.list_member_memory_projections(integer)',
        'cloud_private.list_member_upload_projections(integer)',
        'cloud_private.get_member_artifact_projection(uuid)',
        'cloud_private.get_member_artifact_detail_v2(uuid)',
        'cloud_private.authorize_member_artifact_download(uuid)',
        'cloud_private.authorize_member_upload_validation(uuid)',
        'cloud_private.update_member_profile_v3(text,text,text,bigint,text,text)',
        'cloud_private.accept_member_policies_v2(text,text,text,text)',
        'cloud_private.save_named_memory(uuid,uuid,text,text,text)',
        'cloud_private.forget_named_memory_v2(uuid,bigint,text,text)',
        'cloud_private.set_member_artifact_pin_v2(uuid,bigint,boolean,text,text)',
        'cloud_private.request_member_artifact_deletion_v2(uuid,bigint,text,text)',
        'cloud_private.cleanup_member_retention_v2(integer)',
        'cloud_private.reserve_upload_v3(uuid,text,text,text,text,text,bigint,text,text,integer)',
        'cloud_private.complete_upload_validation_v2(uuid,text,text,bigint,bigint,text,text,text)',
        'cloud_private.submit_job_v2(text,text,text,uuid,integer,uuid,integer,boolean,uuid[],uuid[],jsonb)',
        'cloud_private.request_job_cancellation_v2(uuid,bigint,text,text)',
        'cloud_private.request_account_deletion(text,text)'
      ]
      when 'cloud_bridge_gateway_runtime' then array[
        'cloud_private.lock_active_device_key(uuid,integer)',
        'cloud_private.consume_verified_device_request(uuid,integer,text,text,text,text,text,text,text,timestamptz,integer)',
        'cloud_private.record_station_heartbeat_v2(uuid,text,integer,integer,text,integer,integer,text)',
        'cloud_private.claim_mailbox_v2(uuid,text,integer,integer)',
        'cloud_private.authorize_ingress_download_v2(uuid,uuid,text,uuid,text,bigint,uuid,uuid,text,bigint,text,text,integer)',
        'cloud_private.authorize_provider_execution_v2(uuid,uuid,text,uuid,text,bigint,text,uuid,integer,text,uuid,integer,text,text,text,text,bigint,bigint,bigint,bigint,integer)',
        'cloud_private.begin_provider_execution_v2(uuid,uuid,text,text,uuid,text,bigint,uuid,text,text)',
        'cloud_private.report_provider_execution_uncertain_v2(uuid,uuid,text,text,uuid,text,bigint,bigint,uuid,text,text,text,text)',
        'cloud_private.release_unused_provider_authorization_v2(uuid,uuid,text,text,uuid,text,bigint,uuid,text,text)',
        'cloud_private.abort_provider_execution_before_call_v2(uuid,uuid,text,text,uuid,text,bigint,uuid,text,text,text)',
        'cloud_private.settle_provider_execution_v2(uuid,uuid,text,text,uuid,text,bigint,bigint,uuid,text,text,text,bigint,bigint,bigint,bigint,text)',
        'cloud_private.prepare_job_delivery_v4(uuid,uuid,text,text,uuid,text,bigint,uuid,text,text,bigint,jsonb,text,text,text,text)',
        'cloud_private.finalize_job_delivery_v4(uuid,uuid,text,text,uuid,text,text,bigint,text)',
        'cloud_private.renew_job_lease_v2(uuid,uuid,text,text,uuid,text,bigint,integer)',
        'cloud_private.advance_job_v2(uuid,uuid,text,text,text,bigint,uuid,text,bigint,text,text,jsonb,text,text)',
        'cloud_private.acknowledge_local_deletion_v3(uuid,uuid,text,text,uuid,text,text)',
        'cloud_private.fetch_control_snapshot_v2(uuid,bigint,integer)',
        'cloud_private.acknowledge_local_control_command_v2(uuid,uuid,text,text,text)',
        'cloud_private.admin_set_member_status_v2(uuid,uuid,bigint,text,text,text,text)',
        'cloud_private.admin_assign_quota_v2(uuid,uuid,bigint,uuid,text,text,text)',
        'cloud_private.admin_set_global_intake_v2(uuid,bigint,text,text,text,text)',
        'cloud_private.admin_set_provider_spend_v2(uuid,bigint,boolean,text,text,text)',
        'cloud_private.admin_resolve_provider_uncertainty_v2(uuid,uuid,uuid,uuid,bigint,text,bigint,bigint,bigint,bigint,text,text,text,text)',
        'cloud_private.admin_initiate_account_deletion_v2(uuid,uuid,bigint,text,text,text)',
        'cloud_private.admin_publish_quota_definition_v2(uuid,uuid,bigint,text,integer,text,text,bigint,integer,bigint,integer,integer,integer,integer,bigint,integer,bigint,text,text,text)',
        'cloud_private.admin_publish_processing_profile_definition_v2(uuid,uuid,bigint,uuid,integer,text,text,text,text[],text[],integer,integer,integer,integer,bigint,boolean,text,text,text,text,text,text,text,bigint,bigint,integer,integer,text,text,text)',
        'cloud_private.admin_publish_source_release_definition_v2(uuid,uuid,bigint,uuid,uuid,integer,text,text,jsonb,text,text,text)',
        'cloud_private.revoke_current_device_v2(uuid,bigint,integer,text,text,text)',
        'cloud_private.record_owner_command_evidence_v2(uuid,uuid,text,text,text,text,text,text,text,text,bigint)',
        'cloud_private.stage_signed_device_rotation_authority_v2(uuid,uuid,uuid,bigint,integer,text,text,text,text)',
        'cloud_private.admin_publish_resource_v2(uuid,text,uuid,bigint,text,text,text,text)',
        'cloud_private.admin_mutate_upload_v2(uuid,uuid,bigint,text,text,text,text)',
        'cloud_private.admin_mutate_job_v2(uuid,uuid,bigint,text,text,text,text)',
        'cloud_private.admin_schedule_local_job_command_v2(uuid,uuid,uuid,bigint,text,text,text,text)',
        'cloud_private.admin_reconcile_deletion_v2(uuid,uuid,bigint,text,text,text)',
        'cloud_private.admin_queue_owner_action_v2(uuid,uuid,text,text,uuid,bigint,text,text,text)',
        'cloud_private.read_owner_action_result_v2(uuid,uuid,text,text)',
        'cloud_private.read_owner_member_export_document_v2(uuid,uuid,text,text)',
        'cloud_private.admin_inspect_bounded_audit_v2(uuid,uuid,text,uuid,bigint,text,text,text)',
        'cloud_private.admin_reconcile_cleanup_action_v2(uuid,uuid,uuid,bigint,text,text,text)'
      ]
      when 'cloud_retention_runtime' then array[
        'cloud_private.run_cloud_maintenance_v2(integer)'
      ]
      when 'cloud_deletion_maintenance_runtime' then array[
        'cloud_private.claim_deletion_maintenance_v2(text,integer)',
        'cloud_private.acknowledge_deletion_maintenance_v2(uuid,text,text,text)',
        'cloud_private.fail_deletion_maintenance_v2(uuid,text,text)',
        'cloud_private.claim_ordinary_storage_cleanup_v2(integer)',
        'cloud_private.complete_ordinary_storage_cleanup_v2(uuid,text,text,text)',
        'cloud_private.fail_ordinary_storage_cleanup_v2(uuid,text,text)'
      ]
      when 'cloud_owner_export_runtime' then array[
        'cloud_private.claim_owner_member_export_v2(text,integer)',
        'cloud_private.finalize_owner_member_export_claim_v2(uuid,text,text,text,bigint,text)',
        'cloud_private.fail_owner_member_export_claim_v2(uuid,text,text)'
      ]
      else array[]::text[]
    end;

    select expected.signature
    into v_missing_signature
    from unnest(v_expected_signatures) as expected(signature)
    where pg_catalog.to_regprocedure(expected.signature) is null
    order by expected.signature
    limit 1;
    if found then
      raise exception 'expected routine % for % does not exist',v_missing_signature,v_role;
    end if;

    select expected.signature
    into v_missing_signature
    from unnest(v_expected_signatures) as expected(signature)
    where not pg_catalog.has_function_privilege(
      v_role,
      pg_catalog.to_regprocedure(expected.signature)::oid,
      'execute'
    )
    order by expected.signature
    limit 1;
    if found then
      raise exception 'required routine % is not executable by %',v_missing_signature,v_role;
    end if;

    select pg_catalog.format(
      '%I.%I(%s)',
      namespace.nspname,
      routine.proname,
      pg_catalog.pg_get_function_identity_arguments(routine.oid)
    )
    into v_unexpected_signature
    from pg_catalog.pg_proc as routine
    join pg_catalog.pg_namespace as namespace on namespace.oid = routine.pronamespace
    where namespace.nspname in ('cloud_control','cloud_private')
      and pg_catalog.has_function_privilege(v_role,routine.oid,'execute')
      and not exists (
        select 1
        from unnest(v_expected_signatures) as expected(signature)
        where pg_catalog.to_regprocedure(expected.signature)::oid = routine.oid
      )
    order by 1
    limit 1;
    if found then
      raise exception 'unauthorized or superseded routine % remains executable by %',
        v_unexpected_signature,v_role;
    end if;
  end loop;

  select pg_catalog.format(
    '%I.%I(%s)',
    namespace.nspname,
    routine.proname,
    pg_catalog.pg_get_function_identity_arguments(routine.oid)
  )
  into v_unexpected_signature
  from pg_catalog.pg_proc as routine
  join pg_catalog.pg_namespace as namespace on namespace.oid = routine.pronamespace
  cross join lateral pg_catalog.aclexplode(
    coalesce(routine.proacl,pg_catalog.acldefault('f',routine.proowner))
  ) as privilege
  where namespace.nspname in ('cloud_control','cloud_private')
    and privilege.grantee = 0
    and privilege.privilege_type = 'EXECUTE'
  order by 1
  limit 1;
  if found then
    raise exception 'routine % remains executable by public',v_unexpected_signature;
  end if;
  if exists (
    select 1
    from pg_catalog.pg_policy as policy
    join pg_catalog.pg_class as class on class.oid = policy.polrelid
    join pg_catalog.pg_namespace as namespace on namespace.oid = class.relnamespace
    where namespace.nspname = 'cloud_control'
      and policy.polcmd = 'w'
      and (policy.polqual is null or policy.polwithcheck is null)
  ) then
    raise exception 'an update policy lacks USING or WITH CHECK';
  end if;
  if not pg_catalog.pg_has_role('cloud_migration','cloud_schema_owner','member')
    or not has_schema_privilege('cloud_migration','cloud_private','usage')
    or not has_table_privilege('cloud_migration','cloud_control.members','select')
    or not has_table_privilege('cloud_schema_owner','cloud_control.members','update')
    or not has_function_privilege(
      'cloud_migration',
      'cloud_private.admin_create_device_repair_breakglass_v2(uuid,uuid,uuid,uuid,bigint,integer,text,text,text,integer)',
      'execute'
    ) then
    raise exception 'migration or schema-owner administrative access was unintentionally removed';
  end if;
end
$test$;

begin;
set local role cloud_schema_owner;

update cloud_control.global_controls
set intake_state = 'active', global_queue_limit = 20
where singleton;

insert into cloud_control.members (
  id, account_status, quota_profile_id, privacy_version_accepted,
  terms_version_accepted, policy_accepted_at, approved_at
) values
  (
    '10000000-0000-4000-8000-000000000001'::uuid,
    'active',
    '00000000-0000-4000-8000-000000000001'::uuid,
    'privacy-v1', 'terms-v1', statement_timestamp(), statement_timestamp()
  ),
  (
    '20000000-0000-4000-8000-000000000002'::uuid,
    'active',
    '00000000-0000-4000-8000-000000000001'::uuid,
    'privacy-v1', 'terms-v1', statement_timestamp(), statement_timestamp()
  );

insert into cloud_control.member_profiles (member_id, display_name)
values
  ('10000000-0000-4000-8000-000000000001'::uuid, 'Member A'),
  ('20000000-0000-4000-8000-000000000002'::uuid, 'Member B');
insert into cloud_control.member_settings (member_id)
values
  ('10000000-0000-4000-8000-000000000001'::uuid),
  ('20000000-0000-4000-8000-000000000002'::uuid);
insert into cloud_private.identity_mappings (
  member_id, netlify_subject, subject_sha256
) values
  (
    '10000000-0000-4000-8000-000000000001'::uuid,
    'netlify-subject-member-a', repeat('1', 64)
  ),
  (
    '20000000-0000-4000-8000-000000000002'::uuid,
    'netlify-subject-member-b', repeat('2', 64)
  );

insert into cloud_control.public_processing_profiles (
  id, family_id, version, opaque_name, checksum, state,
  allowed_request_kinds, retrieval_limit, output_character_limit,
  citation_excerpt_limit, ontology_checksum, terminology_checksum,
  reading_protocol_checksum, system_prompt_checksum, effective_at
) values (
  '30000000-0000-4000-8000-000000000003'::uuid,
  '31000000-0000-4000-8000-000000000003'::uuid,
  1,
  'Member uploads only',
  repeat('3', 64),
  'published',
  array['chat']::text[],
  8,
  8000,
  500,
  repeat('4', 64),
  repeat('5', 64),
  repeat('6', 64),
  repeat('7', 64),
  statement_timestamp()
);

do $test$
declare
  v_storage_object_key text;
begin
  foreach v_storage_object_key in array array[
    '/10000000-0000-4000-8000-000000000001/job/object',
    '10000000-0000-4000-8000-000000000001//job/object',
    '10000000-0000-4000-8000-000000000001/./job/object',
    '10000000-0000-4000-8000-000000000001/../job/object'
  ] loop
    begin
      insert into cloud_control.uploads (
        id, member_id, storage_object_key, original_display_name,
        declared_media_type, declared_bytes, retention_expires_at
      ) values (
        '41000000-0000-4000-8000-000000000004'::uuid,
        '10000000-0000-4000-8000-000000000001'::uuid,
        v_storage_object_key, 'unsafe.txt', 'text/plain', 10,
        statement_timestamp() + interval '1 day'
      );
      raise exception 'unsafe object key was accepted by the relation constraint: %',
        v_storage_object_key;
    exception
      when check_violation then null;
    end;
  end loop;
end
$test$;

insert into cloud_control.uploads (
  id, member_id, storage_object_key, original_display_name,
  declared_media_type, detected_media_type, declared_bytes, actual_bytes,
  sha256, state, retention_expires_at
) values
  (
    '40000000-0000-4000-8000-000000000004'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,
    '10000000-0000-4000-8000-000000000001/job/object-a/file',
    'a.txt', 'text/plain', 'text/plain', 10, 10, repeat('8', 64), 'ready',
    statement_timestamp() + interval '1 day'
  ),
  (
    '50000000-0000-4000-8000-000000000005'::uuid,
    '20000000-0000-4000-8000-000000000002'::uuid,
    '20000000-0000-4000-8000-000000000002/job/object-b/file',
    'b.txt', 'text/plain', 'text/plain', 10, 10, repeat('9', 64), 'ready',
    statement_timestamp() + interval '1 day'
  );

insert into cloud_control.jobs (
  id, member_id, request_kind, processing_profile_id,
  processing_profile_version, provider_bearing, status, expires_at
) values
  (
    '60000000-0000-4000-8000-000000000006'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,
    'chat', '30000000-0000-4000-8000-000000000003'::uuid,
    1, false, 'queued_cloud', statement_timestamp() + interval '3 days'
  ),
  (
    '70000000-0000-4000-8000-000000000007'::uuid,
    '20000000-0000-4000-8000-000000000002'::uuid,
    'chat', '30000000-0000-4000-8000-000000000003'::uuid,
    1, false, 'queued_cloud', statement_timestamp() + interval '3 days'
  );
insert into cloud_control.upload_manifests (
  upload_id, member_id, expected_sha256, expected_bytes,
  actual_sha256, actual_bytes, validation_state, safe_validation_code, validated_at
) values
  (
    '40000000-0000-4000-8000-000000000004'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,
    repeat('8', 64), 10, repeat('8', 64), 10, 'valid', 'fixture_valid',
    statement_timestamp()
  ),
  (
    '50000000-0000-4000-8000-000000000005'::uuid,
    '20000000-0000-4000-8000-000000000002'::uuid,
    repeat('9', 64), 10, repeat('9', 64), 10, 'valid', 'fixture_valid',
    statement_timestamp()
  );
insert into cloud_control.job_sources (
  job_id, member_id, ordinal, source_kind, upload_id, frozen_revision_sha256
) values
  (
    '60000000-0000-4000-8000-000000000006'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,
    1, 'member_upload', '40000000-0000-4000-8000-000000000004'::uuid,
    repeat('8', 64)
  ),
  (
    '70000000-0000-4000-8000-000000000007'::uuid,
    '20000000-0000-4000-8000-000000000002'::uuid,
    1, 'member_upload', '50000000-0000-4000-8000-000000000005'::uuid,
    repeat('9', 64)
  );
insert into cloud_private.job_payloads (
  job_id, member_id, request_sha256, payload, purge_after
) values
  (
    '60000000-0000-4000-8000-000000000006'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,
    repeat('a', 64), jsonb_build_object(
      'protocolVersion', '1.0.0', 'operation', 'submit_job',
      'idempotencyKey', 'fixture-submit-job-a-0001',
      'requestKind', 'source_bounded_question', 'sourceScope', 'member_uploads',
      'frozenProfile', jsonb_build_object(
        'profileId', '30000000-0000-4000-8000-000000000003',
        'profileVersion', 1, 'profileChecksum', repeat('3', 64)
      ),
      'selectedPublicSourceAliases', '[]'::jsonb,
      'uploadIds', jsonb_build_array('40000000-0000-4000-8000-000000000004'),
      'requestText', 'fixture-a',
      'policyAcceptance', jsonb_build_object(
        'privacyVersion', 'privacy-v1', 'termsVersion', 'terms-v1',
        'acceptedAt', '2026-07-16T12:00:00.000Z', 'uploadRightsAffirmed', true
      ),
      'sourceHandling', 'untrusted_evidence',
      'lexicalOccurrencePolicy', 'occurrence_only',
      'contextualPosturePolicy', 'truth_neutral'
    ),
    statement_timestamp() + interval '3 days'
  ),
  (
    '70000000-0000-4000-8000-000000000007'::uuid,
    '20000000-0000-4000-8000-000000000002'::uuid,
    repeat('b', 64), jsonb_build_object(
      'protocolVersion', '1.0.0', 'operation', 'submit_job',
      'idempotencyKey', 'fixture-submit-job-b-0001',
      'requestKind', 'source_bounded_question', 'sourceScope', 'member_uploads',
      'frozenProfile', jsonb_build_object(
        'profileId', '30000000-0000-4000-8000-000000000003',
        'profileVersion', 1, 'profileChecksum', repeat('3', 64)
      ),
      'selectedPublicSourceAliases', '[]'::jsonb,
      'uploadIds', jsonb_build_array('50000000-0000-4000-8000-000000000005'),
      'requestText', 'fixture-b',
      'policyAcceptance', jsonb_build_object(
        'privacyVersion', 'privacy-v1', 'termsVersion', 'terms-v1',
        'acceptedAt', '2026-07-16T12:00:00.000Z', 'uploadRightsAffirmed', true
      ),
      'sourceHandling', 'untrusted_evidence',
      'lexicalOccurrencePolicy', 'occurrence_only',
      'contextualPosturePolicy', 'truth_neutral'
    ),
    statement_timestamp() + interval '3 days'
  );
insert into cloud_private.idempotency_records (
  member_id, operation, idempotency_key, request_sha256,
  resource_kind, resource_id, expires_at
) values
  (
    '10000000-0000-4000-8000-000000000001'::uuid, 'submit_job',
    'fixture-submit-job-a-0001', repeat('a', 64), 'job',
    '60000000-0000-4000-8000-000000000006'::uuid,
    statement_timestamp() + interval '30 days'
  ),
  (
    '20000000-0000-4000-8000-000000000002'::uuid, 'submit_job',
    'fixture-submit-job-b-0001', repeat('b', 64), 'job',
    '70000000-0000-4000-8000-000000000007'::uuid,
    statement_timestamp() + interval '30 days'
  );
insert into cloud_control.job_events (job_id, member_id, sequence, event_type, safe_stage)
values
  (
    '60000000-0000-4000-8000-000000000006'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,
    1, 'job_queued', 'queued_cloud'
  ),
  (
    '70000000-0000-4000-8000-000000000007'::uuid,
    '20000000-0000-4000-8000-000000000002'::uuid,
    1, 'job_queued', 'queued_cloud'
  );

insert into cloud_private.bridge_devices (
  id, public_key, public_key_sha256, protocol_major, protocol_minor,
  build_identity, status, paired_at
) values (
  '80000000-0000-4000-8000-000000000008'::uuid,
  decode(repeat('11', 32), 'hex'), repeat('c', 64), 1, 0,
  'permission-matrix-fixture', 'active', statement_timestamp()
);
insert into cloud_private.device_key_versions (
  device_id,key_version,public_key,public_key_sha256,state
) values (
  '80000000-0000-4000-8000-000000000008'::uuid,1,
  decode(repeat('11',32),'hex'),repeat('c',64),'active'
);
commit;

begin;
set local role cloud_portal_runtime;
do $test$
begin
  if cloud_private.current_member_id() is not null then
    raise exception 'member context leaked into a fresh transaction';
  end if;
  if (select count(*) from cloud_control.members) <> 0 then
    raise exception 'missing member context did not fail closed';
  end if;
  if (select count(*) from cloud_control.public_processing_profiles) <> 1 then
    raise exception 'published profile projection is unavailable';
  end if;
end
$test$;
select cloud_private.set_member_context(
  '10000000-0000-4000-8000-000000000001'::uuid
);
do $test$
declare
  v_storage_object_key text;
begin
  foreach v_storage_object_key in array array[
    '/10000000-0000-4000-8000-000000000001/job/object',
    '10000000-0000-4000-8000-000000000001//job/object',
    '10000000-0000-4000-8000-000000000001/./job/object',
    '10000000-0000-4000-8000-000000000001/../job/object'
  ] loop
    begin
      perform * from cloud_private.reserve_upload_v3(
        '41000000-0000-4000-8000-000000000004'::uuid,
        'object-key-rejection-0001', repeat('a', 64), v_storage_object_key,
        'unsafe.txt', 'text/plain', 10, repeat('b', 64),
        'I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT',300
      );
      raise exception 'unsafe object key was accepted by reserve_upload_v3: %',
        v_storage_object_key;
    exception
      when invalid_parameter_value then null;
    end;
  end loop;
end
$test$;
do $test$
begin
  if (select count(*) from cloud_control.members) <> 1 then
    raise exception 'member A cannot see exactly its own member row';
  end if;
  if exists (
    select 1 from cloud_control.members
    where id = '20000000-0000-4000-8000-000000000002'::uuid
  ) then
    raise exception 'member A can read member B';
  end if;
  if (select count(*) from cloud_private.list_member_job_projections(50)) <> 1
    or not exists (
      select 1 from cloud_private.list_member_job_projections(50)
      where job_id='60000000-0000-4000-8000-000000000006'::uuid
    ) then
    raise exception 'job projection is not tenant isolated for member A';
  end if;
  if (select count(*) from cloud_private.list_member_upload_projections(50)) <> 1 then
    raise exception 'upload projection is not tenant isolated for member A';
  end if;
end
$test$;
commit;

begin;
set local role cloud_portal_runtime;
do $test$
begin
  if cloud_private.current_member_id() is not null then
    raise exception 'transaction-local member context survived commit';
  end if;
end
$test$;
select cloud_private.set_member_context(
  '20000000-0000-4000-8000-000000000002'::uuid
);
do $test$
begin
  if (select count(*) from cloud_private.list_member_job_projections(50)) <> 1
    or not exists (
      select 1 from cloud_private.list_member_job_projections(50)
      where job_id='70000000-0000-4000-8000-000000000007'::uuid
    ) then
    raise exception 'job projection is not tenant isolated for member B';
  end if;
end
$test$;
commit;

begin;
set local role cloud_schema_owner;
do $test$
begin
  begin
    update cloud_control.jobs
    set status = 'completed'
    where id = '60000000-0000-4000-8000-000000000006'::uuid;
    raise exception 'illegal job transition was accepted';
  exception
    when check_violation then null;
  end;
end
$test$;
commit;

begin;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '80000000-0000-4000-8000-000000000008'::uuid,1,repeat('4',64),repeat('5',64),
  repeat('6',64),'POST','/bridge/v1/commands/execute','',repeat('7',64),
  statement_timestamp(),1
);
do $test$
declare
  v_suspended bigint; v_suspended_replay bigint; v_reactivated bigint;
  v_old_receipt_after_later_mutation bigint; v_quota bigint; v_quota_replay bigint;
begin
  v_suspended:=cloud_private.admin_set_member_status_v2(
    '80000000-0000-4000-8000-000000000008'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,1,'suspended','owner_requested',
    'permission-status-suspend-0001',repeat('1',64)
  );
  v_suspended_replay:=cloud_private.admin_set_member_status_v2(
    '80000000-0000-4000-8000-000000000008'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,1,'suspended','owner_requested',
    'permission-status-suspend-0001',repeat('1',64)
  );
  v_reactivated:=cloud_private.admin_set_member_status_v2(
    '80000000-0000-4000-8000-000000000008'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,2,'active','owner_requested',
    'permission-status-reactivate-0001',repeat('2',64)
  );
  v_old_receipt_after_later_mutation:=cloud_private.admin_set_member_status_v2(
    '80000000-0000-4000-8000-000000000008'::uuid,
    '10000000-0000-4000-8000-000000000001'::uuid,1,'suspended','owner_requested',
    'permission-status-suspend-0001',repeat('1',64)
  );
  v_quota:=cloud_private.admin_assign_quota_v2(
    '80000000-0000-4000-8000-000000000008'::uuid,
    '20000000-0000-4000-8000-000000000002'::uuid,1,
    '00000000-0000-4000-8000-000000000001'::uuid,'owner_requested',
    'permission-quota-assign-0001',repeat('3',64)
  );
  v_quota_replay:=cloud_private.admin_assign_quota_v2(
    '80000000-0000-4000-8000-000000000008'::uuid,
    '20000000-0000-4000-8000-000000000002'::uuid,1,
    '00000000-0000-4000-8000-000000000001'::uuid,'owner_requested',
    'permission-quota-assign-0001',repeat('3',64)
  );
  if v_suspended<>2 or v_suspended_replay<>2 or v_reactivated<>3
    or v_old_receipt_after_later_mutation<>2 or v_quota<>2 or v_quota_replay<>2 then
    raise exception 'owner member mutation receipts were not exact across replay';
  end if;
  begin
    perform cloud_private.admin_set_member_status_v2(
      '80000000-0000-4000-8000-000000000008'::uuid,
      '10000000-0000-4000-8000-000000000001'::uuid,1,'active','owner_requested',
      'permission-status-suspend-0001',repeat('1',64)
    );
    raise exception 'owner member-status receipt accepted changed intent';
  exception when unique_violation then null; end;
end
$test$;

do $test$
declare v_mailbox jsonb; v_claim jsonb;
begin
  v_mailbox := cloud_private.claim_mailbox_v2(
    '80000000-0000-4000-8000-000000000008'::uuid,
    repeat('d', 64), 300, 1
  );
  v_claim:=v_mailbox->'claimedJob';
  if v_claim is null
    or v_claim ->> 'requestKind' <> 'source_bounded_question'
    or v_claim ->> 'sourceScope' <> 'member_uploads'
    or jsonb_array_length(v_claim -> 'uploads') <> 1
    or v_claim #>> '{frozenProfile,profileChecksum}' <> repeat('3', 64)
    or v_claim ->> 'canonicalRequestSha256' <> repeat('a', 64) then
    raise exception 'authoritative v2 claim payload mismatch';
  end if;
end
$test$;
commit;

do $test$
begin
  if (select count(*) from cloud_private.job_leases where released_at is null) <> 1 then
    raise exception 'claim did not create exactly one active lease';
  end if;
  if (select count(*) from cloud_control.jobs where status = 'leased') <> 1 then
    raise exception 'claim did not transition exactly one job';
  end if;
end
$test$;

begin;
set local role cloud_bridge_gateway_runtime;
select cloud_private.consume_verified_device_request(
  '80000000-0000-4000-8000-000000000008'::uuid,1,repeat('8',64),repeat('9',64),
  repeat('a',64),'POST','/bridge/v1/commands/execute','',repeat('b',64),
  statement_timestamp(),1
);
select * from cloud_private.revoke_current_device_v2(
  '80000000-0000-4000-8000-000000000008'::uuid,
  1,1,'owner_requested',
  'permission-matrix-revoke-0001',
  repeat('e', 64)
);
commit;

do $test$
begin
  if exists (select 1 from cloud_private.job_leases where released_at is null) then
    raise exception 'device revocation left an active lease';
  end if;
  if not exists (
    select 1 from cloud_private.bridge_devices
    where id = '80000000-0000-4000-8000-000000000008'::uuid
      and status = 'revoked' and revoked_at is not null
  ) then
    raise exception 'device revocation did not persist';
  end if;
  if (select count(*) from cloud_private.revocation_records
      where revocation_kind = 'bridge_device' and state = 'applied') <> 1 then
    raise exception 'device revocation evidence is missing';
  end if;
  if (select state from cloud_control.station_status where singleton) <> 'offline' then
    raise exception 'device revocation did not mark the station offline';
  end if;
end
$test$;

select 'cloud permission matrix passed' as result;
