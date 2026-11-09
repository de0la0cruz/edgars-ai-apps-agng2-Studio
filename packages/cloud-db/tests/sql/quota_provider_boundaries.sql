\set ON_ERROR_STOP on

begin;
set local role cloud_schema_owner;

insert into cloud_private.bridge_devices (
  id,public_key,public_key_sha256,protocol_major,protocol_minor,
  build_identity,status,paired_at
) values (
  '91000000-0000-4000-8000-000000000001'::uuid,
  decode(repeat('11',32),'hex'),
  encode(pg_catalog.sha256(decode(repeat('11',32),'hex')),'hex'),
  1,0,'quota-boundary-build','active',statement_timestamp()
);
select pg_catalog.set_config(
  'app.current_device_id','91000000-0000-4000-8000-000000000001',true
);

do $test$
begin
  begin
    perform cloud_private.admin_publish_quota_definition_v2(
      '91000000-0000-4000-8000-000000000001'::uuid,
      '92000000-0000-4000-8000-000000000001'::uuid,0,
      'over_ingress_limit',1,repeat('1',64),'draft',10485761,5,26214400,5,1,2,0,
      2097152,0,0,'provider_boundary_test','quota-boundary-ingress-0001',repeat('2',64)
    );
    raise exception 'quota publication exceeded the 10 MiB ingress boundary';
  exception when invalid_parameter_value then null; end;

  begin
    perform cloud_private.admin_publish_quota_definition_v2(
      '91000000-0000-4000-8000-000000000001'::uuid,
      '92000000-0000-4000-8000-000000000002'::uuid,0,
      'over_egress_limit',1,repeat('3',64),'draft',10485760,5,26214400,5,1,2,0,
      2097153,0,0,'provider_boundary_test','quota-boundary-egress-00001',repeat('4',64)
    );
    raise exception 'quota publication exceeded the 2 MiB egress boundary';
  exception when invalid_parameter_value then null; end;
end
$test$;

rollback;
select 'quota provider boundaries passed' as result;
