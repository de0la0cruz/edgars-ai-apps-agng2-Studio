-- CREATE TABLE also creates a relation-backed composite type. PostgreSQL's type default ACL does
-- not close PUBLIC USAGE on those implicit row types, so the five tables added after the 0005
-- type-ACL barrier require an exact forward-only repair. Array-type authority is derived from the
-- element type; revoking each composite element therefore removes effective PUBLIC authority from
-- its array as well. No runtime or provider-managed principal receives authority here.
set local role cloud_schema_owner;

revoke usage on type cloud_private.initial_pairing_cancellation_tombstones from public;
revoke usage on type cloud_private.device_key_ceremony_terminal_events from public;
revoke usage on type cloud_private.device_key_ceremony_terminal_recovery_receipts from public;
revoke usage on type cloud_private.device_key_ceremony_pre_proof_terminal_events from public;
revoke usage on type cloud_private.device_key_ceremony_pre_proof_resolution_receipts from public;

reset role;
