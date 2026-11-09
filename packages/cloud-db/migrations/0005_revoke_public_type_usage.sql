-- PostgreSQL grants USAGE on newly created types to PUBLIC by default. Schema-USAGE revocation
-- prevents immediate access, but an additive type ACL barrier keeps that boundary fail-closed if a
-- schema grant ever drifts. PostgreSQL derives array-type authority from the element type and
-- refuses direct array ACL changes, so revoking every independently privilege-bearing type also
-- removes effective authority from its array type.
set local role cloud_schema_owner;

do $type_acl$
declare
  application_type record;
  managed_role text;
begin
  for application_type in
    select namespace.nspname as schema_name, type.typname as type_name
    from pg_catalog.pg_type as type
    join pg_catalog.pg_namespace as namespace on namespace.oid = type.typnamespace
    where namespace.nspname in ('cloud_control', 'cloud_private')
      and type.typelem = 0
    order by namespace.nspname, type.typname
  loop
    execute pg_catalog.format(
      'revoke usage on type %I.%I from public',
      application_type.schema_name,
      application_type.type_name
    );

    foreach managed_role in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_catalog.pg_roles where rolname = managed_role) then
        execute pg_catalog.format(
          'revoke usage on type %I.%I from %I',
          application_type.schema_name,
          application_type.type_name,
          managed_role
        );
      end if;
    end loop;
  end loop;
end
$type_acl$;

-- Global defaults are applied before per-schema defaults and cannot be negated by a per-schema
-- REVOKE. Change the owning role's global type default so later migrations do not reopen PUBLIC.
alter default privileges for role cloud_schema_owner
  revoke usage on types from public;
alter default privileges for role cloud_schema_owner in schema cloud_control
  revoke usage on types from public;
alter default privileges for role cloud_schema_owner in schema cloud_private
  revoke usage on types from public;

reset role;
