set local role cloud_schema_owner;

create table cloud_control.uploads (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references cloud_control.members(id) on delete cascade,
  storage_object_key text not null unique
    check (char_length(storage_object_key) between 20 and 512)
    check (
      storage_object_key ~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
      and storage_object_key !~ '(^|/)[.]{1,2}(/|$)'
    ),
  original_display_name text not null check (char_length(original_display_name) between 1 and 240),
  declared_media_type text not null check (char_length(declared_media_type) between 3 and 120),
  detected_media_type text check (
    detected_media_type is null or char_length(detected_media_type) between 3 and 120
  ),
  declared_bytes bigint not null check (declared_bytes between 1 and 10485760),
  actual_bytes bigint check (actual_bytes between 0 and 10485760),
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'reserved'
    check (state in (
      'reserved', 'uploaded', 'validating', 'ready', 'importing', 'imported',
      'quarantined', 'expired', 'deleting', 'deleted'
    )),
  retention_expires_at timestamptz not null,
  imported_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  row_version bigint not null default 1 check (row_version > 0),
  unique (id, member_id),
  check (retention_expires_at > created_at),
  check ((state = 'deleted') = (deleted_at is not null))
);

create index uploads_member_state_idx
  on cloud_control.uploads (member_id, state, created_at);
create index uploads_retention_idx
  on cloud_control.uploads (retention_expires_at)
  where state not in ('deleted', 'imported');

create table cloud_control.upload_manifests (
  upload_id uuid primary key,
  member_id uuid not null,
  expected_sha256 text not null check (expected_sha256 ~ '^[0-9a-f]{64}$'),
  expected_bytes bigint not null check (expected_bytes between 1 and 10485760),
  actual_sha256 text check (actual_sha256 is null or actual_sha256 ~ '^[0-9a-f]{64}$'),
  actual_bytes bigint check (actual_bytes between 0 and 10485760),
  validation_state text not null default 'pending'
    check (validation_state in ('pending', 'valid', 'mismatch', 'quarantined', 'deleted')),
  safe_validation_code text check (
    safe_validation_code is null or safe_validation_code ~ '^[a-z][a-z0-9_]{1,63}$'
  ),
  validated_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  row_version bigint not null default 1 check (row_version > 0),
  foreign key (upload_id, member_id)
    references cloud_control.uploads(id, member_id) on delete cascade
);

create index upload_manifests_member_idx
  on cloud_control.upload_manifests (member_id, validation_state);

create table cloud_control.jobs (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references cloud_control.members(id) on delete cascade,
  request_kind text not null check (request_kind in (
    'chat', 'monograph', 'dictionary_entry', 'summary', 'synthesis',
    'mental_map', 'conceptual_framework', 'schema', 'outline', 'flowchart'
  )),
  processing_profile_id uuid not null
    references cloud_control.public_processing_profiles(id) on delete restrict,
  processing_profile_version integer not null check (processing_profile_version > 0),
  source_release_id uuid references cloud_control.published_source_releases(id) on delete restrict,
  source_release_version integer check (source_release_version is null or source_release_version > 0),
  provider_bearing boolean not null default false,
  status text not null default 'draft' check (status in (
    'draft', 'awaiting_upload', 'queued_cloud', 'leased', 'importing_local',
    'accepted_local', 'running_local', 'result_pending_delivery', 'completed',
    'cancel_requested', 'cancelled', 'failed_retryable', 'failed_terminal',
    'expired', 'quarantined', 'suspended', 'deleting', 'deleted'
  )),
  safe_error_code text check (
    safe_error_code is null or safe_error_code ~ '^[a-z][a-z0-9_]{1,63}$'
  ),
  safe_error_message text check (
    safe_error_message is null or char_length(safe_error_message) between 1 and 500
  ),
  attempt_count integer not null default 0 check (attempt_count between 0 and 10),
  max_attempts integer not null default 3 check (max_attempts between 1 and 10),
  expires_at timestamptz not null,
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  completed_at timestamptz,
  deleted_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0),
  unique (id, member_id),
  check ((source_release_id is null) = (source_release_version is null)),
  check (expires_at > created_at),
  check (status <> 'completed' or (completed_at is not null and deleted_at is null)),
  check (completed_at is null or status in ('completed', 'deleting', 'deleted')),
  check ((status = 'deleted') = (deleted_at is not null))
);

create index jobs_member_status_idx
  on cloud_control.jobs (member_id, status, created_at);
create index jobs_claimable_idx
  on cloud_control.jobs (status, created_at)
  where status in ('queued_cloud', 'failed_retryable');
create index jobs_expiry_idx
  on cloud_control.jobs (expires_at)
  where status not in ('completed', 'cancelled', 'failed_terminal', 'expired', 'deleted');
create index jobs_profile_idx
  on cloud_control.jobs (processing_profile_id, processing_profile_version);
create index jobs_release_idx
  on cloud_control.jobs (source_release_id, source_release_version)
  where source_release_id is not null;

create table cloud_control.job_sources (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null,
  member_id uuid not null,
  ordinal integer not null check (ordinal between 1 and 100),
  source_kind text not null check (source_kind in ('member_upload', 'published_alias')),
  upload_id uuid,
  source_alias_id uuid,
  source_release_id uuid,
  frozen_revision_sha256 text not null check (frozen_revision_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default statement_timestamp(),
  unique (job_id, ordinal),
  unique (id, member_id),
  foreign key (job_id, member_id)
    references cloud_control.jobs(id, member_id) on delete cascade,
  foreign key (upload_id, member_id)
    references cloud_control.uploads(id, member_id) on delete restrict,
  foreign key (source_alias_id, source_release_id)
    references cloud_control.published_source_aliases(id, release_id) on delete restrict,
  check (
    (source_kind = 'member_upload' and upload_id is not null
      and source_alias_id is null and source_release_id is null)
    or
    (source_kind = 'published_alias' and upload_id is null
      and source_alias_id is not null and source_release_id is not null)
  )
);

create index job_sources_job_member_idx
  on cloud_control.job_sources (job_id, member_id);
create index job_sources_upload_idx
  on cloud_control.job_sources (upload_id, member_id)
  where upload_id is not null;
create index job_sources_alias_idx
  on cloud_control.job_sources (source_alias_id, source_release_id)
  where source_alias_id is not null;

create table cloud_control.job_events (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null,
  member_id uuid not null,
  sequence bigint not null check (sequence > 0),
  event_type text not null check (event_type ~ '^[a-z][a-z0-9_]{1,63}$'),
  safe_stage text check (safe_stage is null or safe_stage ~ '^[a-z][a-z0-9_]{1,63}$'),
  safe_payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(safe_payload) = 'object')
    check (octet_length(safe_payload::text) <= 8192),
  created_at timestamptz not null default statement_timestamp(),
  unique (job_id, sequence),
  foreign key (job_id, member_id)
    references cloud_control.jobs(id, member_id) on delete cascade
);

create index job_events_member_job_idx
  on cloud_control.job_events (member_id, job_id, sequence);

create table cloud_control.artifacts (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null,
  job_id uuid not null,
  artifact_type text not null check (artifact_type in (
    'chat', 'monograph', 'dictionary_entry', 'summary', 'synthesis',
    'mental_map', 'conceptual_framework', 'schema', 'outline', 'flowchart'
  )),
  storage_object_key text not null unique
    check (char_length(storage_object_key) between 20 and 512)
    check (
      storage_object_key ~ '^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*$'
      and storage_object_key !~ '(^|/)[.]{1,2}(/|$)'
    ),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  byte_count bigint not null check (byte_count between 1 and 2097152),
  provenance_summary jsonb not null
    check (jsonb_typeof(provenance_summary) = 'object')
    check (octet_length(provenance_summary::text) <= 65536),
  state text not null default 'available'
    check (state in ('available', 'quarantined', 'deleting', 'deleted')),
  pinned_at timestamptz,
  retention_expires_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  deleted_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0),
  unique (id, member_id),
  unique (job_id),
  foreign key (job_id, member_id)
    references cloud_control.jobs(id, member_id) on delete cascade,
  check (pinned_at is not null or retention_expires_at is not null),
  check ((state = 'deleted') = (deleted_at is not null))
);

create index artifacts_member_state_idx
  on cloud_control.artifacts (member_id, state, created_at desc);
create index artifacts_retention_idx
  on cloud_control.artifacts (retention_expires_at)
  where pinned_at is null and state = 'available';

create table cloud_control.memory_index (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references cloud_control.members(id) on delete cascade,
  artifact_id uuid,
  label text not null check (char_length(label) between 1 and 160),
  state text not null default 'saved' check (state in ('saved', 'forget_pending', 'forgotten')),
  projection_sha256 text check (projection_sha256 is null or projection_sha256 ~ '^[0-9a-f]{64}$'),
  saved_at timestamptz not null default statement_timestamp(),
  forgotten_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0),
  unique (id, member_id),
  foreign key (artifact_id, member_id)
    references cloud_control.artifacts(id, member_id) on delete restrict,
  check ((state = 'forgotten') = (forgotten_at is not null))
);

create index memory_index_member_state_idx
  on cloud_control.memory_index (member_id, state, saved_at desc);

create table cloud_control.deletion_requests (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references cloud_control.members(id) on delete restrict,
  request_kind text not null default 'account'
    check (request_kind in ('account', 'upload', 'artifact', 'memory')),
  target_id uuid,
  cloud_state text not null default 'pending'
    check (cloud_state in ('pending', 'running', 'complete', 'failed_retryable')),
  storage_state text not null default 'pending'
    check (storage_state in ('pending', 'running', 'complete', 'failed_retryable')),
  identity_state text not null default 'pending'
    check (identity_state in ('not_applicable', 'pending', 'running', 'complete', 'failed_retryable')),
  local_state text not null default 'pending'
    check (local_state in ('not_applicable', 'pending', 'sent', 'acknowledged', 'failed_retryable')),
  tombstone_state text not null default 'pending'
    check (tombstone_state in ('pending', 'created', 'reconciled')),
  safe_failure_code text check (
    safe_failure_code is null or safe_failure_code ~ '^[a-z][a-z0-9_]{1,63}$'
  ),
  requested_at timestamptz not null default statement_timestamp(),
  cloud_completed_at timestamptz,
  local_acknowledged_at timestamptz,
  completed_at timestamptz,
  row_version bigint not null default 1 check (row_version > 0),
  unique (id, member_id)
);

create index deletion_requests_member_state_idx
  on cloud_control.deletion_requests (member_id, cloud_state, local_state, requested_at);
create index deletion_requests_reconcile_idx
  on cloud_control.deletion_requests (local_state, requested_at)
  where local_state not in ('not_applicable', 'acknowledged');

create table cloud_private.job_payloads (
  job_id uuid primary key,
  member_id uuid not null,
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object')
    check (octet_length(payload::text) <= 65536),
  created_at timestamptz not null default statement_timestamp(),
  purge_after timestamptz not null,
  foreign key (job_id, member_id)
    references cloud_control.jobs(id, member_id) on delete cascade,
  check (purge_after > created_at)
);

create index job_payloads_member_idx on cloud_private.job_payloads (member_id, created_at);
create index job_payloads_purge_idx on cloud_private.job_payloads (purge_after);

create table cloud_private.idempotency_records (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references cloud_control.members(id) on delete cascade,
  operation text not null check (operation ~ '^[a-z][a-z0-9_]{1,63}$'),
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  resource_kind text not null check (resource_kind ~ '^[a-z][a-z0-9_]{1,63}$'),
  resource_id uuid not null,
  created_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  unique (member_id, operation, idempotency_key),
  check (expires_at > created_at)
);

create index idempotency_records_expiry_idx
  on cloud_private.idempotency_records (expires_at);

create table cloud_private.quota_reservations (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null,
  job_id uuid not null unique,
  provider_units integer not null default 0 check (provider_units between 0 and 1),
  reserved_ingress_bytes bigint not null default 0
    check (reserved_ingress_bytes between 0 and 104857600),
  state text not null default 'reserved'
    check (state in ('reserved', 'consumed', 'released', 'expired')),
  reserved_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  finalized_at timestamptz,
  foreign key (job_id, member_id)
    references cloud_control.jobs(id, member_id) on delete cascade,
  check (expires_at > reserved_at),
  check ((state in ('consumed', 'released', 'expired')) = (finalized_at is not null))
);

create index quota_reservations_member_state_idx
  on cloud_private.quota_reservations (member_id, state, reserved_at);
create index quota_reservations_expiry_idx
  on cloud_private.quota_reservations (expires_at)
  where state = 'reserved';

create table cloud_private.job_leases (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null,
  member_id uuid not null,
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  attempt_number integer not null check (attempt_number between 1 and 10),
  lease_token_sha256 text not null unique check (lease_token_sha256 ~ '^[0-9a-f]{64}$'),
  row_version_at_claim bigint not null check (row_version_at_claim > 0),
  claimed_at timestamptz not null default statement_timestamp(),
  heartbeat_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null,
  released_at timestamptz,
  release_reason text check (
    release_reason is null or release_reason in (
      'completed', 'cancelled', 'failed', 'expired_reconciled', 'revoked', 'deleted'
    )
  ),
  foreign key (job_id, member_id)
    references cloud_control.jobs(id, member_id) on delete cascade,
  unique (job_id, attempt_number),
  check (expires_at > claimed_at),
  check ((released_at is null) = (release_reason is null))
);

create unique index job_leases_one_active_per_job_idx
  on cloud_private.job_leases (job_id)
  where released_at is null;
create index job_leases_device_active_idx
  on cloud_private.job_leases (device_id, expires_at)
  where released_at is null;
create index job_leases_expiry_idx
  on cloud_private.job_leases (expires_at)
  where released_at is null;

create table cloud_private.job_attempts (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null,
  member_id uuid not null,
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  attempt_number integer not null check (attempt_number between 1 and 10),
  state text not null default 'claimed'
    check (state in ('claimed', 'accepted_local', 'completed', 'failed', 'cancelled')),
  started_at timestamptz not null default statement_timestamp(),
  finished_at timestamptz,
  safe_failure_code text check (
    safe_failure_code is null or safe_failure_code ~ '^[a-z][a-z0-9_]{1,63}$'
  ),
  foreign key (job_id, member_id)
    references cloud_control.jobs(id, member_id) on delete cascade,
  unique (job_id, attempt_number),
  check ((state in ('completed', 'failed', 'cancelled')) = (finished_at is not null))
);

create index job_attempts_member_job_idx
  on cloud_private.job_attempts (member_id, job_id, attempt_number);

create table cloud_private.local_mapping_events (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null,
  member_id uuid not null,
  event_kind text not null check (event_kind in (
    'mapping_created', 'accepted_local', 'outbox_created', 'delivery_verified',
    'lease_reclaim_authorized', 'local_deletion_acknowledged'
  )),
  local_mapping_key_sha256 text check (
    local_mapping_key_sha256 is null or local_mapping_key_sha256 ~ '^[0-9a-f]{64}$'
  ),
  evidence_sha256 text not null check (evidence_sha256 ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default statement_timestamp(),
  unique (job_id, event_kind, evidence_sha256),
  foreign key (job_id, member_id)
    references cloud_control.jobs(id, member_id) on delete cascade
);

create index local_mapping_events_member_job_idx
  on cloud_private.local_mapping_events (member_id, job_id, created_at);

create table cloud_private.moderation_cases (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references cloud_control.members(id) on delete cascade,
  target_kind text not null check (target_kind in ('member', 'upload', 'job', 'artifact', 'memory')),
  target_id uuid not null,
  state text not null default 'open' check (state in ('open', 'quarantined', 'resolved', 'dismissed')),
  reason_code text not null check (reason_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  safe_note text check (safe_note is null or char_length(safe_note) between 1 and 1000),
  created_at timestamptz not null default statement_timestamp(),
  resolved_at timestamptz,
  check ((state in ('resolved', 'dismissed')) = (resolved_at is not null))
);

create index moderation_cases_member_state_idx
  on cloud_private.moderation_cases (member_id, state, created_at);

create table cloud_private.owner_admin_commands (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references cloud_private.bridge_devices(id) on delete restrict,
  member_id uuid references cloud_control.members(id) on delete restrict,
  operation text not null check (operation in (
    'approve_member', 'suspend_member', 'reactivate_member', 'assign_quota',
    'request_identity_revocation', 'request_deletion', 'acknowledge_local_deletion',
    'pause_intake', 'resume_intake'
  )),
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  reason_code text not null check (reason_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  command_sha256 text not null check (command_sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'applied' check (state in ('applied', 'rejected', 'reconciled')),
  created_at timestamptz not null default statement_timestamp(),
  reconciled_at timestamptz,
  unique (device_id, idempotency_key),
  check ((state = 'reconciled') = (reconciled_at is not null))
);

create index owner_admin_commands_member_idx
  on cloud_private.owner_admin_commands (member_id, created_at)
  where member_id is not null;

create table cloud_private.revocation_records (
  id uuid primary key default gen_random_uuid(),
  member_id uuid references cloud_control.members(id) on delete set null,
  device_id uuid references cloud_private.bridge_devices(id) on delete set null,
  revocation_kind text not null check (revocation_kind in (
    'bridge_device', 'identity_session', 'identity_account',
    'ingress_capability', 'runtime_credential'
  )),
  target_sha256 text not null check (target_sha256 ~ '^[0-9a-f]{64}$'),
  reason_code text not null check (reason_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  state text not null default 'requested'
    check (state in ('requested', 'applied', 'failed_retryable')),
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 200),
  created_at timestamptz not null default statement_timestamp(),
  applied_at timestamptz,
  unique (revocation_kind, idempotency_key),
  check ((state = 'applied') = (applied_at is not null))
);

create index revocation_records_member_state_idx
  on cloud_private.revocation_records (member_id, state, created_at)
  where member_id is not null;
create index revocation_records_device_state_idx
  on cloud_private.revocation_records (device_id, state, created_at)
  where device_id is not null;

create table cloud_private.audit_events (
  id uuid primary key default gen_random_uuid(),
  member_id uuid references cloud_control.members(id) on delete set null,
  device_id uuid references cloud_private.bridge_devices(id) on delete set null,
  actor_kind text not null check (actor_kind in ('member', 'owner_device', 'identity_event', 'system')),
  action text not null check (action ~ '^[a-z][a-z0-9_]{1,95}$'),
  resource_kind text not null check (resource_kind ~ '^[a-z][a-z0-9_]{1,63}$'),
  resource_id uuid,
  reason_code text check (reason_code is null or reason_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  request_sha256 text check (request_sha256 is null or request_sha256 ~ '^[0-9a-f]{64}$'),
  safe_details jsonb not null default '{}'::jsonb
    check (jsonb_typeof(safe_details) = 'object')
    check (octet_length(safe_details::text) <= 8192),
  created_at timestamptz not null default statement_timestamp()
);

create index audit_events_member_created_idx
  on cloud_private.audit_events (member_id, created_at desc)
  where member_id is not null;
create index audit_events_device_created_idx
  on cloud_private.audit_events (device_id, created_at desc)
  where device_id is not null;
create index audit_events_action_created_idx
  on cloud_private.audit_events (action, created_at desc);

create table cloud_private.cleanup_queue (
  id uuid primary key default gen_random_uuid(),
  member_id uuid references cloud_control.members(id) on delete set null,
  object_kind text not null check (object_kind in (
    'ingress_object', 'egress_object', 'job_payload', 'identity_mapping',
    'profile', 'settings', 'memory_projection', 'nonce', 'idempotency_record'
  )),
  object_id uuid,
  object_key_sha256 text check (
    object_key_sha256 is null or object_key_sha256 ~ '^[0-9a-f]{64}$'
  ),
  state text not null default 'pending'
    check (state in ('pending', 'running', 'complete', 'failed_retryable', 'failed_terminal')),
  not_before timestamptz not null default statement_timestamp(),
  attempt_count integer not null default 0 check (attempt_count between 0 and 10),
  safe_failure_code text check (
    safe_failure_code is null or safe_failure_code ~ '^[a-z][a-z0-9_]{1,63}$'
  ),
  created_at timestamptz not null default statement_timestamp(),
  completed_at timestamptz,
  check ((state = 'complete') = (completed_at is not null))
);

create index cleanup_queue_ready_idx
  on cloud_private.cleanup_queue (state, not_before)
  where state in ('pending', 'failed_retryable');
create index cleanup_queue_member_idx
  on cloud_private.cleanup_queue (member_id, state)
  where member_id is not null;

create table cloud_private.retention_tombstones (
  id uuid primary key default gen_random_uuid(),
  deletion_request_id uuid not null unique,
  pseudonymous_member_sha256 text not null check (pseudonymous_member_sha256 ~ '^[0-9a-f]{64}$'),
  scope text not null check (scope in ('account', 'upload', 'artifact', 'memory')),
  cloud_completed_at timestamptz,
  local_acknowledged_at timestamptz,
  reconciled_at timestamptz,
  created_at timestamptz not null default statement_timestamp(),
  foreign key (deletion_request_id)
    references cloud_control.deletion_requests(id) on delete restrict
);

create index retention_tombstones_reconcile_idx
  on cloud_private.retention_tombstones (created_at)
  where reconciled_at is null;

create table cloud_private.incident_records (
  id uuid primary key default gen_random_uuid(),
  incident_class text not null check (incident_class in (
    'authentication', 'authorization', 'storage', 'bridge', 'quota',
    'deletion', 'availability', 'integrity'
  )),
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  member_id uuid references cloud_control.members(id) on delete set null,
  device_id uuid references cloud_private.bridge_devices(id) on delete set null,
  safe_code text not null check (safe_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  evidence_sha256 text check (evidence_sha256 is null or evidence_sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'open' check (state in ('open', 'contained', 'resolved')),
  created_at timestamptz not null default statement_timestamp(),
  resolved_at timestamptz,
  check ((state = 'resolved') = (resolved_at is not null))
);

create index incident_records_state_severity_idx
  on cloud_private.incident_records (state, severity, created_at);

reset role;
